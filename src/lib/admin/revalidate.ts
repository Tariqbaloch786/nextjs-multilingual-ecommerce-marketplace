/**
 * Storefront cache invalidation after admin mutations (server only). Every
 * admin mutation that changes something shoppers can see calls it AFTER the
 * write committed:
 *
 *   await revalidateStorefront({ products: [id] });            // product page in every locale, its category chain, brand, seller, home
 *   await revalidateStorefront({ categories: [id] });          // the category chain + the shop layout (header menu) + home tiles
 *   await revalidateStorefront({ brands: [id] }); ({ sellers: [id] }); ({ banners: true }); ({ home: true })
 *   await revalidateStorefront({ settings: true });            // revalidateTag("settings") + the shop layout
 *   await revalidateStorefront({ currency: true });            // revalidateTag("currency") + the shop layout
 *   await revalidateStorefront({ attributes: true });          // attribute / value names: product + listing routes
 *   await revalidateStorefront({ checkout: true });            // pickup points, promo codes
 *
 * Deletes plan first (slugs and category chains are read before the rows go) and run
 * the returned calls after the commit: planStorefrontRevalidation(change) → () => void.
 * Mutations that change nothing on the storefront (customer role / block, order notes)
 * do not call it.
 *
 * Route patterns must include the route group (`/[locale]/(shop)/c/[slug]`): Next tags a
 * page by its file path, so a pattern without `(shop)` revalidates nothing.
 * Paths are concrete localized URLs (`/de/p/<de-slug>`), so the ISR home page
 * and layout are regenerated and the client router cache of dynamic pages
 * (product, category, brand, seller, search) is dropped. Large batches (CSV
 * imports, bulk actions over 50 rows) revalidate whole routes instead. The
 * search-suggestion memo cache is cleared for catalog changes. Errors are
 * logged and swallowed: a failed revalidation must never fail a saved change.
 * Outside the Next.js runtime (tsx tests) it is a no-op apart from the DB reads.
 *
 * Catalog data cache: the listing pages (category, brand, seller, search) are dynamic, but
 * their reads (lookup indexes, listings, facets, search hits, category / brand / seller
 * lookups) sit in the data cache under CATALOG_CACHE_TAG (src/lib/i18n-db.ts, 5-minute
 * backstop). Every product, category, brand, seller and attribute change — including
 * moderation (ratings) and translations of those — revalidates that tag, so listings are
 * fresh even where the paths above miss a page (a moved category's old parent, a
 * product's previous category or brand). Product pages are ISR: the page under a
 * product's previous slug is not revalidated and lives until its 5-minute expiry.
 */
import { revalidatePath, revalidateTag } from "next/cache";
import { LOCALE_CODES, type LocaleCode } from "@/config/site";
import { CURRENCY_CACHE_TAG } from "@/lib/currency";
import { CATALOG_CACHE_TAG, fromDbLocale } from "@/lib/i18n-db";
import { clearMemoCache } from "@/lib/memo-cache";
import { prisma } from "@/lib/prisma";
import { SETTINGS_CACHE_TAG } from "@/lib/validation/settings";

export interface StorefrontChange {
  products?: readonly number[];
  categories?: readonly number[];
  brands?: readonly number[];
  sellers?: readonly number[];
  /** Banners of any position (home hero / strip, category sidebar). */
  banners?: boolean;
  /** The home page of every locale. */
  home?: boolean;
  /** The shop layout (header menu, footer, providers) — implied by categories, settings and currency. */
  layout?: boolean;
  settings?: boolean;
  currency?: boolean;
  /** Pickup points / promos: nothing cached, but checkout pages are refreshed. */
  checkout?: boolean;
  /** Attribute / value names (product specs, listing facets): every product and listing page. */
  attributes?: boolean;
}

/** The revalidation calls a change resolves to (run them after the write committed). */
export type StorefrontRevalidation = () => void;

const BULK_LIMIT = 50;

function isOutsideNextRuntime(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith("Invariant: static generation store missing");
}

function safely(run: () => void): void {
  try {
    run();
  } catch (error) {
    if (!isOutsideNextRuntime(error)) console.warn("[revalidate] failed:", error);
  }
}

const unique = (ids: readonly number[] | undefined): number[] => [...new Set((ids ?? []).filter((id) => Number.isSafeInteger(id) && id > 0))];

/** The ids plus every ancestor (categories are at most 3 levels deep). */
async function withAncestors(categoryIds: number[]): Promise<number[]> {
  const all = new Set(categoryIds);
  let frontier = categoryIds;
  for (let depth = 0; depth < 4 && frontier.length > 0; depth++) {
    const rows = await prisma.category.findMany({ where: { id: { in: frontier } }, select: { parentId: true } });
    frontier = rows.map((row) => row.parentId).filter((id): id is number => id !== null && !all.has(id));
    for (const id of frontier) all.add(id);
  }
  return [...all];
}

const LISTING_ROUTES = ["/[locale]/(shop)/p/[slug]", "/[locale]/(shop)/c/[slug]", "/[locale]/(shop)/brand/[slug]", "/[locale]/(shop)/seller/[id]", "/[locale]/(shop)/search"] as const;

/**
 * Storefront pages showing translated rows (types of src/lib/admin/translatable.ts):
 * product / productImage → the product, category, brand, seller → their pages,
 * attribute / attributeValue → product and listing routes, banner → banners,
 * pickupPoint → checkout, store (store name, cached under the settings tag) → settings.
 */
