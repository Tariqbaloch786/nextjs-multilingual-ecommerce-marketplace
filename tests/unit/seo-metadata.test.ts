import { describe, expect, it } from "vitest";
import { LOCALE_CODES } from "@/config/site";
import { buildPageMetadata, contentVersion, defaultOgImagePath, logoPath, ROBOTS, truncateDescription, type PageMetadataInput } from "@/lib/seo/metadata";
import { OG_LOCALES, absoluteUrl, hreflangLinks, localizedPath, samePathInEveryLocale, siteUrl, slugPaths } from "@/lib/seo/urls";

const ORIGIN = "https://shop.example.com";

describe("siteUrl", () => {
  it("uses NEXT_PUBLIC_SITE_URL's origin without a trailing slash", () => {
    expect(siteUrl("https://shop.example.com/")).toBe(ORIGIN);
    expect(siteUrl(" https://shop.example.com:8443/ignored/path ")).toBe("https://shop.example.com:8443");
  });

  it("falls back to localhost for unset, invalid or non-http values", () => {
    for (const value of [undefined, "", "   ", "not a url", "ftp://example.com", "javascript:alert(1)"]) expect(siteUrl(value)).toBe("http://localhost:3000");
  });
});

describe("paths and URLs", () => {
  it("prefixes every path with the locale", () => {
    expect(localizedPath("de", "")).toBe("/de");
    expect(localizedPath("de", "/")).toBe("/de");
    expect(localizedPath("zh-CN", "/c/shouji")).toBe("/zh-CN/c/shouji");
    expect(() => localizedPath("en", "c/x")).toThrow();
  });

  it("keeps absolute URLs and resolves site paths", () => {
    expect(absoluteUrl("https://picsum.photos/a.jpg", ORIGIN)).toBe("https://picsum.photos/a.jpg");
    expect(absoluteUrl("/uploads/a.webp", ORIGIN)).toBe(`${ORIGIN}/uploads/a.webp`);
  });

  it("encodes slugs", () => {
    expect(slugPaths("/p", { en: "a b", de: "kleid" })).toEqual({ en: "/p/a%20b", de: "/p/kleid" });
  });

  it("has an og:locale (language_TERRITORY) for every locale", () => {
    for (const code of LOCALE_CODES) expect(OG_LOCALES[code]).toMatch(/^[a-z]{2}_[A-Z]{2}$/);
  });
});

describe("hreflangLinks", () => {
  it("lists every locale in switcher order, then x-default → English", () => {
    const links = hreflangLinks(samePathInEveryLocale("/cart"), { origin: ORIGIN });
    expect(links.map((link) => link.hreflang)).toEqual([...LOCALE_CODES, "x-default"]);
    expect(links.at(-1)?.href).toBe(`${ORIGIN}/en/cart`);
  });

  it("leaves out locales without the page and keeps the query", () => {
    const links = hreflangLinks({ en: "/search", fr: "/search" }, { origin: ORIGIN, query: "q=robe" });
    expect(links).toEqual([
      { hreflang: "en", href: `${ORIGIN}/en/search?q=robe` },
      { hreflang: "fr", href: `${ORIGIN}/fr/search?q=robe` },
      { hreflang: "x-default", href: `${ORIGIN}/en/search?q=robe` },
    ]);
  });

  it("uses the first locale as x-default when there is no English page", () => {
    expect(hreflangLinks({ de: "/p/x" }, { origin: ORIGIN }).at(-1)).toEqual({ hreflang: "x-default", href: `${ORIGIN}/de/p/x` });
  });
});

