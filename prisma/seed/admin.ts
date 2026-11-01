/**
 * Admin demo data for the seed (Phase 6):
 *   - links the demo SELLER account (seller@example.com) to the seller that
 *     owns the most products (`User.sellerId`), so the seller view of the
 *     admin has data;
 *   - moderation queues: PENDING_REVIEWS and PENDING_QUESTIONS (data.ts),
 *     written by catalog reviewers, `isApproved = false`, `moderatedAt = null`;
 *   - translation rows flagged `needsReview` (NEEDS_REVIEW in data.ts), incl.
 *     alt-text rows for one product image and a store-name row;
 *   - translation rows left out on purpose (MISSING_TRANSLATIONS in data.ts:
 *     the bn row of one product), so the Translations page has missing work;
 *   - the default store settings (src/lib/validation/settings.ts).
 *
 * Deterministic: its own PRNG stream (SEED_RNG_SEED + 3), so the catalog and
 * shopper data are unchanged by it. `npm run db:verify` re-checks everything
 * (prisma/seed/verify-admin.ts).
 */
import type { Locale } from "@prisma/client";
import type { LocaleCode } from "../../src/config/site";
import { LOCALE_CODES, STORE_NAME } from "../../src/config/site";
import { prisma } from "../../src/lib/prisma";
import { DEFAULT_STORE_SETTINGS, STORE_SETTING_KEYS, serializeSettingValue } from "../../src/lib/validation/settings";
import {
  MISSING_TRANSLATIONS,
  NEEDS_REVIEW,
  PENDING_QUESTIONS,
  PENDING_REVIEWS,
  SEED_RNG_SEED,
  SELLER_EMAIL,
  productImageUrl,
  type SellerScope,
} from "./data";
import type { SeedDictionary } from "./dictionary";
import { createRng, type Rng } from "./prng";

const HOUR_MS = 60 * 60 * 1000;
const toDbLocale = (code: LocaleCode): Locale => code.replace("-", "_") as Locale;

export interface AdminSeedContext {
  dicts: Record<LocaleCode, SeedDictionary>;
  /** Fixed "today" of the seed (ms since epoch). */
  baseDate: number;
  reviewersByLocale: Record<LocaleCode, number[]>;
  categoryIds: Map<string, number>;
  brandIds: Map<string, number>;
  sellerIds: Map<string, number>;
  attributeIds: Record<string, number>;
  /** `${attributeKey}:${valueKey}` → AttributeValue.id */
  attributeValueIds: Map<string, number>;
  bannerIds: Map<string, number>;
  pickupPointIds: Map<string, number>;
  /** The StoreProfile singleton (prisma/seed/store.ts). */
  storeProfileId: number;
}

export interface AdminSeedSummary {
  linkedSellerId: number;
  linkedSellerProducts: number;
  pendingReviews: number;
  pendingQuestions: number;
  needsReview: number;
  imageAltRows: number;
  /** "product 12 bn" per removed row. */
  missingTranslations: string[];
  settings: number;
}

/**
 * The seller that owns the most products (ties → lowest id); the demo SELLER
 * account manages it. Exported for db:verify.
 */
export async function findSellerWithMostProducts(): Promise<{ sellerId: number; products: number }> {
  const groups = await prisma.product.groupBy({ by: ["sellerId"], _count: { _all: true } });
  const best = [...groups].sort((a, b) => b._count._all - a._count._all || a.sellerId - b.sellerId)[0];
  if (!best) throw new Error("No products seeded; cannot link the seller account");
  return { sellerId: best.sellerId, products: best._count._all };
}

async function linkSellerAccount(): Promise<{ sellerId: number; products: number }> {
  const best = await findSellerWithMostProducts();
  const user = await prisma.user.findUnique({ where: { email: SELLER_EMAIL }, select: { id: true, role: true } });
  if (!user || user.role !== "SELLER") throw new Error(`${SELLER_EMAIL} must exist with role SELLER`);
  await prisma.user.update({ where: { id: user.id }, data: { sellerId: best.sellerId } });
  return best;
}

