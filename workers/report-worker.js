/**
 * Cloudflare Worker — Lexiklar Reports & Support Store
 *
 * Receives:
 *   - POST /report   — in-app word reports (missing words, incorrect data)
 *   - POST /support  — web support form submissions (JSON or form-urlencoded)
 *   - GET  /reports  — admin list of stored word reports (Bearer token)
 *   - GET  /support  — admin list of stored support messages (Bearer token)
 *
 * Stores every submission in Cloudflare KV (`REPORTS_KV`) and emails a
 * notification via Cloudflare Email Workers (`SEND_EMAIL`).
 *
 * Deploy:
 *   cd workers && npx wrangler deploy
 */

import { EmailMessage } from "cloudflare:email";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const SENDER_ADDRESS = "noreply@lexiklar.app";
const RECIPIENT_ADDRESS = "mail@malikov.dev";

const REPORT_RATE_LIMIT = 100; // max word reports per IP per hour
const SUPPORT_RATE_LIMIT = 10; // max support messages per IP per hour
const RATE_WINDOW_SEC = 3600;

const SUPPORT_TOPICS = {
  wrong_entry: "Wrong translation or grammar",
  missing_word: "Missing word",
  bug: "App bug or crash",
  question: "General question",
  other: "Other",
};

const SIMPLE_EMAIL_RE = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]{2,}$/;

