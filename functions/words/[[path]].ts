/**
 * Cloudflare Pages Function for English (default) `/words/*` directory & hub pages.
 */

import type { PagesContext } from "../../src/seo/cloudflare";
import { handleWordsDirectory } from "../../src/seo/handlers";

export function onRequestGet(context: PagesContext): Promise<Response> {
  return handleWordsDirectory(context, "en");
}

export const onRequestHead = onRequestGet;