interface ScopedProduct {
  id: number;
  /** Key of the product's (leaf) category, e.g. "clothing-women-dresses". */
  categoryKey: string;
}

/** Products per scope, in id order: the linked seller's, and every other seller's. */
async function productsByScope(ctx: AdminSeedContext, linkedSellerId: number): Promise<Record<SellerScope, ScopedProduct[]>> {
  const keyById = new Map<number, string>();
  for (const [key, id] of ctx.categoryIds) keyById.set(id, key);
  const products = await prisma.product.findMany({ orderBy: { id: "asc" }, select: { id: true, sellerId: true, categoryId: true } });
  const scoped = (keep: (sellerId: number) => boolean): ScopedProduct[] =>
    products.filter((p) => keep(p.sellerId)).map((p) => ({ id: p.id, categoryKey: keyById.get(p.categoryId) ?? "" }));
  return { linked: scoped((id) => id === linkedSellerId), other: scoped((id) => id !== linkedSellerId) };
}

/**
 * The id of the nth product (id order) of a scope — "linked": the demo seller's,
 * "other": everyone else's — as productsByScope sees it. Exported for db:verify.
 */
export async function scopedProductId(scope: SellerScope, nth: number): Promise<number | undefined> {
  const { sellerId } = await findSellerWithMostProducts();
  const rows = await prisma.product.findMany({
    where: scope === "linked" ? { sellerId } : { sellerId: { not: sellerId } },
    orderBy: { id: "asc" },
    select: { id: true },
    skip: nth,
    take: 1,
  });
  return rows[0]?.id;
}

/** Child category keys are "<parent key>-<name>", so a subtree is a key prefix. */
const inCategory = (categoryKey: string, ancestorKey: string): boolean => categoryKey === ancestorKey || categoryKey.startsWith(`${ancestorKey}-`);

function idsOf(products: readonly ScopedProduct[], ancestorKey: string, ctx: AdminSeedContext): number[] {
  if (!ctx.categoryIds.has(ancestorKey)) throw new Error(`Unknown category key ${ancestorKey}`);
  return products.filter((p) => inCategory(p.categoryKey, ancestorKey)).map((p) => p.id);
}

function dictionaryText(texts: readonly string[], index: number, what: string): string {
  const text = texts[index];
  if (text === undefined) throw new Error(`Seed dictionary has no ${what}[${index}]`);
  return text;
}

function pickFresh(rng: Rng, candidates: readonly number[], used: Set<number>, accept: (id: number) => boolean): number {
  const pool = rng.shuffle(candidates.filter((id) => !used.has(id) && accept(id)));
  const id = pool[0];
  if (id === undefined) throw new Error("No product left for the moderation queue");
  used.add(id);
  return id;
}

