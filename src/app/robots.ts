import type { MetadataRoute } from "next";
import { LOCALE_CODES } from "@/config/site";
import { absoluteUrl } from "@/lib/seo/urls";

/** Locale-prefixed areas crawlers stay out of (private, or endless filter / query combinations). */
const DISALLOWED_SECTIONS = ["admin", "account", "checkout", "search"] as const;

/**
 * /robots.txt: the storefront is open; the admin, account, checkout and search pages and the
 * API are not. Points to the sitemap index on NEXT_PUBLIC_SITE_URL.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", ...LOCALE_CODES.flatMap((locale) => DISALLOWED_SECTIONS.map((section) => `/${locale}/${section}`))],
      },
    ],
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
