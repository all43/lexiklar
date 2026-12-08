/**
 * Cloudflare Pages Function for instant edge autocomplete search:
 *   GET /api/search?q=<query>&limit=10
 *
 * Queries Cloudflare D1 (`SEO_DB`) using the `idx_seo_words_lemma_nocase` index
 * so first-time web visitors on SSR word/directory pages can search immediately
 * without downloading the offline SQLite database.
 */

import { encodeWordPath, formatGlossEn } from "../../src/seo/renderer";
import { withEdgeCache, type PagesContext } from "../../src/seo/cloudflare";

const SEARCH_CACHE_CONTROL = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

const UMLAUT_SWAP: Record<string, string> = {
  ä: "Ä",
  Ä: "ä",
  ö: "Ö",
  Ö: "ö",
  ü: "Ü",
  Ü: "ü",
};

function escapeLike(str: string): string {
  return str.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

interface SearchRow {
  file: string;
  lemma: string;
  pos: string;
  article: string | null;
  gender: string | null;
  gloss_en: string | null;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": status === 200 ? SEARCH_CACHE_CONTROL : "no-store",
    },
  });
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const rawQuery = (url.searchParams.get("q") || "").trim();
  const limit = Math.min(20, Math.max(1, Number.parseInt(url.searchParams.get("limit") || "10", 10) || 10));

  if (!rawQuery || !env.SEO_DB) {
    return jsonResponse({ results: [] });
  }

  return withEdgeCache(context, async () => {
    const db = env.SEO_DB!;
    const pattern = `${escapeLike(rawQuery)}%`;
    const firstChar = rawQuery[0];
    const swappedFirst = UMLAUT_SWAP[firstChar];

    try {
      let rows: SearchRow[];

      if (swappedFirst) {
        // SQLite's NOCASE collation only folds ASCII a-z, so match both ä/Ä, ö/Ö, ü/Ü prefixes.
        const altPattern = `${escapeLike(swappedFirst + rawQuery.slice(1))}%`;
        const res = await db
          .prepare(
            `SELECT file, lemma, pos, article, gender, gloss_en
             FROM seo_words
             WHERE lemma COLLATE NOCASE LIKE ? ESCAPE '\\'
                OR lemma COLLATE NOCASE LIKE ? ESCAPE '\\'
             ORDER BY
               CASE WHEN lower(lemma) = lower(?) THEN 0 ELSE 1 END,
               COALESCE(frequency, 999999) ASC,
               length(lemma) ASC,
               lemma ASC
             LIMIT ?`,
          )
          .bind(pattern, altPattern, rawQuery, limit)
          .all<SearchRow>();
        rows = res.results;
      } else {
        const res = await db
          .prepare(
            `SELECT file, lemma, pos, article, gender, gloss_en
             FROM seo_words
             WHERE lemma COLLATE NOCASE LIKE ? ESCAPE '\\'
             ORDER BY
               CASE WHEN lower(lemma) = lower(?) THEN 0 ELSE 1 END,
               COALESCE(frequency, 999999) ASC,
               length(lemma) ASC,
               lemma ASC
             LIMIT ?`,
          )
          .bind(pattern, rawQuery, limit)
          .all<SearchRow>();
        rows = res.results;
      }

      return jsonResponse({
        results: rows.map((r) => ({
          file: r.file,
          href: `/word/${encodeWordPath(r.file)}/`,
          lemma: r.lemma,
          pos: r.pos.toLowerCase(),
          article: r.article,
          gender: r.gender,
          gloss_en: formatGlossEn(r.gloss_en),
        })),
      });
    } catch (err) {
      console.error("D1 search failed:", rawQuery, err);
      return jsonResponse({ results: [] }, 500);
    }
  });
}

export const onRequestHead = onRequestGet;
