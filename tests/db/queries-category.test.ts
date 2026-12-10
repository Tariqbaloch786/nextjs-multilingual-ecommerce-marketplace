import { beforeAll, describe, expect, it, vi } from "vitest";

// One measured run = one server request: React cache() memoises like it does in a server render.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: (await import("./query-count")).requestScopedCache,
}));

import { getBanners, getCatalogFacets, getCategoryBySlug, getCategorySlugs, getCategoryTree, listProducts } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";
import { countQueries, summarize, warmUp } from "./query-count";

/**
 * Query budget of the category page data path (src/app/[locale]/(shop)/c/[slug]:
 * lookup, facets, first page, sidebar banners, hreflang slugs, header tree) with a cold
 * catalog cache. Measured: 20 (before: 36, with one query per breadcrumb level and
 * ancestor and 9 separate facet counts). With a warm cache only the banners hit the DB.
 */
const CATEGORY_BUDGET = 20;

async function categoryData(locale: "en" | "bn", slug: string) {
  const category = await getCategoryBySlug(locale, slug);
  if (!category) throw new Error(`category ${slug} not found`);
  const [facets, list] = await Promise.all([
    getCatalogFacets(locale, { categoryId: category.id }),
    listProducts(locale, { categoryId: category.id, sort: "popular", pageSize: 24 }),
    getBanners(locale, "sidebar"),
    getCategorySlugs(category.id),
    getCategoryTree(locale),
  ]);
  return { category, facets, list };
}

/** The en / bn slug of a root category and of one of its leaves (3 levels deep). */
async function sampleSlugs() {
  const leaf = await prisma.category.findFirst({
    where: { isActive: true, parent: { parent: { parentId: null } }, children: { none: {} } },
    select: { translations: { select: { locale: true, slug: true } }, parent: { select: { parent: { select: { translations: { select: { locale: true, slug: true } } } } } } },
    orderBy: { id: "asc" },
  });
  if (!leaf?.parent?.parent) throw new Error("no 3-level category in the seed");
  const slug = (rows: { locale: string; slug: string }[], locale: string) => rows.find((row) => row.locale === locale)?.slug ?? rows.find((row) => row.locale === "en")?.slug ?? "";
  return {
    root: { en: slug(leaf.parent.parent.translations, "en"), bn: slug(leaf.parent.parent.translations, "bn") },
    leaf: { en: slug(leaf.translations, "en"), bn: slug(leaf.translations, "bn") },
  };
}

describe("category page queries", () => {
  let slugs: Awaited<ReturnType<typeof sampleSlugs>>;
  beforeAll(async () => {
    await warmUp();
    slugs = await sampleSlugs();
  });

  it.each(["en", "bn"] as const)("stays within the budget (%s)", async (locale) => {
    const { result, count, queries } = await countQueries(() => categoryData(locale, slugs.root[locale]));
    expect(result.list.items.length).toBeGreaterThan(0);
    expect(result.facets.total).toBe(result.list.total);
    expect(result.category.breadcrumbs).toHaveLength(1);
    expect(count, summarize(queries)).toBeLessThanOrEqual(CATEGORY_BUDGET);
  });

  it("costs the same for a root (whole subtree) and a leaf: no query per level or per child", async () => {
    const root = await countQueries(() => categoryData("en", slugs.root.en));
    const leaf = await countQueries(() => categoryData("en", slugs.leaf.en));
    expect(leaf.result.category.breadcrumbs).toHaveLength(3);
    expect(root.result.list.total).toBeGreaterThan(leaf.result.list.total);
    expect(leaf.count, summarize(leaf.queries)).toBe(root.count);
  });

  it("computes the scalar facets in one statement", async () => {
    const category = await getCategoryBySlug("en", slugs.root.en);
    const { result, count, queries } = await countQueries(() => getCatalogFacets("en", { categoryId: category!.id }));
    expect(result.total).toBeGreaterThan(0);
    expect(result.inStock).toBeLessThanOrEqual(result.total);
    expect(result.delivery.tomorrow).toBeLessThanOrEqual(result.delivery.upTo3);
    // category index 2, attribute index 4, brand index 2, scalar facets 1, brand groups 1, value groups 1
    expect(count, summarize(queries)).toBeLessThanOrEqual(11);
  });

  it("matches the facet counts of plain Prisma counts", async () => {
    const category = await getCategoryBySlug("en", slugs.root.en);
    const facets = await getCatalogFacets("en", { categoryId: category!.id });
    const list = await listProducts("en", { categoryId: category!.id, filters: { inStock: true, onSale: true, maxDeliveryDays: 3 }, pageSize: 1 });
    const expected = await prisma.product.count({
      where: {
        isActive: true,
        id: { in: (await listProducts("en", { categoryId: category!.id, pageSize: 96 })).items.map((item) => item.id).concat(-1) },
        discountPercent: { gt: 0 },
        deliveryDays: { lte: 3 },
        variants: { some: { stock: { gt: 0 } } },
      },
    });
    expect(list.total).toBe(expected);
    expect(facets.discount).toBeGreaterThanOrEqual(list.total);
    expect(facets.inStock).toBeGreaterThanOrEqual(list.total);
  });
});
