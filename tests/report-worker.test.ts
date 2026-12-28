import { describe, it, expect, vi, beforeEach } from "vitest";

const sentMessages: { from: string; to: string; raw: string }[] = [];

vi.mock("cloudflare:email", () => {
  return {
    EmailMessage: class MockEmailMessage {
      from: string;
      to: string;
      raw: string;
      constructor(from: string, to: string, raw: string) {
        this.from = from;
        this.to = to;
        this.raw = raw;
      }
    },
  };
});

import worker, { buildRawMime } from "../workers/report-worker.js";

function createMockKv() {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string, type?: string) {
      const val = store.get(key);
      if (val === undefined) return null;
      return type === "json" ? JSON.parse(val) : val;
    },
    async put(key: string, val: string) {
      store.set(key, val);
    },
    async list({ prefix }: { prefix: string }) {
      const keys = [...store.keys()]
        .filter((k) => k.startsWith(prefix))
        .map((name) => ({ name }));
      return { keys };
    },
  };
}

function decodeMimeBody(raw: string): string {
  const [, body] = raw.split("\r\n\r\n");
  const clean = body.replace(/\r\n/g, "");
  return Buffer.from(clean, "base64").toString("utf8");
}

describe("report-worker", () => {
  let kv: ReturnType<typeof createMockKv>;
  let env: {
    REPORTS_KV: ReturnType<typeof createMockKv>;
    SEND_EMAIL: { send: ReturnType<typeof vi.fn> };
    LEXIKLAR_ADMIN_TOKEN: string;
  };

  beforeEach(() => {
    sentMessages.length = 0;
    kv = createMockKv();
    env = {
      REPORTS_KV: kv,
      SEND_EMAIL: {
        send: vi.fn(async (msg: { from: string; to: string; raw: string }) => {
          sentMessages.push(msg);
        }),
      },
      LEXIKLAR_ADMIN_TOKEN: "test-secret-token",
    };
  });

  it("stores word report in KV and sends UTF-8 MIME email", async () => {
    const req = new Request("https://reports.lexiklar.app/report", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "1.2.3.4" },
      body: JSON.stringify({
        type: "incorrect_data",
        word: "Ärger",
        file: "nouns/Ärger",
        details: "Wrong plural note for Ärger",
        appVersion: "1.2.5",
        dbVersion: "abcd1234",
      }),
    });

    const resp = await worker.fetch(req, env);
    expect(resp.status).toBe(200);
    expect(await resp.json()).toEqual({ ok: true });

    const storedKeys = [...kv.store.keys()].filter((k) => k.startsWith("report:"));
    expect(storedKeys).toHaveLength(1);
    const saved = JSON.parse(kv.store.get(storedKeys[0])!);
    expect(saved.word).toBe("Ärger");
    expect(saved.type).toBe("incorrect_data");

    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].from).toBe("noreply@lexiklar.app");
    expect(sentMessages[0].to).toBe("mail@malikov.dev");
    expect(sentMessages[0].raw).toContain("Subject: =?UTF-8?B?");
    const body = decodeMimeBody(sentMessages[0].raw);
    expect(body).toContain("Word: Ärger");
    expect(body).toContain("https://lexiklar.app/word/nouns/%C3%84rger/");
    expect(body).toContain("Wrong plural note for Ärger");
  });

  it("still succeeds on KV save if email send fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    env.SEND_EMAIL.send.mockRejectedValueOnce(new Error("Email Routing disabled"));

    const req = new Request("https://reports.lexiklar.app/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "missing_word", word: "Krankenhaus" }),
    });

    const resp = await worker.fetch(req, env);
    expect(resp.status).toBe(200);
    expect([...kv.store.keys()].filter((k) => k.startsWith("report:"))).toHaveLength(1);
    errorSpy.mockRestore();
  });

  it("stores support message in KV and sends email with Reply-To", async () => {
    const req = new Request("https://reports.lexiklar.app/support", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "5.6.7.8",
        "User-Agent": "Mozilla/5.0 Test",
      },
      body: JSON.stringify({
        topic: "bug",
        message: "Search freezes after typing Straße on Android.",
        email: "learner@example.com",
        website: "",
      }),
    });

    const resp = await worker.fetch(req, env);
    expect(resp.status).toBe(200);
    expect(await resp.json()).toEqual({ ok: true });

    const storedKeys = [...kv.store.keys()].filter((k) => k.startsWith("support:"));
    expect(storedKeys).toHaveLength(1);
    const saved = JSON.parse(kv.store.get(storedKeys[0])!);
    expect(saved.email).toBe("learner@example.com");
    expect(saved.topic).toBe("bug");

    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].raw).toContain("Reply-To: learner@example.com\r\n");
    expect(sentMessages[0].raw).toContain("Subject: [Lexiklar Support] App bug or crash\r\n");
    const body = decodeMimeBody(sentMessages[0].raw);
    expect(body).toContain("Search freezes after typing Straße on Android.");
  });

  it("silently ignores honeypot spam submissions", async () => {
    const req = new Request("https://reports.lexiklar.app/support", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topic: "question",
        message: "Buy cheap links now!",
        website: "https://spam.example",
      }),
    });

    const resp = await worker.fetch(req, env);
    expect(resp.status).toBe(200);
    expect([...kv.store.keys()].filter((k) => k.startsWith("support:"))).toHaveLength(0);
    expect(sentMessages).toHaveLength(0);
  });

  it("rejects header injection in support email field", async () => {
    const req = new Request("https://reports.lexiklar.app/support", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topic: "question",
        message: "Testing email validation.",
        email: "evil@example.com\r\nBcc: victim@example.com",
      }),
    });

    const resp = await worker.fetch(req, env);
    expect(resp.status).toBe(400);
    expect(sentMessages).toHaveLength(0);
  });

  it("supports no-JS form-urlencoded fallback on /support", async () => {
    const form = new URLSearchParams({
      topic: "missing_word",
      message: "Please add the word Fernweh.",
      email: "",
      website: "",
    });
    const req = new Request("https://reports.lexiklar.app/support", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });

    const resp = await worker.fetch(req, env);
    expect(resp.status).toBe(200);
    expect(resp.headers.get("Content-Type")).toContain("text/html");
    const html = await resp.text();
    expect(html).toContain("Message sent");
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].raw).not.toContain("Reply-To:");
  });

  it("protects GET /support and GET /reports with Bearer auth", async () => {
    const unauth = await worker.fetch(new Request("https://reports.lexiklar.app/support"), env);
    expect(unauth.status).toBe(401);

    const auth = await worker.fetch(
      new Request("https://reports.lexiklar.app/support", {
        headers: { Authorization: "Bearer test-secret-token" },
      }),
      env,
    );
    expect(auth.status).toBe(200);
    expect(await auth.json()).toEqual([]);
  });

  it("strips CRLF from MIME headers in buildRawMime", () => {
    const raw = buildRawMime({
      fromName: "Lexiklar\r\nBcc: bad@example.com",
      from: "noreply@lexiklar.app",
      to: "mail@malikov.dev",
      subject: "Line1\r\nLine2",
      text: "Body text",
    });
    expect(raw).not.toContain("\r\nBcc:");
    expect(raw).toContain("Subject: Line1 Line2\r\n");
  });

  it("folds long UTF-8 subjects into RFC 2047 chunks <= 75 chars", () => {
    const raw = buildRawMime({
      fromName: "Lexiklar Reports",
      from: "noreply@lexiklar.app",
      to: "mail@malikov.dev",
      subject: "[Lexiklar] Missing word: Donaudampfschifffahrtsgesellschaftskapitänsmütze mit Übergröße",
      text: "Body",
    });
    const subjectMatch = raw.match(/Subject: ([\s\S]*?)\r\nDate:/);
    expect(subjectMatch).not.toBeNull();
    const encodedWords = subjectMatch![1].split("\r\n ");
    expect(encodedWords.length).toBeGreaterThan(1);
    for (const w of encodedWords) {
      expect(w.length).toBeLessThanOrEqual(75);
      expect(w).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    }
    const decoded = encodedWords
      .map((w) => Buffer.from(w.slice(10, -2), "base64").toString("utf8"))
      .join("");
    expect(decoded).toBe("[Lexiklar] Missing word: Donaudampfschifffahrtsgesellschaftskapitänsmütze mit Übergröße");
  });
});