export async function revalidateTranslations(refs: readonly { type: string; id: number }[]): Promise<void> {
  const products: number[] = [];
  const images: number[] = [];
  const change: StorefrontChange & { categories: number[]; brands: number[]; sellers: number[] } = { categories: [], brands: [], sellers: [] };
  for (const ref of refs) {
    switch (ref.type) {
      case "product":
        products.push(ref.id);
        break;
      case "productImage":
        images.push(ref.id);
        break;
      case "category":
        change.categories.push(ref.id);
        break;
      case "brand":
        change.brands.push(ref.id);
        break;
      case "seller":
        change.sellers.push(ref.id);
        break;
      case "attribute":
      case "attributeValue":
        change.attributes = true;
        break;
      case "banner":
        change.banners = true;
        break;
      case "pickupPoint":
        change.checkout = true;
        break;
      case "store":
        change.settings = true;
        break;
      default:
        change.layout = true;
    }
  }
  try {
    if (images.length > 0) {
      const rows = await prisma.productImage.findMany({ where: { id: { in: unique(images) } }, select: { productId: true } });
      products.push(...rows.map((row) => row.productId));
    }
  } catch (error) {
    console.warn("[revalidate] could not resolve the products of translated images:", error);
  }
  await revalidateStorefront({ ...change, products });
}

/** Revalidates the pages `change` affects (see the file header). Never throws. */
export async function revalidateStorefront(change: StorefrontChange): Promise<void> {
  (await planStorefrontRevalidation(change))();
}

/**
 * Resolves the pages of `change` NOW (slugs, category chains) and returns the calls to
 * run later. Deletes use it: plan before the rows (and their slugs) are gone, run after
 * the delete committed — and not at all when it was refused.
 *
 *   const revalidate = await planStorefrontRevalidation({ products: ids });
 *   const outcome = await deleteProductsAs(user, ids);
 *   if (outcome.ok) revalidate();
 */
export async function planStorefrontRevalidation(change: StorefrontChange): Promise<StorefrontRevalidation> {
  try {
    const paths = new Set<string>();
    const routes = new Set<string>();
    let layout = change.layout === true;
    let home = change.home === true;
    let catalog = false;

    const productIds = unique(change.products);
    const categoryIds = unique(change.categories);
    const brandIds = unique(change.brands);
    const sellerIds = unique(change.sellers);

    if (productIds.length > BULK_LIMIT) {
      for (const route of LISTING_ROUTES) routes.add(route);
      home = true;
      catalog = true;
    } else if (productIds.length > 0) {
      const products = await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { categoryId: true, brandId: true, sellerId: true, translations: { select: { locale: true, slug: true } } },
      });
      for (const product of products) {
        for (const row of product.translations) paths.add(`/${fromDbLocale(row.locale)}/p/${encodeURIComponent(row.slug)}`);
        categoryIds.push(product.categoryId);
        if (product.brandId !== null) brandIds.push(product.brandId);
        sellerIds.push(product.sellerId);
      }
      routes.add("/[locale]/(shop)/search");
      home = true;
      catalog = true;
    }

    if (change.categories && change.categories.length > 0) {
      layout = true;
      home = true;
      catalog = true;
    }
    const chain = await withAncestors([...new Set(categoryIds)]);
    if (chain.length > BULK_LIMIT) routes.add("/[locale]/(shop)/c/[slug]");
    else if (chain.length > 0) {
      const rows = await prisma.categoryTranslation.findMany({ where: { categoryId: { in: chain } }, select: { locale: true, slug: true } });
      for (const row of rows) paths.add(`/${fromDbLocale(row.locale)}/c/${encodeURIComponent(row.slug)}`);
    }

    const brands = [...new Set(brandIds)];
    if (brands.length > 0) {
      const rows = await prisma.brand.findMany({ where: { id: { in: brands } }, select: { slug: true } });
      for (const row of rows) for (const locale of LOCALE_CODES) paths.add(`/${locale}/brand/${encodeURIComponent(row.slug)}`);
      if (change.brands && change.brands.length > 0) {
        home = true;
        catalog = true;
      }
    }
    for (const id of new Set(sellerIds)) for (const locale of LOCALE_CODES) paths.add(`/${locale}/seller/${id}`);
    // A seller's own texts (name, about) are part of the cached seller lookup.
    if (change.sellers && change.sellers.length > 0) catalog = true;

    if (change.banners) {
      home = true;
      routes.add("/[locale]/(shop)/c/[slug]");
    }
    if (change.checkout) routes.add("/[locale]/(shop)/checkout");
    if (change.attributes) {
      for (const route of LISTING_ROUTES) routes.add(route);
      catalog = true;
    }
    if (change.settings || change.currency) layout = true;

    return () => {
      safely(() => {
        if (change.settings) revalidateTag(SETTINGS_CACHE_TAG);
        if (change.currency) revalidateTag(CURRENCY_CACHE_TAG);
        if (catalog) revalidateTag(CATALOG_CACHE_TAG);
        if (layout) revalidatePath("/[locale]", "layout");
        if (home) for (const locale of LOCALE_CODES as readonly LocaleCode[]) revalidatePath(`/${locale}`);
        for (const route of routes) revalidatePath(route, "page");
        for (const path of paths) revalidatePath(path);
      });
      if (catalog) clearMemoCache("suggest:");
    };
  } catch (error) {
    console.warn("[revalidate] could not resolve the affected pages:", error);
    // Fall back to the whole storefront rather than leaving stale pages behind.
    return () =>
      safely(() => {
        revalidateTag(CATALOG_CACHE_TAG);
        revalidatePath("/[locale]", "layout");
      });
  }
}
