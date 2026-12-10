import { connection } from "next/server";
import { prerenderDeferred } from "@/lib/build-phase";
import { getSitemapSnapshot } from "@/lib/seo/sitemap-data";
import { renderSitemapIndex, sitemapFiles } from "@/lib/seo/sitemap";

/** Regenerated at most once an hour (ISR). Keep in sync with SITEMAP_REVALIDATE_SECONDS. */
export const revalidate = 3600;

/** Sitemap index: one file per locale (/sitemaps/{locale}.xml, then {locale}-2.xml, … past 5,000 URLs). */
export async function GET(): Promise<Response> {
  // Builds without a database (Docker, src/lib/build-phase.ts) cannot prerender this route: it then
  // renders per request, still from the hour-long snapshot cache.
  if (prerenderDeferred()) await connection();
  const snapshot = await getSitemapSnapshot();
  return new Response(renderSitemapIndex(sitemapFiles(snapshot)), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
