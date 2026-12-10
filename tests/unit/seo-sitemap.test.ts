import { describe, expect, it } from "vitest";
import { LOCALE_CODES, type LocaleCode } from "@/config/site";
import {
  parseSitemapFileName,
  renderSitemapIndex,
  renderUrlset,
  resolveLocaleSlugs,
  sitemapFileName,
  sitemapFiles,
  sitemapPage,
  sitemapUrlsFor,
  type SitemapSnapshot,
} from "@/lib/seo/sitemap";

const ORIGIN = "https://shop.example.com";
const EVERY = [...LOCALE_CODES];
const allSlugs = (prefix: string): Partial<Record<LocaleCode, string>> => Object.fromEntries(LOCALE_CODES.map((code) => [code, `${prefix}-${code.toLowerCase()}`]));

const SNAPSHOT: SitemapSnapshot = {
  homeLastModified: "2026-11-01T10:00:00.000Z",
  categories: [
    { id: 1, slugs: allSlugs("clothing"), lastModified: "2026-10-30T00:00:00.000Z" },
    { id: 2, slugs: { en: "only-english" }, lastModified: null },
  ],
  brands: [{ slug: "nordvik", locales: EVERY, lastModified: "2026-10-29T00:00:00.000Z" }],
  sellers: [{ id: 7, locales: ["en", "de"], lastModified: "2026-10-28T00:00:00.000Z" }],
  products: [{ id: 10, slugs: { ...allSlugs("dress"), fr: undefined }, lastModified: "2026-11-01T10:00:00.000Z" }],
};

/**
 * Minimal XML well-formedness check: one root, balanced and properly nested tags, quoted
 * attributes, no raw "<" or bare "&" in text or attribute values.
 */
function assertWellFormedXml(xml: string): void {
  const body = xml.replace(/^<\?xml [^?]*\?>\s*/, "");
  const stack: string[] = [];
  let roots = 0;
  const token = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|([^<]+)/gy;
  let index = 0;
  for (let match = token.exec(body); match; match = token.exec(body)) {
    index = token.lastIndex;
    const [, closing, name, attributes, selfClosing, textNode] = match;
    const raw = textNode ?? attributes ?? "";
    if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(raw)) throw new Error(`bare & in ${JSON.stringify(raw.slice(0, 60))}`);
    if (textNode !== undefined) {
      if (stack.length === 0 && textNode.trim()) throw new Error("text outside the root element");
      continue;
    }
    if (closing) {
      if (stack.pop() !== name) throw new Error(`mismatched </${name}>`);
    } else if (!selfClosing) {
      if (stack.length === 0) roots += 1;
      stack.push(name);
    } else if (stack.length === 0) {
      roots += 1;
    }
  }
  if (index !== body.length) throw new Error(`unparsable XML at ${index}: ${JSON.stringify(body.slice(index, index + 60))}`);
  if (stack.length > 0) throw new Error(`unclosed <${stack.at(-1)}>`);
  if (roots !== 1) throw new Error(`expected one root element, found ${roots}`);
}

describe("sitemapUrlsFor", () => {
  it("lists home, categories, brands, sellers and products in that order, with the locale's own URLs", () => {
    const urls = sitemapUrlsFor(SNAPSHOT, "de", ORIGIN);
    expect(urls.map((url) => url.loc)).toEqual([
      `${ORIGIN}/de`,
      `${ORIGIN}/de/c/clothing-de`,
      `${ORIGIN}/de/brand/nordvik`,
      `${ORIGIN}/de/seller/7`,
      `${ORIGIN}/de/p/dress-de`,
    ]);
    expect(urls[0].lastmod).toBe("2026-11-01T10:00:00.000Z");
  });

  it("leaves out entities a locale has no URL for", () => {
    const fr = sitemapUrlsFor(SNAPSHOT, "fr", ORIGIN).map((url) => url.loc);
    expect(fr).not.toContain(`${ORIGIN}/fr/seller/7`);
    expect(fr.some((loc) => loc.includes("/p/"))).toBe(false);
    expect(sitemapUrlsFor(SNAPSHOT, "en", ORIGIN).map((url) => url.loc)).toContain(`${ORIGIN}/en/c/only-english`);
  });

  it("gives every URL its alternates (each locale's own URL) plus x-default", () => {
    const [home, category, , seller, product] = sitemapUrlsFor(SNAPSHOT, "de", ORIGIN);
    expect(home.alternates.map((link) => link.hreflang)).toEqual([...LOCALE_CODES, "x-default"]);
    expect(category.alternates.find((link) => link.hreflang === "ru")?.href).toBe(`${ORIGIN}/ru/c/clothing-ru`);
    expect(seller.alternates.map((link) => link.hreflang)).toEqual(["en", "de", "x-default"]);
    expect(product.alternates.map((link) => link.hreflang)).not.toContain("fr");
    expect(product.alternates.at(-1)).toEqual({ hreflang: "x-default", href: `${ORIGIN}/en/p/dress-en` });
    expect(category.lastmod).toBe("2026-10-30T00:00:00.000Z");
  });

  it("omits lastmod when unknown", () => {
    const url = sitemapUrlsFor(SNAPSHOT, "en", ORIGIN).find((entry) => entry.loc.endsWith("/only-english"));
    expect(url).toBeDefined();
    expect(url).not.toHaveProperty("lastmod");
  });
});

