/**
 * Shared Cloudflare Pages Function handlers for localized SSR routes:
 *   - `/word/*` and `/de/word/*`
 *   - `/words/*` and `/de/words/*`
 *
 * Kept under `src/seo/` (not `functions/`) because Cloudflare Pages treats every
 * file inside `functions/` as a routed endpoint.
 */

import {
  encodeWordPath,
  posSlugToDbPos,
  renderConfusablePairsHub,
  renderDirectoryIndex,
  renderFalseFriendsHub,
  renderPosDirectoryPage,
  renderWordPage,
  type DirectoryWordSummary,
  type SeoWordRow,
} from "./renderer";
import { seoPrefix, type SeoLocale } from "./i18n";
import { htmlResponse, redirectLegacyLangParam, withEdgeCache, type PagesContext } from "./cloudflare";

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

const PAGE_SIZE = 200;

export function extractFileKey(params: PagesContext["params"]): string | null {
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

export async function handleWordPage(context: PagesContext, locale: SeoLocale): Promise<Response> {
  const { request, env, params } = context;

  const legacyRedirect = redirectLegacyLangParam(request);
  if (legacyRedirect) {
    return legacyRedirect;
  }

  const fileKey = extractFileKey(params);
  if (!env.SEO_DB || !fileKey) {
    return env.ASSETS.fetch(new URL("/", request.url));
  }

  const prefix = seoPrefix(locale);

  return withEdgeCache(context, async () => {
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
            const target = new URL(`${prefix}/word/${encodeWordPath(match.file)}/`, request.url);
            return Response.redirect(target.toString(), 301);
          }
        }
      }
    } catch (err) {
      console.error("D1 word lookup failed:", fileKey, err);
    }

    // Fallback to SPA shell so client-side router can handle unknown/legacy routes
    return env.ASSETS.fetch(new URL("/", request.url));
  });
}

export async function handleWordsDirectory(context: PagesContext, locale: SeoLocale): Promise<Response> {
  const { request, env, params } = context;

  const legacyRedirect = redirectLegacyLangParam(request);
  if (legacyRedirect) {
    return legacyRedirect;
  }

  if (!env.SEO_DB) {
    return env.ASSETS.fetch(new URL("/", request.url));
  }

  const raw = params.path;
  const segments = (Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : []).filter(Boolean);

  return withEdgeCache(context, async () => {
    const db = env.SEO_DB!;
    try {
      // 1. /words/ or /de/words/
      if (segments.length === 0) {
        const [posRes, topRes] = await Promise.all([
          db
            .prepare("SELECT pos, COUNT(*) AS count FROM seo_words GROUP BY pos ORDER BY count DESC")
            .all<{ pos: string; count: number }>(),
          db
            .prepare(
              "SELECT lemma, pos, file, gloss_en, article FROM seo_words WHERE frequency IS NOT NULL ORDER BY frequency ASC LIMIT 60",
            )
            .all<DirectoryWordSummary>(),
        ]);
        return htmlResponse(renderDirectoryIndex(posRes.results, topRes.results, locale));
      }

      const slug = segments[0].toLowerCase();

      // 2. /words/false-friends/ or /de/words/false-friends/
      if (slug === "false-friends" && segments.length === 1) {
        const res = await db
          .prepare(
            "SELECT lemma, file, json_extract(data, '$.false_friend_en') AS ff FROM seo_words WHERE has_false_friend = 1 ORDER BY lemma ASC",
          )
          .all<{ lemma: string; file: string; ff: string }>();
        const words = res.results
          .filter((r) => r.ff)
          .map((r) => ({ lemma: r.lemma, file: r.file, ff: JSON.parse(r.ff) }));
        return htmlResponse(renderFalseFriendsHub(words, locale));
      }

      // 3. /words/confusable-pairs/ or /de/words/confusable-pairs/
      if (slug === "confusable-pairs" && segments.length === 1) {
        const res = await db
          .prepare(
            "SELECT lemma, file, json_extract(data, '$.confusable_pairs') AS cp FROM seo_words WHERE has_confusable = 1 ORDER BY lemma ASC",
          )
          .all<{ lemma: string; file: string; cp: string }>();
        const words = res.results
          .filter((r) => r.cp)
          .map((r) => ({ lemma: r.lemma, file: r.file, cp: JSON.parse(r.cp) }));
        return htmlResponse(renderConfusablePairsHub(words, locale));
      }

      // 4. /words/<pos>/ or /de/words/<pos>/
      if (segments.length === 1) {
        const dbPos = posSlugToDbPos(slug);
        const url = new URL(request.url);
        const page = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1);
        const offset = (page - 1) * PAGE_SIZE;

        const countRow = await db
          .prepare("SELECT COUNT(*) AS total FROM seo_words WHERE pos = ?")
          .bind(dbPos)
          .first<{ total: number }>();

        const total = countRow?.total ?? 0;
        if (total === 0) {
          return htmlResponse("Not Found", 404);
        }

        const wordsRes = await db
          .prepare(
            `SELECT lemma, file, gloss_en, article
             FROM seo_words
             WHERE pos = ?
             ORDER BY COALESCE(frequency, 999999) ASC, lemma ASC
             LIMIT ? OFFSET ?`,
          )
          .bind(dbPos, PAGE_SIZE, offset)
          .all<DirectoryWordSummary>();

        return htmlResponse(renderPosDirectoryPage(dbPos, wordsRes.results, total, page, PAGE_SIZE, locale));
      }
    } catch (err) {
      console.error("D1 directory lookup failed:", segments, err);
    }

    return env.ASSETS.fetch(new URL("/", request.url));
  });
}
