import { LOCALE_CODES } from "@/config/site";
import { staticParams } from "@/lib/build-phase";
import { getSitemapSnapshot } from "@/lib/seo/sitemap-data";
import { parseSitemapFileName, renderUrlset, sitemapFileName, sitemapPage, sitemapUrlsFor } from "@/lib/seo/sitemap";

/** Regenerated at most once an hour (ISR). Keep in sync with SITEMAP_REVALIDATE_SECONDS. */
export const revalidate = 3600;

/** The first file of every locale is known up front; further pages ({locale}-2.xml, …) render on first request. */
export const dynamicParams = true;

// Docker image builds defer these prerenders to the first request (src/lib/build-phase.ts).
export function generateStaticParams(): { file: string }[] {
  return staticParams(() => LOCALE_CODES.map((locale) => ({ file: sitemapFileName(locale, 1) })));
}

type Context = { params: Promise<{ file: string }> };

/** One locale's URLs (5,000 per file) with lastmod and hreflang alternates. */
export async function GET(_request: Request, { params }: Context): Promise<Response> {
  const parsed = parseSitemapFileName((await params).file);
  if (!parsed) return new Response(null, { status: 404 });
  const urls = sitemapPage(sitemapUrlsFor(await getSitemapSnapshot(), parsed.locale), parsed.page);
  if (!urls) return new Response(null, { status: 404 });
  return new Response(renderUrlset(urls), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
