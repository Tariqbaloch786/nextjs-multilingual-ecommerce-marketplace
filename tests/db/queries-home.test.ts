import { beforeAll, describe, expect, it, vi } from "vitest";

// One measured run = one server request: React cache() memoises like it does in a server render.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: (await import("./query-count")).requestScopedCache,
}));

import { getBanners, getCategoryTree, listProducts } from "@/lib/i18n-db";
import { countQueries, summarize, warmUp } from "./query-count";

/**
 * Query budget of the home page data path (src/app/[locale]/(shop)/page.tsx plus the
 * header's category tree) with a cold catalog cache. Measured: 28 (before the lookup
 * indexes and `select`s: 34). Every listing costs count + product + translations +
 * images + variants; brand names and the tree come from the per-locale indexes.
 */
const HOME_BUDGET = 28;

async function homeData(locale: "en" | "bn") {
  return Promise.all([
    getBanners(locale, "hero"),
    getBanners(locale, "strip"),
    getCategoryTree(locale),
    listProducts(locale, { sort: "popular", pageSize: 12 }),
    listProducts(locale, { sort: "newest", pageSize: 12 }),
    listProducts(locale, { sort: "discount", filters: { onSale: true }, pageSize: 12 }),
    listProducts(locale, { sort: "rating", pageSize: 20 }),
  ]);
}

describe("home page queries", () => {
  beforeAll(warmUp);

  it.each(["en", "bn"] as const)("stays within the budget (%s)", async (locale) => {
    const { result, count, queries } = await countQueries(() => homeData(locale));
    const [, , tree, bestsellers] = result;
    expect(tree.length).toBeGreaterThan(0);
    expect(bestsellers.items).toHaveLength(12);
    expect(count, summarize(queries)).toBeLessThanOrEqual(HOME_BUDGET);
  });

  it("loads a product list with a constant number of queries (no N+1 over cards)", async () => {
    const small = await countQueries(() => listProducts("en", { sort: "popular", pageSize: 2 }));
    const large = await countQueries(() => listProducts("en", { sort: "popular", pageSize: 48 }));
    expect(large.result.items.length).toBeGreaterThan(small.result.items.length);
    expect(large.count, summarize(large.queries)).toBe(small.count);
  });

  it("selects card columns only (no product descriptions in list queries)", async () => {
    const { queries } = await countQueries(() => listProducts("en", { sort: "newest", pageSize: 12 }));
    const translationQueries = queries.filter((query) => /FROM\s+`[^`]+`\.`ProductTranslation`/i.test(query));
    expect(translationQueries.length).toBeGreaterThan(0);
    for (const query of translationQueries) expect(query).not.toMatch(/`description`/);
  });

  it("builds the category tree from one index load", async () => {
    const { result, count, queries } = await countQueries(() => getCategoryTree("en"));
    expect(result.some((root) => root.children.some((child) => child.children.length > 0))).toBe(true);
    expect(count, summarize(queries)).toBe(2);
  });
});