function stripHeaderControls(value) {
  return String(value ?? "").replace(/[\r\n\0]+/g, " ").trim();
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function utf8ToBase64(str) {
  return bytesToBase64(new TextEncoder().encode(str));
}

function wrapBase64(b64, lineLen = 76) {
  const lines = [];
  for (let i = 0; i < b64.length; i += lineLen) {
    lines.push(b64.slice(i, i + lineLen));
  }
  return lines.join("\r\n");
}

function encodeMimeHeaderValue(str) {
  const clean = stripHeaderControls(str);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  // RFC 2047 limits each encoded-word to 75 octets: "=?UTF-8?B?" (10) + "?=" (2) = 12,
  // leaving 63 chars -> at most 45 raw UTF-8 bytes (60 base64 chars) per chunk.
  const encoder = new TextEncoder();
  const words = [];
  let chunk = "";
  let chunkBytes = 0;
  for (const ch of clean) {
    const chLen = encoder.encode(ch).length;
    if (chunkBytes + chLen > 45 && chunk.length > 0) {
      words.push(`=?UTF-8?B?${utf8ToBase64(chunk)}?=`);
      chunk = ch;
      chunkBytes = chLen;
    } else {
      chunk += ch;
      chunkBytes += chLen;
    }
  }
  if (chunk.length > 0) {
    words.push(`=?UTF-8?B?${utf8ToBase64(chunk)}?=`);
  }
  return words.join("\r\n ");
}

export function buildRawMime({ fromName, from, to, replyTo, subject, text, messageId }) {
  const safeFromName = encodeMimeHeaderValue(fromName);
  const safeSubject = encodeMimeHeaderValue(subject);
  const id = stripHeaderControls(messageId || `${Date.now()}.${Math.random().toString(36).slice(2, 10)}`);

  const headers = [
    `From: ${safeFromName} <${stripHeaderControls(from)}>`,
    `To: ${stripHeaderControls(to)}`,
  ];
  if (replyTo) {
    headers.push(`Reply-To: ${stripHeaderControls(replyTo)}`);
  }
  headers.push(
    `Subject: ${safeSubject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${id}@lexiklar.app>`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
  );

  const normalizedBody = String(text ?? "").replace(/\r?\n/g, "\r\n");
  const encodedBody = wrapBase64(utf8ToBase64(normalizedBody));
  return `${headers.join("\r\n")}\r\n\r\n${encodedBody}\r\n`;
}

async function sendNotificationEmail(env, { fromName, subject, text, replyTo, messageId }) {
  if (!env.SEND_EMAIL) {
    console.warn("SEND_EMAIL binding is not configured; skipping email notification");
    return false;
  }
  const raw = buildRawMime({
    fromName,
    from: SENDER_ADDRESS,
    to: RECIPIENT_ADDRESS,
    replyTo: replyTo || undefined,
    subject,
    text,
    messageId,
  });
  const msg = new EmailMessage(SENDER_ADDRESS, RECIPIENT_ADDRESS, raw);
  await env.SEND_EMAIL.send(msg);
  return true;
}

async function isRateLimited(ip, kv, bucket, limit) {
  const key = `rate:${bucket}:${ip}`;
  const entry = await kv.get(key, "json");
  const now = Date.now();
  if (!entry || now - entry.start > RATE_WINDOW_SEC * 1000) {
    await kv.put(key, JSON.stringify({ start: now, count: 1 }), { expirationTtl: RATE_WINDOW_SEC });
    return false;
  }
  entry.count++;
  await kv.put(key, JSON.stringify(entry), { expirationTtl: RATE_WINDOW_SEC });
  return entry.count > limit;
}

function isAuthorized(request, env) {
  const auth = request.headers.get("Authorization") || "";
  return Boolean(env.LEXIKLAR_ADMIN_TOKEN && auth === `Bearer ${env.LEXIKLAR_ADMIN_TOKEN}`);
}

async function listKvByPrefix(kv, prefix) {
  const list = await kv.list({ prefix });
  const items = [];
  for (const key of list.keys) {
    const value = await kv.get(key.name, "json");
    if (value) items.push(value);
  }
  items.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return items;
}

function formatReportEmail(report) {
  const typeLabel = report.type === "missing_word" ? "Missing word" : "Issue report";
  const subject = `[Lexiklar] ${typeLabel}: ${stripHeaderControls(report.word).slice(0, 120)}`;
  const lines = [
    `Type: ${report.type}`,
    `Word: ${report.word}`,
  ];
  if (report.file) {
    const encodedPath = report.file.split("/").map(encodeURIComponent).join("/");
    lines.push(`File: ${report.file}`);
    lines.push(`Link: https://lexiklar.app/word/${encodedPath}/`);
  }
  if (report.source) lines.push(`Source: ${report.source}`);
  if (report.details) {
    lines.push("", "Details:", report.details);
  }
  lines.push(
    "",
    `App version: ${report.appVersion || "unknown"}`,
    `DB version: ${report.dbVersion || "unknown"}`,
    `Timestamp: ${new Date(report.ts).toISOString()}`,
    `KV ID: ${report.id}`,
  );
  return { subject, text: lines.join("\n") };
}

function formatSupportEmail(entry) {
  const topicLabel = SUPPORT_TOPICS[entry.topic] || entry.topic;
  const subject = `[Lexiklar Support] ${topicLabel}`;
  const lines = [
    `Topic: ${topicLabel} (${entry.topic})`,
    `From: ${entry.email || "Not provided"}`,
    "",
    "Message:",
    entry.message,
    "",
    `User-Agent: ${entry.userAgent || "unknown"}`,
    `Timestamp: ${new Date(entry.ts).toISOString()}`,
    `KV ID: ${entry.id}`,
  ];
  return { subject, text: lines.join("\n") };
}

function htmlFallbackPage(title, heading, bodyText, status = 200) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title} — Lexiklar Support</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; max-width: 560px; margin: 48px auto; padding: 0 20px; line-height: 1.6; color: #1c1c1e; }
    a { color: #1a73e8; }
    @media (prefers-color-scheme: dark) { body { background: #121212; color: #e8eaed; } a { color: #8ab4f8; } }
  </style>
</head>
<body>
  <h1>${heading}</h1>
  <p>${bodyText}</p>
  <p><a href="https://lexiklar.app/support">&larr; Back to Lexiklar Support</a></p>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

async function parseSupportPayload(request) {
  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (contentType.includes("application/json")) {
    return { data: await request.json(), isFormPost: false };
  }
  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.includes("multipart/form-data")
  ) {
    const form = await request.formData();
    return {
      data: {
        topic: form.get("topic"),
        message: form.get("message"),
        email: form.get("email"),
        website: form.get("website"),
      },
      isFormPost: true,
    };
  }
  return { data: await request.json(), isFormPost: false };
}

function respondSupport(isFormPost, { ok, status, error, title, heading, bodyText }) {
  if (isFormPost) {
    return htmlFallbackPage(title, heading, bodyText, status);
  }
  return Response.json(ok ? { ok: true } : { ok: false, error }, {
    status,
    headers: CORS_HEADERS,
  });
}

async function handleReportPost(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (await isRateLimited(ip, env.REPORTS_KV, "report", REPORT_RATE_LIMIT)) {
    return Response.json(
      { ok: false, error: "Too many reports. Please try again later." },
      { status: 429, headers: CORS_HEADERS },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { ok: false, error: "Invalid JSON" },
      { status: 400, headers: CORS_HEADERS },
    );
  }

  const type = typeof body?.type === "string" ? body.type.trim().slice(0, 40) : "";
  const word = typeof body?.word === "string" ? body.word.trim().slice(0, 200) : "";
  const details = typeof body?.details === "string" ? body.details.trim().slice(0, 2000) || null : null;
  const file = typeof body?.file === "string" ? body.file.trim().slice(0, 200) || null : null;
  const source = typeof body?.source === "string" ? body.source.trim().slice(0, 100) || null : null;
  const appVersion = typeof body?.appVersion === "string" ? body.appVersion.trim().slice(0, 40) || null : null;
  const dbVersion = typeof body?.dbVersion === "string" ? body.dbVersion.trim().slice(0, 40) || null : null;

  if (!type || !word) {
    return Response.json(
      { ok: false, error: "Missing required fields: type, word" },
      { status: 400, headers: CORS_HEADERS },
    );
  }

  const ts = Date.now();
  const suffix = Math.random().toString(36).slice(2, 8);
  const id = `report:${ts}:${suffix}`;
  const report = {
    id,
    ts,
    type,
    word,
    details,
    file,
    source,
    appVersion,
    dbVersion,
  };

  try {
    await env.REPORTS_KV.put(id, JSON.stringify(report));
  } catch (err) {
    console.error("KV write failed:", err);
    return Response.json(
      { ok: false, error: "Internal error" },
      { status: 500, headers: CORS_HEADERS },
    );
  }

  try {
    const { subject, text } = formatReportEmail(report);
    await sendNotificationEmail(env, {
      fromName: "Lexiklar Reports",
      subject,
      text,
      messageId: `report-${ts}-${suffix}`,
    });
  } catch (err) {
    // Report is already safely stored in KV; log the email failure without breaking the client.
    console.error("Report email send failed:", err);
  }

  return Response.json({ ok: true }, { headers: CORS_HEADERS });
}

async function handleSupportPost(request, env) {
  let parsed;
  try {
    parsed = await parseSupportPayload(request);
  } catch {
    return Response.json(
      { ok: false, error: "Invalid request payload" },
      { status: 400, headers: CORS_HEADERS },
    );
  }

  const { data, isFormPost } = parsed;

  // Honeypot field: bots fill it, humans never see it. Silently succeed.
  if (typeof data?.website === "string" && data.website.trim().length > 0) {
    return respondSupport(isFormPost, {
      ok: true,
      status: 200,
      title: "Message sent",
      heading: "Message sent",
      bodyText: "Thanks for reaching out. We received your message.",
    });
  }

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (await isRateLimited(ip, env.REPORTS_KV, "support", SUPPORT_RATE_LIMIT)) {
    return respondSupport(isFormPost, {
      ok: false,
      status: 429,
      error: "Too many messages. Please try again later or email support@lexiklar.app.",
      title: "Too many messages",
      heading: "Too many messages",
      bodyText: "Please wait a while before sending another message, or email support@lexiklar.app directly.",
    });
  }

  const rawTopic = typeof data?.topic === "string" ? data.topic.trim() : "question";
  const topic = Object.hasOwn(SUPPORT_TOPICS, rawTopic) ? rawTopic : "other";
  const message = typeof data?.message === "string" ? data.message.trim() : "";
  const rawEmail = typeof data?.email === "string" ? data.email.trim() : "";

  if (message.length < 5) {
    return respondSupport(isFormPost, {
      ok: false,
      status: 400,
      error: "Please enter a message (at least 5 characters).",
      title: "Message too short",
      heading: "Please enter a message",
      bodyText: "Your message needs to be at least 5 characters long.",
    });
  }
  if (message.length > 5000) {
    return respondSupport(isFormPost, {
      ok: false,
      status: 400,
      error: "Message is too long (maximum 5,000 characters).",
      title: "Message too long",
      heading: "Message is too long",
      bodyText: "Please shorten your message to 5,000 characters or fewer.",
    });
  }

  let email = null;
  if (rawEmail.length > 0) {
    if (rawEmail.length > 254 || /[\r\n]/.test(rawEmail) || !SIMPLE_EMAIL_RE.test(rawEmail)) {
      return respondSupport(isFormPost, {
        ok: false,
        status: 400,
        error: "Please enter a valid email address or leave the email field blank.",
        title: "Invalid email",
        heading: "Invalid email address",
        bodyText: "Please go back and enter a valid email address, or leave the email field blank.",
      });
    }
    email = rawEmail;
  }

  const ts = Date.now();
  const suffix = Math.random().toString(36).slice(2, 8);
  const id = `support:${ts}:${suffix}`;
  const entry = {
    id,
    ts,
    topic,
    message,
    email,
    userAgent: (request.headers.get("User-Agent") || "").slice(0, 300) || null,
  };

  try {
    await env.REPORTS_KV.put(id, JSON.stringify(entry));
  } catch (err) {
    console.error("Support KV write failed:", err);
    return respondSupport(isFormPost, {
      ok: false,
      status: 500,
      error: "Could not save your message. Please email support@lexiklar.app instead.",
      title: "Something went wrong",
      heading: "Could not send message",
      bodyText: "Please try again or email support@lexiklar.app directly.",
    });
  }

  try {
    const { subject, text } = formatSupportEmail(entry);
    await sendNotificationEmail(env, {
      fromName: "Lexiklar Support",
      subject,
      text,
      replyTo: email || undefined,
      messageId: `support-${ts}-${suffix}`,
    });
  } catch (err) {
    // Submission is already saved in KV; log failure so it can be investigated.
    console.error("Support email send failed:", err);
  }

  return respondSupport(isFormPost, {
    ok: true,
    status: 200,
    title: "Message sent",
    heading: "Message sent",
    bodyText: email
      ? "Thanks for reaching out. We received your message and will reply to your email soon."
      : "Thanks for reaching out. We received your message.",
  });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (url.pathname === "/reports" && request.method === "GET") {
      if (!isAuthorized(request, env)) {
        return Response.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: CORS_HEADERS });
      }
      const reports = await listKvByPrefix(env.REPORTS_KV, "report:");
      return Response.json(reports, { headers: CORS_HEADERS });
    }

    if (url.pathname === "/support" && request.method === "GET") {
      if (!isAuthorized(request, env)) {
        return Response.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: CORS_HEADERS });
      }
      const messages = await listKvByPrefix(env.REPORTS_KV, "support:");
      return Response.json(messages, { headers: CORS_HEADERS });
    }

    if (url.pathname === "/report" && request.method === "POST") {
      return handleReportPost(request, env);
    }

    if (url.pathname === "/support" && request.method === "POST") {
      return handleSupportPost(request, env);
    }

    return new Response("Not found", { status: 404, headers: CORS_HEADERS });
  },
};