async function seedModerationQueue(ctx: AdminSeedContext, scopes: Record<SellerScope, ScopedProduct[]>, rng: Rng): Promise<{ reviews: number; questions: number }> {
  const used = new Set<number>();

  const reviewers = new Map<number, Set<number>>(); // productId → reviewer user ids
  for (const review of await prisma.review.findMany({ select: { productId: true, userId: true } })) {
    reviewers.set(review.productId, (reviewers.get(review.productId) ?? new Set()).add(review.userId));
  }
  for (const [index, plan] of PENDING_REVIEWS.entries()) {
    const pool = ctx.reviewersByLocale[plan.locale];
    // A product where at least one reviewer of that locale has not reviewed it yet (one review per user and product).
    const productId = pickFresh(rng, idsOf(scopes[plan.scope], plan.category, ctx), used, (id) => pool.some((userId) => !reviewers.get(id)?.has(userId)));
    const userId = rng.pick(pool.filter((candidate) => !reviewers.get(productId)?.has(candidate)));
    await prisma.review.create({
      data: {
        productId,
        userId,
        rating: plan.kind === "negative" ? 2 : 3,
        text: dictionaryText(ctx.dicts[plan.locale].reviews[plan.kind], plan.textIndex, `${plan.locale} reviews.${plan.kind}`),
        photos: plan.kind === "negative" ? [productImageUrl(`review-pending-${index}-0`, 600, 800)] : undefined,
        locale: toDbLocale(plan.locale),
        isApproved: false,
        moderatedAt: null,
        helpfulCount: 0,
        createdAt: new Date(ctx.baseDate - rng.int(2, 30) * HOUR_MS),
      },
    });
  }

  const questionCounts = new Map<number, number>();
  for (const group of await prisma.question.groupBy({ by: ["productId"], _count: { _all: true } })) {
    questionCounts.set(group.productId, group._count._all);
  }
  for (const plan of PENDING_QUESTIONS) {
    // At most 4 questions per product, pending ones included.
    const productId = pickFresh(rng, idsOf(scopes[plan.scope], plan.category, ctx), used, (id) => (questionCounts.get(id) ?? 0) < 4);
    await prisma.question.create({
      data: {
        productId,
        userId: rng.pick(ctx.reviewersByLocale[plan.locale]),
        text: dictionaryText(ctx.dicts[plan.locale].reviews.questions, plan.textIndex, `${plan.locale} reviews.questions`),
        locale: toDbLocale(plan.locale),
        isApproved: false,
        moderatedAt: null,
        createdAt: new Date(ctx.baseDate - rng.int(1, 20) * HOUR_MS),
      },
    });
    questionCounts.set(productId, (questionCounts.get(productId) ?? 0) + 1);
  }
  return { reviews: PENDING_REVIEWS.length, questions: PENDING_QUESTIONS.length };
}

function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`needsReview target: unknown ${what}`);
  return value;
}

/** Flags the NEEDS_REVIEW rows; returns [flagged rows, alt-text rows created]. */
async function flagTranslations(ctx: AdminSeedContext, scopes: Record<SellerScope, ScopedProduct[]>): Promise<[number, number]> {
  let flagged = 0;
  let altRows = 0;
  for (const target of NEEDS_REVIEW) {
    if (target.locale === "en") throw new Error("English is the source language and is never flagged for review");
    const locale = toDbLocale(target.locale);
    const data = { needsReview: true };
    switch (target.entity) {
      case "product": {
        const productId = required(scopes[target.scope][target.nth]?.id, `product ${target.scope}#${target.nth}`);
        await prisma.productTranslation.update({ where: { productId_locale: { productId, locale } }, data });
        break;
      }
      case "productImage": {
        const productId = required(scopes[target.scope][target.nth]?.id, `product ${target.scope}#${target.nth}`);
        const image = await prisma.productImage.findFirstOrThrow({ where: { productId }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { id: true } });
        const names = await prisma.productTranslation.findMany({ where: { productId }, select: { locale: true, name: true } });
        await prisma.productImageTranslation.createMany({
          data: LOCALE_CODES.map((code) => ({
            imageId: image.id,
            locale: toDbLocale(code),
            // Alt text = the product name in that language (what the storefront falls back to anyway).
            altText: required(names.find((row) => row.locale === toDbLocale(code))?.name, `product ${productId} name in ${code}`).slice(0, 300),
            needsReview: code === target.locale,
          })),
        });
        altRows += LOCALE_CODES.length;
        break;
      }
      case "category":
        await prisma.categoryTranslation.update({ where: { categoryId_locale: { categoryId: required(ctx.categoryIds.get(target.key), `category ${target.key}`), locale } }, data });
        break;
      case "brand":
        await prisma.brandTranslation.update({ where: { brandId_locale: { brandId: required(ctx.brandIds.get(target.key), `brand ${target.key}`), locale } }, data });
        break;
      case "seller":
        await prisma.sellerTranslation.update({ where: { sellerId_locale: { sellerId: required(ctx.sellerIds.get(target.key), `seller ${target.key}`), locale } }, data });
        break;
      case "attribute":
        await prisma.attributeTranslation.update({ where: { attributeId_locale: { attributeId: required(ctx.attributeIds[target.key], `attribute ${target.key}`), locale } }, data });
        break;
      case "attributeValue": {
        const valueId = required(ctx.attributeValueIds.get(`${target.attribute}:${target.value}`), `value ${target.attribute}:${target.value}`);
        await prisma.attributeValueTranslation.update({ where: { valueId_locale: { valueId, locale } }, data });
        break;
      }
      case "banner":
        await prisma.bannerTranslation.update({ where: { bannerId_locale: { bannerId: required(ctx.bannerIds.get(target.key), `banner ${target.key}`), locale } }, data });
        break;
      case "pickupPoint":
        await prisma.pickupPointTranslation.update({
          where: { pickupPointId_locale: { pickupPointId: required(ctx.pickupPointIds.get(target.key), `pickup point ${target.key}`), locale } },
          data,
        });
        break;
      case "store":
        // Only English is seeded; this row is the brand name copied as is (what a machine translation keeps), awaiting review.
        await prisma.storeProfileTranslation.create({ data: { storeProfileId: ctx.storeProfileId, locale, storeName: STORE_NAME, needsReview: true } });
        break;
    }
    flagged += 1;
  }
  return [flagged, altRows];
}

