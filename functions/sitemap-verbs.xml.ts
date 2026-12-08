import { handleWordSitemap, type PagesContext } from "../src/seo/cloudflare";

export async function onRequestGet(context: PagesContext): Promise<Response> {
  return handleWordSitemap(context, "VERB");
}

export const onRequestHead = onRequestGet;
