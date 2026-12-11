/**
 * Cloudflare Pages Function for German `/de/word/*` routes.
 *
 * `params.path` captures only segments after `/de/word/`, so `"de"` is never
 * parsed as part-of-speech or lemma.
 */

import type { PagesContext } from "../../../src/seo/cloudflare";
import { handleWordPage } from "../../../src/seo/handlers";

export function onRequestGet(context: PagesContext): Promise<Response> {
  return handleWordPage(context, "de");
}

export const onRequestHead = onRequestGet;
