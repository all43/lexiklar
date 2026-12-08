/**
 * Minimal Cloudflare Pages Functions + D1 type declarations and edge-caching helper.
 * Kept self-contained so we don't need @cloudflare/workers-types as a dependency.
 */

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

export interface SeoEnv {
  ASSETS: {
    fetch: (request: Request | URL | string) => Promise<Response>;
  };
  SEO_DB?: D1Database;
}

export interface PagesContext {
  request: Request;
  env: SeoEnv;
  params: Record<string, string | string[] | undefined>;
  waitUntil: (promise: Promise<unknown>) => void;
}

export const HTML_CACHE_CONTROL = "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";
export const XML_CACHE_CONTROL = "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";

function getDefaultCache(): Cache | null {
  const c = (globalThis as unknown as { caches?: { default?: Cache } }).caches;
  return c?.default ?? null;
}

/**
 * Serve from Cloudflare's edge cache when available; on miss, run `produce()`
 * and asynchronously populate the cache for 200 OK responses.
 */
export async function withEdgeCache(
  context: PagesContext,
  produce: () => Promise<Response>,
): Promise<Response> {
  if (context.request.method !== "GET") {
    return produce();
  }

  const cache = getDefaultCache();
  const cacheKey = new Request(context.request.url, { method: "GET" });

  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  const response = await produce();
  if (cache && response.status === 200) {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  }
  return response;
}

export function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": status === 200 ? HTML_CACHE_CONTROL : "no-store",
    },
  });
}

export function xmlResponse(xml: string, status = 200): Response {
  return new Response(xml, {
    status,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": status === 200 ? XML_CACHE_CONTROL : "no-store",
    },
  });
}

import { BASE_URL, encodeWordPath, renderSitemapUrlSet } from "./renderer";

export async function getLastModDate(db: D1Database): Promise<string> {
  try {
    const row = await db
      .prepare("SELECT value FROM seo_meta WHERE key = 'synced_at'")
      .first<{ value: string }>();
    if (row?.value) {
      return row.value.split("T")[0];
    }
  } catch {
    // ignore if table/row missing
  }
  return new Date().toISOString().split("T")[0];
}

export async function handleWordSitemap(
  context: PagesContext,
  bucket: "NOUN" | "VERB" | "ADJECTIVE" | "OTHER",
): Promise<Response> {
  const { env } = context;
  if (!env.SEO_DB) {
    return xmlResponse(renderSitemapUrlSet([], new Date().toISOString().split("T")[0]));
  }

  return withEdgeCache(context, async () => {
    const db = env.SEO_DB!;
    const lastmod = await getLastModDate(db);
    const stmt =
      bucket === "OTHER"
        ? db.prepare("SELECT file, frequency FROM seo_words WHERE pos NOT IN ('NOUN', 'VERB', 'ADJECTIVE')")
        : db.prepare("SELECT file, frequency FROM seo_words WHERE pos = ?").bind(bucket);

    const res = await stmt.all<{ file: string; frequency: number | null }>();
    const urls = res.results.map((w) => ({
      loc: `${BASE_URL}/word/${encodeWordPath(w.file)}/`,
      priority: bucket === "OTHER" ? "0.5" : w.frequency && w.frequency <= 1000 ? "0.8" : "0.6",
      changefreq: "monthly",
    }));
    return xmlResponse(renderSitemapUrlSet(urls, lastmod));
  });
}
