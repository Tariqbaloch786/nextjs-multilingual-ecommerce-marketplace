import { describe, expect, it } from "vitest";
import { displayCurrency } from "@/lib/money";
import { prisma } from "@/lib/prisma";
import { quotePromo } from "@/lib/promo";

/**
 * The demo promo codes (WELCOME10 10 % from 20, FREESHIP from 15, ELECTRO15
 * 15 % on Electronics from 100) against the seeded category tree. Read only.
 * `now` is fixed inside the codes' validity window.
 */
const NOW = new Date("2026-06-15T12:00:00Z");

async function productUnder(rootSlug: string): Promise<number> {
  const root = await prisma.category.findFirstOrThrow({ where: { parentId: null, translations: { some: { locale: "en", slug: rootSlug } } }, select: { id: true } });
  const children = await prisma.category.findMany({ where: { parentId: root.id }, select: { id: true } });
  const grandchildren = await prisma.category.findMany({ where: { parentId: { in: children.map((c) => c.id) } }, select: { id: true } });
  const ids = [root.id, ...children.map((c) => c.id), ...grandchildren.map((c) => c.id)];
  const product = await prisma.product.findFirstOrThrow({ where: { categoryId: { in: ids } }, orderBy: { id: "asc" }, select: { id: true } });
  return product.id;
}

describe("the demo promo codes", () => {
  it("WELCOME10 takes 10 % off from 20, case-insensitively", async () => {
    const phone = await productUnder("electronics");
    const ok = await quotePromo(" welcome10 ", [{ productId: phone, price: 30, quantity: 1 }], NOW);
    expect(ok).toEqual({ ok: true, quote: { code: "WELCOME10", type: "PERCENT", discount: 3, freeShipping: false, eligibleSubtotal: 30 } });
    expect(await quotePromo("WELCOME10", [{ productId: phone, price: 19.99, quantity: 1 }], NOW)).toEqual({ ok: false, error: "min_total", minTotal: 20 });
  });

  it("ELECTRO15 applies to the Electronics subtree only", async () => {
    const [phone, dress] = await Promise.all([productUnder("electronics"), productUnder("clothing")]);
    const mixed = await quotePromo("ELECTRO15", [{ productId: phone, price: 120, quantity: 1 }, { productId: dress, price: 500, quantity: 1 }], NOW);
    expect(mixed.ok && mixed.quote).toMatchObject({ eligibleSubtotal: 120, discount: 18 });
    expect(await quotePromo("ELECTRO15", [{ productId: dress, price: 500, quantity: 1 }], NOW)).toEqual({ ok: false, error: "not_applicable" });
  });

  it("FREESHIP waives delivery from 15", async () => {
    const dress = await productUnder("clothing");
    const ok = await quotePromo("freeship", [{ productId: dress, price: 15, quantity: 1 }], NOW);
    expect(ok.ok && ok.quote).toMatchObject({ type: "FREE_SHIPPING", discount: 0, freeShipping: true });
    expect(await quotePromo("FREESHIP", [{ productId: dress, price: 7.49, quantity: 2 }], NOW)).toEqual({ ok: false, error: "min_total", minTotal: 15 });
  });

  it("converts the USD minimums into the display currency", async () => {
    const dress = await productUnder("clothing");
    const eur = displayCurrency("EUR", 0.92);
    expect(await quotePromo("WELCOME10", [{ productId: dress, price: 18, quantity: 1 }], NOW, eur)).toEqual({ ok: false, error: "min_total", minTotal: 18.4 });
    const rub = displayCurrency("RUB", 92.5);
    const ok = await quotePromo("WELCOME10", [{ productId: dress, price: 1850, quantity: 1 }], NOW, rub);
    expect(ok.ok && ok.quote.discount).toBe(185);
  });

  it("refuses an unknown code and codes outside their window", async () => {
    const dress = await productUnder("clothing");
    const lines = [{ productId: dress, price: 50, quantity: 1 }];
    expect(await quotePromo("NOPE-NOT-A-CODE", lines, NOW)).toEqual({ ok: false, error: "not_found" });
    expect(await quotePromo("WELCOME10", lines, new Date("2025-12-31T23:59:59Z"))).toEqual({ ok: false, error: "not_started" });
    expect(await quotePromo("WELCOME10", lines, new Date("2028-01-01T00:00:00Z"))).toEqual({ ok: false, error: "expired" });
  });
});
