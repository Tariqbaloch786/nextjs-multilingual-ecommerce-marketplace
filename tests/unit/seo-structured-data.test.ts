import { describe, expect, it } from "vitest";
import { jsonLdScript } from "@/lib/json-ld";
import {
  breadcrumbJsonLd,
  catalogBreadcrumbs,
  itemListJsonLd,
  organizationJsonLd,
  productJsonLd,
  siteJsonLd,
  webSiteJsonLd,
  type ProductJsonLdInput,
} from "@/lib/seo/structured-data";
import { jsonLdTypes, validateJsonLd } from "./seo-jsonld-validator";

const ORIGIN = "https://shop.example.com";

const PRODUCT: ProductJsonLdInput = {
  url: `${ORIGIN}/de/p/rotes-kleid`,
  name: "Rotes Kleid",
  description: "Ein Kleid.",
  images: ["https://picsum.photos/seed/a/800/1000", "/uploads/products/1/x.webp"],
  sku: "DRESS-1",
  brandName: "Nordvik",
  categoryName: "Kleider",
  price: 45.9,
  currency: "EUR",
  inStock: true,
  sellerName: "Bazaar Direct",
  rating: 4.4,
  reviewsCount: 12,
  origin: ORIGIN,
};

/** What the page emits: the document as it comes back out of the inline <script>. */
const emitted = (document: unknown) => JSON.parse(jsonLdScript(document)) as unknown;

describe("site JSON-LD (Organization + WebSite)", () => {
  const document = siteJsonLd({ locale: "bn", storeName: "ইকমার্স", logoUrl: "/bn/logo.png", logoSize: 512, origin: ORIGIN });

  it("passes the schema check", () => {
    expect(validateJsonLd(emitted(document))).toEqual([]);
    expect(jsonLdTypes(document)).toEqual(["Organization", "WebSite"]);
  });

  it("uses absolute URLs, the locale's home and a search template on the site", () => {
    const organization = organizationJsonLd({ locale: "bn", storeName: "Store", logoUrl: "/bn/logo.png", logoSize: 512, origin: ORIGIN });
    expect(organization).toMatchObject({ "@id": `${ORIGIN}/#organization`, url: `${ORIGIN}/bn`, logo: { "@type": "ImageObject", url: `${ORIGIN}/bn/logo.png`, width: 512 } });
    const website = webSiteJsonLd({ locale: "pt-BR", storeName: "Loja", origin: ORIGIN });
    expect(website).toMatchObject({
      url: `${ORIGIN}/pt-BR`,
      inLanguage: "pt-BR",
      publisher: { "@id": `${ORIGIN}/#organization` },
      potentialAction: {
        "@type": "SearchAction",
        target: { "@type": "EntryPoint", urlTemplate: `${ORIGIN}/pt-BR/search?q={search_term_string}` },
        "query-input": "required name=search_term_string",
      },
    });
  });

  it("is the same organization in every locale", () => {
    const ids = (["en", "zh-CN"] as const).map((locale) => organizationJsonLd({ locale, storeName: "S", logoUrl: `/${locale}/logo.png`, origin: ORIGIN })["@id"]);
    expect(new Set(ids).size).toBe(1);
  });
});

describe("BreadcrumbList", () => {
  const entries = catalogBreadcrumbs({
    locale: "ru",
    homeName: "Главная",
    categories: [
      { name: "Одежда", slug: "odezhda" },
      { name: "Женщинам", slug: "odezhda-zhenshchinam" },
    ],
    current: { name: "Платье", url: `${ORIGIN}/ru/p/plate` },
    origin: ORIGIN,
  });

  it("starts at the locale's home and links every level", () => {
    expect(entries.map((entry) => entry.url)).toEqual([`${ORIGIN}/ru`, `${ORIGIN}/ru/c/odezhda`, `${ORIGIN}/ru/c/odezhda-zhenshchinam`, `${ORIGIN}/ru/p/plate`]);
  });

  it("numbers positions from 1 and passes the schema check", () => {
    const document = breadcrumbJsonLd(entries);
    expect(validateJsonLd(emitted(document))).toEqual([]);
    expect((document.itemListElement as { position: number }[]).map((item) => item.position)).toEqual([1, 2, 3, 4]);
  });

  it("a root category page still has two levels (Home → category)", () => {
    const document = breadcrumbJsonLd(catalogBreadcrumbs({ locale: "en", homeName: "Home", categories: [{ name: "Clothing", slug: "clothing" }], origin: ORIGIN }));
    expect(validateJsonLd(document)).toEqual([]);
  });
});

describe("ItemList", () => {
  it("lists the product URLs in order and passes the schema check", () => {
    const urls = [`${ORIGIN}/en/p/a`, `${ORIGIN}/en/p/b`, `${ORIGIN}/en/p/c`];
    const document = itemListJsonLd({ name: "Dresses", urls });
    expect(validateJsonLd(emitted(document))).toEqual([]);
    expect(document).toMatchObject({ "@type": "ItemList", numberOfItems: 3, itemListElement: [{ position: 1, url: urls[0] }, { position: 2 }, { position: 3, url: urls[2] }] });
  });
});

