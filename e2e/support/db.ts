import type { Locale } from "@prisma/client";
import { DEFAULT_LOCALE, type LocaleCode } from "@/config/site";
import { prisma } from "@/lib/prisma";

/**
 * Test data picked from the seeded database (never hard-coded ids: they change
 * on every seed) and the cleanup of what the suite creates. Uses the app's
 * DATABASE_URL, so it must be the database of the server under test.
 */
export { prisma };

const dbLocale = (locale: LocaleCode) => locale.replace("-", "_") as Locale;

/** The row of `locale`, else English (the storefront's fallback rule). */
function pick<T extends { locale: Locale }>(rows: readonly T[], locale: LocaleCode): T {
  const row = rows.find((entry) => entry.locale === dbLocale(locale)) ?? rows.find((entry) => entry.locale === dbLocale(DEFAULT_LOCALE));
  if (!row) throw new Error("no English row to fall back to");
  return row;
}

const localeRows = (locale: LocaleCode) => ({ where: { locale: { in: [...new Set([dbLocale(locale), dbLocale(DEFAULT_LOCALE)])] } } });

export interface VariantChoice {
  /** Attribute name (fieldset legend) and value label (button name), or null when the product has no such axis. */
  color: { attribute: string; value: string } | null;
  second: { attribute: string; value: string } | null;
}

export interface ShopFixture {
  category: { id: number; name: string; slug: string; total: number };
  brand: { id: number; name: string; productCount: number };
  product: { id: number; name: string; slug: string };
  variant: { id: number } & VariantChoice;
}

/** Leaf categories that are visible on the storefront (active, below active ancestors). */
async function visibleLeafIds(): Promise<number[]> {
  const rows = await prisma.category.findMany({ select: { id: true, parentId: true, isActive: true } });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const parents = new Set(rows.map((row) => row.parentId).filter((id): id is number => id !== null));
  const visible = (id: number | null): boolean => {
    for (let current = id, depth = 0; current !== null && depth < 10; depth++) {
      const row = byId.get(current);
      if (!row || !row.isActive) return false;
      current = row.parentId;
    }
    return true;
  };
  return rows.filter((row) => !parents.has(row.id) && visible(row.id)).map((row) => row.id);
}

type ProductRow = { id: number; categoryId: number; brandId: number | null; variants: { id: number; stock: number; colorValueId: number | null; sizeValueId: number | null }[] };
type ShopCandidate = { categoryId: number; total: number; brandId: number; brandCount: number; productId: number; variant: ProductRow["variants"][number] };

/**
 * Per leaf category whose products fit on the first listing page and come from
 * at least two brands: a brand of it and that brand's product + variant with
 * the most stock. The shop flow picks one of these; the admin flow never edits them.
 */
async function shopCandidates(): Promise<ShopCandidate[]> {
  const leafIds = await visibleLeafIds();
  const products = await prisma.product.findMany({
    where: { isActive: true, categoryId: { in: leafIds } },
    select: { id: true, categoryId: true, brandId: true, variants: { select: { id: true, stock: true, colorValueId: true, sizeValueId: true } } },
    orderBy: { id: "asc" },
  });
  const byCategory = new Map<number, typeof products>();
  for (const product of products) byCategory.set(product.categoryId, [...(byCategory.get(product.categoryId) ?? []), product]);

  const candidates: ShopCandidate[] = [];
  for (const [categoryId, list] of [...byCategory].sort((a, b) => a[0] - b[0])) {
    const brands = new Set(list.map((product) => product.brandId).filter((id): id is number => id !== null));
    if (list.length > 20 || brands.size < 2) continue;
    let best: ShopCandidate | null = null;
    for (const product of list) {
      if (product.brandId === null) continue;
      for (const variant of product.variants) {
        if (variant.stock < 3 || (best && best.variant.stock >= variant.stock)) continue;
        const brandCount = list.filter((entry) => entry.brandId === product.brandId).length;
        // The filter must change the result: the brand may not be the whole category.
        if (brandCount === list.length) continue;
        best = { categoryId, total: list.length, brandId: product.brandId, brandCount, productId: product.id, variant };
      }
    }
    if (best) candidates.push(best);
  }
  return candidates;
}

/**
 * A shop candidate (see shopCandidates) for the flow: category, brand filter,
 * product and its best-stocked variant (orders of the suite take one unit each;
 * the teardown puts it back). `index` spreads parallel projects over different categories.
 */