/**
 * Deletes the MISSING_TRANSLATIONS rows (never English, never a product that
 * NEEDS_REVIEW flags or gives alt texts, so the two plans stay independent).
 * Returns "product <id> <locale>" per removed row.
 */
async function removeMissingTranslations(scopes: Record<SellerScope, ScopedProduct[]>): Promise<string[]> {
  const flaggedProducts = new Set(
    NEEDS_REVIEW.flatMap((target) => (target.entity === "product" || target.entity === "productImage" ? [scopes[target.scope][target.nth]?.id] : [])),
  );
  const removed: string[] = [];
  for (const target of MISSING_TRANSLATIONS) {
    if (target.locale === "en") throw new Error("English is the source language and cannot be missing");
    const productId = required(scopes[target.scope][target.nth]?.id, `product ${target.scope}#${target.nth}`);
    if (flaggedProducts.has(productId)) throw new Error(`product ${productId} is both flagged for review and missing a translation`);
    await prisma.productTranslation.delete({ where: { productId_locale: { productId, locale: toDbLocale(target.locale) } } });
    removed.push(`product ${productId} ${target.locale}`);
  }
  return removed;
}

/** One Setting row per key with its default (JSON-encoded). */
async function seedDefaultSettings(): Promise<number> {
  await prisma.setting.createMany({
    data: STORE_SETTING_KEYS.map((key) => ({ key, value: serializeSettingValue(key, DEFAULT_STORE_SETTINGS[key]) })),
  });
  return STORE_SETTING_KEYS.length;
}

/**
 * Runs after products, reviews/questions, banners, pickup points and the
 * shopper data exist; product ratings are recomputed by the caller afterwards
 * (pending reviews do not count).
 */
export async function seedAdminData(ctx: AdminSeedContext): Promise<AdminSeedSummary> {
  const rng = createRng(SEED_RNG_SEED + 3);
  const linked = await linkSellerAccount();
  const scopes = await productsByScope(ctx, linked.sellerId);
  const queue = await seedModerationQueue(ctx, scopes, rng);
  const [needsReview, imageAltRows] = await flagTranslations(ctx, scopes);
  const missingTranslations = await removeMissingTranslations(scopes);
  const settings = await seedDefaultSettings();
  return {
    linkedSellerId: linked.sellerId,
    linkedSellerProducts: linked.products,
    pendingReviews: queue.reviews,
    pendingQuestions: queue.questions,
    needsReview,
    imageAltRows,
    missingTranslations,
    settings,
  };
}