describe("Product", () => {
  it("passes the schema check (offer, rating, brand, seller)", () => {
    const document = productJsonLd(PRODUCT);
    expect(validateJsonLd(emitted(document))).toEqual([]);
    expect(document).toMatchObject({
      offers: { "@type": "Offer", price: 45.9, priceCurrency: "EUR", availability: "https://schema.org/InStock", url: PRODUCT.url },
      aggregateRating: { ratingValue: 4.4, reviewCount: 12, bestRating: 5, worstRating: 1 },
      brand: { "@type": "Brand", name: "Nordvik" },
    });
  });

  it("makes image URLs absolute", () => {
    expect(productJsonLd(PRODUCT).image).toEqual(["https://picsum.photos/seed/a/800/1000", `${ORIGIN}/uploads/products/1/x.webp`]);
  });

  it("leaves out what the product does not have (no nulls, no empty rating)", () => {
    const document = productJsonLd({ ...PRODUCT, brandName: undefined, description: undefined, sellerName: undefined, categoryName: undefined, rating: 0, reviewsCount: 0, inStock: false });
    expect(document).not.toHaveProperty("brand");
    expect(document).not.toHaveProperty("aggregateRating");
    expect(document).not.toHaveProperty("description");
    expect(document.offers).not.toHaveProperty("seller");
    expect((document.offers as { availability: string }).availability).toBe("https://schema.org/OutOfStock");
    expect(validateJsonLd(emitted(document))).toEqual([]);
  });
});

describe("jsonLdScript", () => {
  it("cannot be closed by text in the data, and parses back to the same value", () => {
    const document = productJsonLd({ ...PRODUCT, name: "</script><script>alert(1)</script> & \u2028" });
    const html = jsonLdScript(document);
    expect(html).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(html)).toEqual(document);
  });
});

describe("the schema check itself", () => {
  const valid = () => emitted(productJsonLd(PRODUCT)) as Record<string, unknown> & { offers: Record<string, unknown>; aggregateRating: Record<string, unknown> };
  const messages = (document: unknown) => validateJsonLd(document).map((issue) => `${issue.path}: ${issue.message}`);

  it("rejects a missing context, unknown types and misspelled properties", () => {
    expect(messages({ ...valid(), "@context": "http://example.com" })).toEqual([expect.stringContaining("$.@context")]);
    expect(messages({ ...valid(), "@type": "Prodcut" })).toEqual([expect.stringContaining("unknown @type")]);
    const document = valid();
    document.offers = { ...document.offers, priceCurency: "EUR" };
    expect(messages(document).join("\n")).toMatch(/priceCurency: property not expected/);
  });

  it("enforces Google's Product and Offer rules", () => {
    const bare: Record<string, unknown> = valid();
    delete bare.offers;
    delete bare.aggregateRating;
    expect(messages(bare).join("\n")).toMatch(/offers, review or aggregateRating/);
    const document = valid();
    document.offers = { ...document.offers, priceCurrency: "euro", price: "45,90", availability: "InStock" };
    expect(messages(document)).toHaveLength(3);
    const noImage = valid();
    delete noImage.image;
    expect(messages(noImage).join("\n")).toMatch(/\$\.image: required/);
  });

  it("checks ratings, URLs and nulls", () => {
    const document = valid();
    document.aggregateRating = { ...document.aggregateRating, ratingValue: 7, reviewCount: 0 };
    expect(messages(document)).toHaveLength(2);
    expect(messages({ ...valid(), url: "/de/p/rotes-kleid" }).join("\n")).toMatch(/absolute/);
    expect(messages({ ...valid(), description: null }).join("\n")).toMatch(/null value/);
  });

  it("checks breadcrumb and item-list positions and links", () => {
    const crumbs = emitted(breadcrumbJsonLd([{ name: "Home", url: `${ORIGIN}/en` }, { name: "A", url: `${ORIGIN}/en/c/a` }])) as { itemListElement: Record<string, unknown>[] };
    crumbs.itemListElement[1].position = 3;
    delete crumbs.itemListElement[0].item;
    expect(messages(crumbs)).toHaveLength(2);
    expect(messages(breadcrumbJsonLd([{ name: "Home", url: `${ORIGIN}/en` }])).join("\n")).toMatch(/at least two/);
    expect(messages(itemListJsonLd({ urls: [`${ORIGIN}/en/p/a`, "https://other.example.com/p/b"] })).join("\n")).toMatch(/same origin/);
  });

  it("checks the search action template", () => {
    const document = siteJsonLd({ locale: "en", storeName: "S", logoUrl: "/en/logo.png", logoSize: 512, origin: ORIGIN }) as { "@graph": Record<string, unknown>[] };
    const website = document["@graph"][1] as { potentialAction: Record<string, unknown> };
    website.potentialAction = { ...website.potentialAction, "query-input": "required name=query" };
    expect(messages(document).join("\n")).toMatch(/placeholder/);
    const small = siteJsonLd({ locale: "en", storeName: "S", logoUrl: "/en/logo.png", logoSize: 64, origin: ORIGIN });
    expect(messages(small).join("\n")).toMatch(/integer ≥ 112/);
  });
});
