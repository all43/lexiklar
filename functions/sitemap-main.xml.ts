import { getMainSitemapUrls, renderSitemapUrlSet } from "../src/seo/renderer";
import { getLastModDate, withEdgeCache, xmlResponse, type PagesContext } from "../src/seo/cloudflare";

export async function onRequestGet(context: PagesContext): Promise<Response> {
  return withEdgeCache(context, async () => {
    const lastmod = context.env.SEO_DB
      ? await getLastModDate(context.env.SEO_DB)
      : new Date().toISOString().split("T")[0];
    return xmlResponse(renderSitemapUrlSet(getMainSitemapUrls(), lastmod));
  });
}

export const onRequestHead = onRequestGet;
