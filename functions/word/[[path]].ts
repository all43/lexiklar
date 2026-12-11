/**
 * Cloudflare Pages Function for English (default) `/word/*` routes.
 */

import type { PagesContext } from "../../src/seo/cloudflare";
import { handleWordPage } from "../../src/seo/handlers";

export function onRequestGet(context: PagesContext): Promise<Response> {
  return handleWordPage(context, "en");
}

export const onRequestHead = onRequestGet;