describe("buildPageMetadata", () => {
  const base: PageMetadataInput = {
    locale: "bn",
    path: "/c/poshak",
    paths: { en: "/c/clothing", ru: "/c/odezhda", bn: "/c/old-bn-slug" },
    title: "পোশাক",
    description: "বিবরণ",
    robots: "index",
    storeName: "Store",
    defaultImageAlt: "Store: tagline",
    origin: ORIGIN,
  };

  it("sets the canonical to the page itself and the alternates from `paths` (the locale always maps to `path`)", () => {
    const metadata = buildPageMetadata(base);
    expect(metadata.alternates?.canonical).toBe(`${ORIGIN}/bn/c/poshak`);
    expect(metadata.alternates?.languages).toEqual({
      en: `${ORIGIN}/en/c/clothing`,
      ru: `${ORIGIN}/ru/c/odezhda`,
      bn: `${ORIGIN}/bn/c/poshak`,
      "x-default": `${ORIGIN}/en/c/clothing`,
    });
  });

  it("emits 8 alternates + x-default when the page exists everywhere", () => {
    const metadata = buildPageMetadata({ ...base, paths: undefined, path: "/brand/nordvik" });
    expect(Object.keys(metadata.alternates?.languages ?? {})).toHaveLength(9);
  });

  it("maps the robots policies", () => {
    expect(buildPageMetadata(base).robots).toEqual(ROBOTS.index);
    expect(buildPageMetadata({ ...base, robots: "noindex" }).robots).toEqual({ index: false, follow: true });
    expect(buildPageMetadata({ ...base, robots: "private" }).robots).toEqual({ index: false, follow: false });
  });

  it("fills Open Graph and Twitter with the same texts and the locale's default image", () => {
    const metadata = buildPageMetadata(base);
    expect(metadata.openGraph).toMatchObject({
      type: "website",
      url: `${ORIGIN}/bn/c/poshak`,
      siteName: "Store",
      locale: "bn_BD",
      alternateLocale: ["en_US", "ru_RU"],
      title: "পোশাক",
      description: "বিবরণ",
      images: [{ url: `${ORIGIN}${defaultOgImagePath("bn", contentVersion("Store: tagline"))}`, alt: "Store: tagline", width: 1200, height: 630 }],
    });
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image", title: "পোশাক", description: "বিবরণ", images: [{ url: `${ORIGIN}/bn/opengraph-image?v=${contentVersion("Store: tagline")}`, alt: "Store: tagline" }] });
  });

  it("uses given images (made absolute) instead of the default", () => {
    const metadata = buildPageMetadata({ ...base, images: [{ url: "/uploads/p/1.webp", alt: "Kleid" }, { url: "https://picsum.photos/x", alt: "B" }] });
    expect(metadata.openGraph?.images).toEqual([
      { url: `${ORIGIN}/uploads/p/1.webp`, alt: "Kleid" },
      { url: "https://picsum.photos/x", alt: "B" },
    ]);
  });

  it("keeps a search query in the canonical URL", () => {
    const metadata = buildPageMetadata({ ...base, path: "/search", paths: undefined, query: "q=%D0%BF", robots: "noindex" });
    expect(metadata.alternates?.canonical).toBe(`${ORIGIN}/bn/search?q=%D0%BF`);
    expect(metadata.alternates?.languages).toMatchObject({ de: `${ORIGIN}/de/search?q=%D0%BF` });
  });

  it("passes an absolute title through without the template and uses it for Open Graph", () => {
    const metadata = buildPageMetadata({ ...base, path: "", paths: undefined, title: undefined, absoluteTitle: "Store: marketplace" });
    expect(metadata.title).toEqual({ absolute: "Store: marketplace" });
    expect(metadata.openGraph?.title).toBe("Store: marketplace");
    expect(metadata.alternates?.canonical).toBe(`${ORIGIN}/bn`);
  });
});

describe("truncateDescription", () => {
  it("collapses whitespace and leaves short texts alone", () => {
    expect(truncateDescription("  a \n\n b  ")).toBe("a b");
    expect(truncateDescription("   ")).toBeUndefined();
    expect(truncateDescription(null)).toBeUndefined();
  });

  it("cuts at a word boundary with an ellipsis", () => {
    const text = "word ".repeat(100);
    const cut = truncateDescription(text, 50) ?? "";
    expect(cut.length).toBeLessThanOrEqual(50);
    expect(cut.endsWith("word…")).toBe(true);
  });
});

describe("generated image paths", () => {
  it("are per locale", () => {
    expect(defaultOgImagePath("pt-BR")).toBe("/pt-BR/opengraph-image");
    expect(logoPath("bn")).toBe("/bn/logo.png");
  });

  it("are versioned by what they show, so a new store name or tagline changes the URL", () => {
    expect(defaultOgImagePath("de", contentVersion("Shop: Slogan"))).toMatch(/^\/de\/opengraph-image\?v=[0-9a-z]+$/);
    expect(contentVersion("Shop: Slogan")).toBe(contentVersion("Shop: Slogan"));
    expect(contentVersion("Shop: Slogan")).not.toBe(contentVersion("Shop: Slogan!"));
    expect(logoPath("bn", "Store")).toBe(`/bn/logo.png?v=${contentVersion("Store")}`);
  });
});