describe("file names", () => {
  it("round-trips page numbers", () => {
    expect(sitemapFileName("pt-BR", 1)).toBe("pt-BR.xml");
    expect(sitemapFileName("zh-CN", 3)).toBe("zh-CN-3.xml");
    for (const locale of LOCALE_CODES) for (const page of [1, 2, 17]) expect(parseSitemapFileName(sitemapFileName(locale, page))).toEqual({ locale, page });
  });

  it("rejects anything else", () => {
    for (const file of ["xx.xml", "en", "en.txt", "en-1.xml", "en-01.xml", "en-0.xml", "en--2.xml", "EN.xml", "../en.xml", "en-2.xml.gz"]) expect(parseSitemapFileName(file)).toBeNull();
  });
});

describe("pagination at 5,000 URLs", () => {
  const big: SitemapSnapshot = {
    homeLastModified: null,
    categories: [],
    brands: [],
    sellers: [],
    products: Array.from({ length: 12_000 }, (_, index) => ({
      id: index + 1,
      slugs: { en: `p-${index + 1}` },
      lastModified: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
    })),
  };

  it("splits a locale into en.xml, en-2.xml, en-3.xml", () => {
    const files = sitemapFiles(big, ORIGIN).filter((file) => file.locale === "en");
    expect(files.map((file) => file.loc)).toEqual([`${ORIGIN}/sitemaps/en.xml`, `${ORIGIN}/sitemaps/en-2.xml`, `${ORIGIN}/sitemaps/en-3.xml`]);
    // lastmod of a file = its newest URL.
    expect(files[0].lastmod).toBe(big.products[4998].lastModified);
    expect(files[2].lastmod).toBe(big.products[11_999].lastModified);
  });

  it("pages hold at most 5,000 URLs and a page past the end does not exist", () => {
    const urls = sitemapUrlsFor(big, "en", ORIGIN);
    expect(urls).toHaveLength(12_001);
    expect(sitemapPage(urls, 1)).toHaveLength(5000);
    expect(sitemapPage(urls, 3)).toHaveLength(2001);
    expect(sitemapPage(urls, 4)).toBeNull();
    expect(sitemapPage(urls, 0)).toBeNull();
  });

  it("every locale has at least one file (the home page)", () => {
    const empty: SitemapSnapshot = { homeLastModified: null, categories: [], brands: [], sellers: [], products: [] };
    expect(sitemapFiles(empty, ORIGIN).map((file) => file.file)).toEqual(LOCALE_CODES.map((code) => `${code}.xml`));
  });
});

describe("XML output", () => {
  it("renders a well-formed urlset with the xhtml namespace and escaped values", () => {
    const xml = renderUrlset([
      { loc: `${ORIGIN}/en/search?q=a&b=<c>`, lastmod: "2026-11-01T00:00:00.000Z", alternates: [{ hreflang: "x-default", href: `${ORIGIN}/en?a=1&b="2"` }] },
      ...sitemapUrlsFor(SNAPSHOT, "bn", ORIGIN),
    ]);
    assertWellFormedXml(xml);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"');
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(xml).toContain("<loc>https://shop.example.com/en/search?q=a&amp;b=&lt;c&gt;</loc>");
    expect(xml).toContain('href="https://shop.example.com/en?a=1&amp;b=&quot;2&quot;"');
    expect(xml).toContain('<xhtml:link rel="alternate" hreflang="zh-CN" href="https://shop.example.com/zh-CN/c/clothing-zh-cn"/>');
  });

  it("renders a well-formed index", () => {
    const xml = renderSitemapIndex(sitemapFiles(SNAPSHOT, ORIGIN));
    assertWellFormedXml(xml);
    expect(xml.match(/<sitemap>/g)).toHaveLength(LOCALE_CODES.length);
    expect(xml).toContain(`<sitemap><loc>${ORIGIN}/sitemaps/bn.xml</loc><lastmod>2026-11-01T10:00:00.000Z</lastmod></sitemap>`);
  });

  it("the checker catches broken XML", () => {
    expect(() => assertWellFormedXml("<a><b></a></b>")).toThrow();
    expect(() => assertWellFormedXml("<a>x & y</a>")).toThrow();
    expect(() => assertWellFormedXml("<a/><b/>")).toThrow();
  });
});

describe("resolveLocaleSlugs (storefront slug rules)", () => {
  it("uses the locale's own slug, else the English one unless another entity owns it there", () => {
    const taken = new Set(["ru\nshared"]);
    const slugs = resolveLocaleSlugs({ en: "shared", de: "eigen" }, (locale, slug) => taken.has(`${locale}\n${slug}`));
    expect(slugs.de).toBe("eigen");
    expect(slugs.fr).toBe("shared");
    expect(slugs.ru).toBeUndefined();
    expect(Object.keys(slugs)).toHaveLength(LOCALE_CODES.length - 1);
  });

  it("gives only the own rows when there is no English slug", () => {
    expect(resolveLocaleSlugs({ de: "nur-de" }, () => false)).toEqual({ de: "nur-de" });
  });
});
