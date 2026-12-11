/**
 * Redirect bare `/de` or `/de/` to the German dictionary directory `/de/words/`.
 */

import type { PagesContext } from "../../src/seo/cloudflare";

export function onRequestGet(context: PagesContext): Response {
  return Response.redirect(new URL("/de/words/", context.request.url).toString(), 302);
}

export const onRequestHead = onRequestGet;
