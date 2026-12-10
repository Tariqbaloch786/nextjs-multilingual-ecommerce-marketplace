import { Prisma, type Promo } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { BASE_DISPLAY_CURRENCY, displayCurrency } from "@/lib/money";
import { normalizePromoCode, quotePromoWith, type PromoDb, type PromoLine } from "@/lib/promo";

/**
 * quotePromoWith against an in-memory stand-in for the three tables it reads
 * (promo by code, the category tree, product categories). Category tree:
 *   1 Electronics → 2 Phones → 3 Cases;  10 Clothing → 11 Women
 */
const CATEGORIES = [
  { id: 1, parentId: null },
  { id: 2, parentId: 1 },
  { id: 3, parentId: 2 },
  { id: 10, parentId: null },
  { id: 11, parentId: 10 },
];
/** product id → category id */
const PRODUCTS = new Map([
  [100, 3], // a phone case (Electronics subtree)
  [101, 2], // a phone
  [200, 11], // a dress
]);

const NOW = new Date("2026-06-15T12:00:00Z");

function promoRow(overrides: Partial<Promo> & Pick<Promo, "code" | "type">): Promo {
  return {
    id: 1,
    value: new Prisma.Decimal(0),
    minTotal: null,
    startsAt: null,
    endsAt: null,
    usageLimit: null,
    usedCount: 0,
    categoryId: null,
    isActive: true,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

/** `promos` keyed by the code the database would match (it compares case- and accent-insensitively). */
function fakeDb(promos: Promo[], match: (stored: string, wanted: string) => boolean = (a, b) => a === b): PromoDb {
  const db = {
    promo: {
      findUnique: async ({ where }: { where: { code: string } }) => promos.find((promo) => match(promo.code, where.code)) ?? null,
    },
    category: { findMany: async () => CATEGORIES },
    product: {
      findMany: async ({ where }: { where: { id: { in: number[] } } }) =>
        where.id.in.filter((id) => PRODUCTS.has(id)).map((id) => ({ id, categoryId: PRODUCTS.get(id) as number })),
    },
  };
  return db as unknown as PromoDb;
}

const lines = (...entries: [productId: number, price: number, quantity: number][]): PromoLine[] =>
  entries.map(([productId, price, quantity]) => ({ productId, price, quantity }));

const WELCOME10 = promoRow({ id: 1, code: "WELCOME10", type: "PERCENT", value: new Prisma.Decimal(10), minTotal: new Prisma.Decimal(20) });
const FREESHIP = promoRow({ id: 2, code: "FREESHIP", type: "FREE_SHIPPING", minTotal: new Prisma.Decimal(15) });
const ELECTRO15 = promoRow({ id: 3, code: "ELECTRO15", type: "PERCENT", value: new Prisma.Decimal(15), minTotal: new Prisma.Decimal(100), categoryId: 1 });
const MINUS5 = promoRow({ id: 4, code: "MINUS5", type: "FIXED", value: new Prisma.Decimal(5) });
const DB = fakeDb([WELCOME10, FREESHIP, ELECTRO15, MINUS5]);

describe("normalizePromoCode", () => {
  it("trims, upper-cases and rejects empty or over-long codes", () => {
    expect(normalizePromoCode("  welcome10 ")).toBe("WELCOME10");
    expect(normalizePromoCode("   ")).toBeNull();
    expect(normalizePromoCode("X".repeat(41))).toBeNull();
    expect(normalizePromoCode("X".repeat(40))).toBe("X".repeat(40));
  });
});

describe("quotePromoWith", () => {
  it("PERCENT: discounts the eligible subtotal, rounded to the minor unit", async () => {
    const result = await quotePromoWith(DB, "welcome10", lines([200, 33.33, 1], [101, 0.01, 1]), NOW);
    expect(result).toEqual({
      ok: true,
      promoId: 1,
      quote: { code: "WELCOME10", type: "PERCENT", discount: 3.33, freeShipping: false, eligibleSubtotal: 33.34 },
    });
  });

  it("FIXED: discounts the value, at most the eligible subtotal", async () => {
    const big = await quotePromoWith(DB, "MINUS5", lines([200, 12, 2]), NOW);
    expect(big.ok && big.quote.discount).toBe(5);
    const small = await quotePromoWith(DB, "MINUS5", lines([200, 3.5, 1]), NOW);
    expect(small.ok && small.quote.discount).toBe(3.5);
  });

  it("FREE_SHIPPING: no goods discount, waives delivery", async () => {
    const result = await quotePromoWith(DB, "FreeShip", lines([200, 20, 1]), NOW);
    expect(result.ok && result.quote).toEqual({ code: "FREESHIP", type: "FREE_SHIPPING", discount: 0, freeShipping: true, eligibleSubtotal: 20 });
  });

  it("minTotal is compared with the eligible subtotal", async () => {
    expect(await quotePromoWith(DB, "WELCOME10", lines([200, 19.99, 1]), NOW)).toEqual({ ok: false, error: "min_total", minTotal: 20 });
    const exact = await quotePromoWith(DB, "WELCOME10", lines([200, 10, 2]), NOW);
    expect(exact.ok && exact.quote.discount).toBe(2);
  });

  it("category scope: only lines in the category subtree count", async () => {
    // 60 (case, grandchild) + 50 (phone, child) are eligible; the 500 dress is not.
    const result = await quotePromoWith(DB, "ELECTRO15", lines([100, 60, 1], [101, 50, 1], [200, 500, 1]), NOW);
    expect(result.ok && result.quote).toMatchObject({ eligibleSubtotal: 110, discount: 16.5 });
    // A big cart of other categories does not reach the scoped minimum.
    expect(await quotePromoWith(DB, "ELECTRO15", lines([100, 60, 1], [200, 500, 1]), NOW)).toEqual({ ok: false, error: "min_total", minTotal: 100 });
    expect(await quotePromoWith(DB, "ELECTRO15", lines([200, 500, 1]), NOW)).toEqual({ ok: false, error: "not_applicable" });
    // Unknown products are never in scope.
    expect(await quotePromoWith(DB, "ELECTRO15", lines([999, 500, 1]), NOW)).toEqual({ ok: false, error: "not_applicable" });
  });

  it("ignores lines with no quantity or a negative price", async () => {
    expect(await quotePromoWith(DB, "MINUS5", lines([200, 10, 0], [200, -5, 2]), NOW)).toEqual({ ok: false, error: "not_applicable" });
    expect(await quotePromoWith(DB, "MINUS5", [], NOW)).toEqual({ ok: false, error: "not_applicable" });
  });

  it("refuses unknown, inactive, used-up and out-of-window codes", async () => {
    const db = fakeDb([
      promoRow({ id: 5, code: "OFF", type: "PERCENT", value: new Prisma.Decimal(10), isActive: false }),
      promoRow({ id: 6, code: "SOON", type: "PERCENT", value: new Prisma.Decimal(10), startsAt: new Date(NOW.getTime() + 1) }),
      promoRow({ id: 7, code: "OVER", type: "PERCENT", value: new Prisma.Decimal(10), endsAt: new Date(NOW.getTime() - 1) }),
      promoRow({ id: 8, code: "LIMIT", type: "PERCENT", value: new Prisma.Decimal(10), usageLimit: 3, usedCount: 3 }),
      promoRow({ id: 9, code: "EDGE", type: "PERCENT", value: new Prisma.Decimal(10), startsAt: NOW, endsAt: NOW, usageLimit: 3, usedCount: 2 }),
    ]);
    const cart = lines([200, 50, 1]);
    expect(await quotePromoWith(db, "NOPE", cart, NOW)).toEqual({ ok: false, error: "not_found" });
    expect(await quotePromoWith(db, "", cart, NOW)).toEqual({ ok: false, error: "not_found" });
    expect(await quotePromoWith(db, "OFF", cart, NOW)).toEqual({ ok: false, error: "inactive" });
    expect(await quotePromoWith(db, "SOON", cart, NOW)).toEqual({ ok: false, error: "not_started" });
    expect(await quotePromoWith(db, "OVER", cart, NOW)).toEqual({ ok: false, error: "expired" });
    expect(await quotePromoWith(db, "LIMIT", cart, NOW)).toEqual({ ok: false, error: "usage_limit" });
    // The window includes both ends; one use left is enough.
    const edge = await quotePromoWith(db, "EDGE", cart, NOW);
    expect(edge.ok && edge.quote.discount).toBe(5);
  });

  it("refuses a code the database only matches up to accents or width", async () => {
    // utf8mb4_unicode_ci finds "ÉTÉ20" for "ETE20"; the quote must not use it.
    const fold = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase();
    const db = fakeDb([promoRow({ code: "ÉTÉ20", type: "PERCENT", value: new Prisma.Decimal(20) })], (stored, wanted) => fold(stored) === fold(wanted));
    expect(await quotePromoWith(db, "ete20", lines([200, 50, 1]), NOW)).toEqual({ ok: false, error: "not_found" });
  });

  it("clamps PERCENT values to 0–100", async () => {
    const db = fakeDb([promoRow({ code: "HUGE", type: "PERCENT", value: new Prisma.Decimal(150) })]);
    const result = await quotePromoWith(db, "HUGE", lines([200, 40, 1]), NOW);
    expect(result.ok && result.quote.discount).toBe(40);
  });

  describe("in a display currency", () => {
    const eur = displayCurrency("EUR", 0.92);
    const bdt = displayCurrency("BDT", 119.5);

    it("converts FIXED values from USD at the display rate", async () => {
      const result = await quotePromoWith(DB, "MINUS5", lines([200, 30, 1]), NOW, eur);
      expect(result.ok && result.quote.discount).toBe(4.6);
      const converted = await quotePromoWith(DB, "MINUS5", lines([200, 1000, 1]), NOW, bdt);
      expect(converted.ok && converted.quote.discount).toBe(597.5);
      // Capped at the eligible subtotal in that currency (100 BDT < 5 USD).
      const capped = await quotePromoWith(DB, "MINUS5", lines([200, 100, 1]), NOW, bdt);
      expect(capped.ok && capped.quote.discount).toBe(100);
    });

    it("converts minTotal and reports it in the display currency", async () => {
      // WELCOME10's minimum of 20 USD is 18.40 EUR / 2,390 BDT.
      expect(await quotePromoWith(DB, "WELCOME10", lines([200, 18.39, 1]), NOW, eur)).toEqual({ ok: false, error: "min_total", minTotal: 18.4 });
      const ok = await quotePromoWith(DB, "WELCOME10", lines([200, 18.4, 1]), NOW, eur);
      expect(ok.ok && ok.quote.discount).toBe(1.84);
      expect(await quotePromoWith(DB, "WELCOME10", lines([200, 2389, 1]), NOW, bdt)).toEqual({ ok: false, error: "min_total", minTotal: 2390 });
    });

    it("applies PERCENT as is", async () => {
      const result = await quotePromoWith(DB, "WELCOME10", lines([200, 2390, 1]), NOW, bdt);
      expect(result.ok && result.quote).toMatchObject({ discount: 239, eligibleSubtotal: 2390 });
    });

    it("USD is the default currency", async () => {
      const implicit = await quotePromoWith(DB, "MINUS5", lines([200, 30, 1]), NOW);
      const explicit = await quotePromoWith(DB, "MINUS5", lines([200, 30, 1]), NOW, BASE_DISPLAY_CURRENCY);
      expect(implicit).toEqual(explicit);
    });
  });
});
