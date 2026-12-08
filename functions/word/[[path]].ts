/**
 * Cloudflare Pages Function for /word/* routes.
 *
 * Renders SEO-optimized HTML on the edge from Cloudflare D1 (`SEO_DB`) and
 * caches the result at the edge. Falls back to the SPA shell if `SEO_DB` is
 * not configured or if the word key is not found.
 */

import { encodeWordPath, renderWordPage, type SeoWordRow } from "../../src/seo/renderer";
import { detectSeoLocale } from "../../src/seo/i18n";
import { htmlResponse, withEdgeCache, type PagesContext } from "../../src/seo/cloudflare";

function extractFileKey(params: PagesContext["params"]): string | null {
  const raw = params.path;
  const segments = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const cleaned = segments
    .filter((s) => s.length > 0)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
  if (cleaned.length < 2) return null;
  return cleaned.join("/");
}

const POS_DIR_TO_DB: Record<string, string> = {
  nouns: "NOUN",
  verbs: "VERB",
  adjectives: "ADJECTIVE",
  adverbs: "ADVERB",
  phrases: "PHRASE",
  names: "PROPER NOUN",
  postpositions: "PREPOSITION",
  prepositions: "PREPOSITION",
  pronouns: "PRONOUN",
  determiners: "DETERMINER",
  conjunctions: "CONJUNCTION",
  particles: "PARTICLE",
  numerals: "NUMERAL",
  interjections: "INTERJECTION",
  abbreviations: "ABBREVIATION",
};

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request, env, params } = context;

  const fileKey = extractFileKey(params);
  if (!env.SEO_DB || !fileKey) {
    return env.ASSETS.fetch(new URL("/", request.url));
  }

  const { locale, fromQuery } = detectSeoLocale(request);

  return withEdgeCache(
    context,
    async () => {
      try {
        const row = await env.SEO_DB!
          .prepare(
            "SELECT file, lemma, pos, gender, article, frequency, gloss_en, data, examples FROM seo_words WHERE file = ?",
          )
          .bind(fileKey)
          .first<SeoWordRow>();

        if (row) {
          return htmlResponse(renderWordPage(row, locale));
        }

        // Homonym fallback: e.g. /word/verbs/mögen/ -> 301 to /word/verbs/mögen_etwas/
        const slashIdx = fileKey.indexOf("/");
        if (slashIdx > 0) {
          const dir = fileKey.slice(0, slashIdx);
          const lemma = fileKey.slice(slashIdx + 1);
          const dbPos = POS_DIR_TO_DB[dir];
          if (dbPos && lemma) {
            const match = await env.SEO_DB!
              .prepare(
                `SELECT file FROM seo_words
                 WHERE lemma COLLATE NOCASE = ? AND pos = ?
                 ORDER BY COALESCE(frequency, 999999) ASC
                 LIMIT 1`,
              )
              .bind(lemma, dbPos)
              .first<{ file: string }>();
            if (match?.file && match.file !== fileKey) {
              const target = new URL(`/word/${encodeWordPath(match.file)}/`, request.url);
              return Response.redirect(target.toString(), 301);
            }
          }
        }
      } catch (err) {
        console.error("D1 word lookup failed:", fileKey, err);
      }

      // Fallback to SPA shell so client-side router can handle unknown/legacy routes
      return env.ASSETS.fetch(new URL("/", request.url));
    },
    { locale, setLocaleCookie: fromQuery },
  );
}

export const onRequestHead = onRequestGet;
