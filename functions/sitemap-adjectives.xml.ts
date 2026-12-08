import { handleWordSitemap, type PagesContext } from "../src/seo/cloudflare";

export async function onRequestGet(context: PagesContext): Promise<Response> {
  return handleWordSitemap(context, "ADJECTIVE");
}

export const onRequestHead = onRequestGet;
