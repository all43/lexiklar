/**
 * Cloudflare Pages Function for /words/* directory & hub pages:
 *   - /words/                    (dictionary directory index)
 *   - /words/false-friends/      (false friends hub)
 *   - /words/confusable-pairs/   (confusable pairs hub)
 *   - /words/<pos>/              (paginated POS listing, e.g. /words/noun/?page=2)
 */

import {
  posSlugToDbPos,
  renderConfusablePairsHub,
  renderDirectoryIndex,
  renderFalseFriendsHub,
  renderPosDirectoryPage,
  type DirectoryWordSummary,
} from "../../src/seo/renderer";
import { detectSeoLocale } from "../../src/seo/i18n";
import { htmlResponse, withEdgeCache, type PagesContext } from "../../src/seo/cloudflare";

const PAGE_SIZE = 200;

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request, env, params } = context;

  if (!env.SEO_DB) {
    return env.ASSETS.fetch(new URL("/", request.url));
  }

  const raw = params.path;
  const segments = (Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : []).filter(Boolean);

  const { locale, fromQuery } = detectSeoLocale(request);

  return withEdgeCache(
    context,
    async () => {
      const db = env.SEO_DB!;
      try {
        // 1. /words/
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

        // 2. /words/false-friends/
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

        // 3. /words/confusable-pairs/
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

        // 4. /words/<pos>/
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
    },
    { locale, setLocaleCookie: fromQuery },
  );
}

export const onRequestHead = onRequestGet;