export async function shopFixture(locale: LocaleCode, index: number): Promise<ShopFixture> {
  const candidates = await shopCandidates();
  if (candidates.length === 0) throw new Error("no category with two brands and a product in stock (re-seed: npm run db:seed)");
  const choice = candidates[index % candidates.length];

  const [category, brand, product, values] = await Promise.all([
    prisma.category.findUniqueOrThrow({ where: { id: choice.categoryId }, select: { translations: { ...localeRows(locale), select: { locale: true, name: true, slug: true } } } }),
    prisma.brand.findUniqueOrThrow({ where: { id: choice.brandId }, select: { translations: { ...localeRows(locale), select: { locale: true, name: true } } } }),
    prisma.product.findUniqueOrThrow({ where: { id: choice.productId }, select: { translations: { ...localeRows(locale), select: { locale: true, name: true, slug: true } } } }),
    prisma.attributeValue.findMany({
      where: { id: { in: [choice.variant.colorValueId, choice.variant.sizeValueId].filter((id): id is number => id !== null) } },
      select: {
        id: true,
        translations: { ...localeRows(locale), select: { locale: true, value: true } },
        attribute: { select: { translations: { ...localeRows(locale), select: { locale: true, name: true } } } },
      },
    }),
  ]);
  const axis = (id: number | null) => {
    const value = values.find((entry) => entry.id === id);
    return value ? { attribute: pick(value.attribute.translations, locale).name, value: pick(value.translations, locale).value } : null;
  };
  const categoryText = pick(category.translations, locale);
  const productText = pick(product.translations, locale);
  return {
    category: { id: choice.categoryId, name: categoryText.name, slug: categoryText.slug, total: choice.total },
    brand: { id: choice.brandId, name: pick(brand.translations, locale).name, productCount: choice.brandCount },
    product: { id: choice.productId, name: productText.name, slug: productText.slug },
    variant: { id: choice.variant.id, color: axis(choice.variant.colorValueId), second: axis(choice.variant.sizeValueId) },
  };
}

/** The display currency the storefront uses for `locale` (no mapping row = USD). */
export async function displayCurrencyCode(locale: LocaleCode): Promise<string> {
  const row = await prisma.localeCurrency.findUnique({ where: { locale: dbLocale(locale) }, select: { currencyCode: true } });
  return row?.currencyCode ?? "USD";
}

export interface TranslationRow {
  productId: number;
  locale: LocaleCode;
  name: string;
  slug: string;
  needsReview: boolean;
}

/**
 * An active product with its own reviewed translation row in `locale`, for the
 * admin edit; `index` gives parallel projects different products. Products the
 * shop flow may buy are skipped, so a rename never races with a running shop test.
 */
export async function editableProduct(locale: LocaleCode, index: number): Promise<TranslationRow> {
  const shopProductIds = (await shopCandidates()).map((candidate) => candidate.productId);
  const rows = await prisma.productTranslation.findMany({
    where: { locale: dbLocale(locale), needsReview: false, product: { isActive: true }, productId: { notIn: shopProductIds } },
    select: { productId: true, name: true, slug: true, needsReview: true },
    orderBy: { productId: "asc" },
  });
  if (rows.length === 0) throw new Error(`no product with a reviewed ${locale} translation`);
  // Spread the projects over the list instead of taking neighbours.
  const row = rows[(index * 7 + 3) % rows.length];
  return { ...row, locale };
}

export async function readTranslation(productId: number, locale: LocaleCode): Promise<{ name: string; needsReview: boolean } | null> {
  return prisma.productTranslation.findUnique({ where: { productId_locale: { productId, locale: dbLocale(locale) } }, select: { name: true, needsReview: true } });
}

/** Last resort when restoring through the admin failed: writes the original name back. */
export async function writeTranslationName(row: TranslationRow): Promise<void> {
  await prisma.productTranslation.update({
    where: { productId_locale: { productId: row.productId, locale: dbLocale(row.locale) } },
    data: { name: row.name, needsReview: row.needsReview },
  });
}

/** One product of the demo seller's own shop and one of another seller. */
export async function sellerProducts(sellerEmail: string): Promise<{ own: number; foreign: number }> {
  const seller = await prisma.user.findUniqueOrThrow({ where: { email: sellerEmail }, select: { sellerId: true } });
  if (seller.sellerId === null) throw new Error(`${sellerEmail} is not linked to a seller (re-seed: npm run db:seed)`);
  const [own, foreign] = await Promise.all([
    prisma.product.findFirstOrThrow({ where: { sellerId: seller.sellerId }, orderBy: { id: "asc" }, select: { id: true } }),
    prisma.product.findFirstOrThrow({ where: { sellerId: { not: seller.sellerId } }, orderBy: { id: "asc" }, select: { id: true } }),
  ]);
  return { own: own.id, foreign: foreign.id };
}

/** The shopper's cart lines and orders, to check what the UI did. */
export async function shopperState(email: string) {
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      preferredLocale: true,
      cart: { select: { items: { select: { productId: true, variantId: true, quantity: true, selected: true } } } },
      orders: { select: { number: true, status: true, paymentStatus: true, currency: true, locale: true, items: { select: { productId: true, variantId: true, quantity: true } } } },
    },
  });
  // The unique index compares case-insensitively; the suite's addresses are lower case.
  return user && user.email === email ? user : null;
}
