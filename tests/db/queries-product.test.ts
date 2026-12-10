import { beforeAll, describe, expect, it, vi } from "vitest";

// One measured run = one server request: React cache() memoises like it does in a server render.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: (await import("./query-count")).requestScopedCache,
}));

import { getProductBySlug, getProductSlugs, getQuestions, getReviewSummary, getReviews, getSimilarProducts } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";
import { countQueries, summarize, warmUp } from "./query-count";

/**
 * Query budget of the product page data path (src/app/[locale]/(shop)/p/[slug]: the
 * lookup the segment layout and generateMetadata share, reviews summary + first page,
 * questions, similar products, hreflang slugs) with a cold catalog cache. Measured: 34
 * (before: 51, when every attribute, value and variant label was its own relation query
 * and the breadcrumb walked one category per query). The page itself is ISR.
 */
const PRODUCT_BUDGET = 34;

async function productData(locale: "en" | "ru", slug: string) {
  const product = await getProductBySlug(locale, slug);
  if (!product) throw new Error(`product ${slug} not found`);
  const [summary, reviews, questions, similar, slugs] = await Promise.all([
    getReviewSummary(product.id),
    getReviews(product.id, { pageSize: 5 }),
    getQuestions(product.id),
    getSimilarProducts(locale, product.id, product.categoryId),
    getProductSlugs(product.id),
    // generateMetadata and the layout ask again: memoised within the request.
    getProductBySlug(locale, slug),
  ]);
  return { product, summary, reviews, questions, similar, slugs };
}

/** English slugs of the active products with the most and the fewest variants + spec rows. */
async function sampleProducts() {
  const rows = await prisma.product.findMany({
    where: { isActive: true },
    select: { translations: { where: { locale: "en" }, select: { slug: true } }, _count: { select: { variants: true, attributes: true, images: true } } },
  });
  const weight = (row: (typeof rows)[number]) => row._count.variants * 100 + row._count.attributes * 10 + row._count.images;
  rows.sort((a, b) => weight(a) - weight(b));
  return { small: rows[0].translations[0].slug, large: rows[rows.length - 1].translations[0].slug };
}

describe("product page queries", () => {
  let samples: Awaited<ReturnType<typeof sampleProducts>>;
  beforeAll(async () => {
    await warmUp();
    samples = await sampleProducts();
  });

  it.each(["en", "ru"] as const)("stays within the budget (%s)", async (locale) => {
    const english = await getProductBySlug("en", samples.large);
    const slug = (await getProductSlugs(english!.id))[locale] ?? samples.large;
    const { result, count, queries } = await countQueries(() => productData(locale, slug));
    expect(result.product.variants.length).toBeGreaterThan(1);
    expect(result.product.attributes.length).toBeGreaterThan(0);
    expect(result.product.breadcrumbs.length).toBeGreaterThanOrEqual(2);
    expect(count, summarize(queries)).toBeLessThanOrEqual(PRODUCT_BUDGET);
  });

  it("costs the same for a product with many variants, specs and images as for a small one (no N+1)", async () => {
    const small = await countQueries(() => getProductBySlug("en", samples.small));
    const large = await countQueries(() => getProductBySlug("en", samples.large));
    expect(large.result!.variants.length).toBeGreaterThan(small.result!.variants.length);
    expect(large.count, summarize(large.queries)).toBe(small.count);
  });

  it("labels variants and specs from the attribute index", async () => {
    const { result } = await countQueries(() => getProductBySlug("en", samples.large));
    for (const variant of result!.variants) {
      if (variant.color) expect(variant.color.label).not.toBe("");
    }
    for (const group of result!.attributes) {
      expect(group.name).not.toBe("");
      expect(group.values.length).toBeGreaterThan(0);
    }
  });
});
