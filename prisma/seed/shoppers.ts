/**
 * Demo shopper data for the seed: promo codes, saved addresses, historical
 * orders (with items, events and the order-number sequence), a DB cart,
 * favorites and the demo shoppers' own reviews.
 *
 * Everything is deterministic (seeded PRNG over the seeded catalog) and
 * internally consistent: order totals follow the checkout rules exactly like
 * placeOrder (src/lib/orders.ts) — in the DISPLAY CURRENCY of the order locale
 * (Alex's en orders in USD at rate 1, Lena's de orders in EUR at the seeded
 * rate): unit and list prices converted with fromUsd, the promo quoted by
 * quotePromoWith in that currency, delivery pricing from the locale's currency
 * context (the default USD settings converted), totals by computeOrderTotals,
 * and Order.currency / exchangeRate snapshot the currency. Snapshots are built
 * in the ORDER locale from the seeded translations, and every order has one
 * OrderEvent per status reached. `npm run db:verify` re-checks all of it.
 */
import type { OrderStatus, PaymentStatus, Prisma } from "@prisma/client";
import { DEMO_ACCOUNTS, type DemoAccount } from "../../src/config/demo-accounts";
import type { LocaleCode } from "../../src/config/site";
import { currencyContextFrom, type CurrencyData } from "../../src/lib/currency";
import { pickTranslation, toDbLocale } from "../../src/lib/i18n-db";
import { fromUsd, type DisplayCurrency } from "../../src/lib/money";
import { computeOrderTotals, type CheckoutTotals } from "../../src/lib/order-types";
import { prisma } from "../../src/lib/prisma";
import { quotePromoWith } from "../../src/lib/promo";
import { addressInputSchema, type AddressValues } from "../../src/lib/validation/address";
import { DEFAULT_STORE_SETTINGS } from "../../src/lib/validation/settings";
import {
  CUSTOMER_CART,
  CUSTOMER_EMAIL,
  CUSTOMER_FAVORITES,
  DEMO_ADDRESSES,
  DEMO_ORDERS,
  PROMOS,
  PROMO_ENDS_AT,
  PROMO_STARTS_AT,
  SEED_RNG_SEED,
  type DemoOrderDef,
  type DemoOrderItemPick,
  type PromoCode,
  type PromoDef,
} from "./data";
import type { SeedDictionary } from "./dictionary";
import { createRng, type Rng } from "./prng";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Same rule as the checkout: round half away from zero to cents. */
const round2 = (value: number): number => Math.round(value * 100) / 100;
/** Decimal columns get exact fixed-point strings (every seeded currency has 2 minor digits). */
const decimal = (amount: number): string => amount.toFixed(2);

/** Delivery snapshot stored in Order.deliverySnapshot (shape shared with src/lib/orders.ts). */
export type DeliverySnapshot =
  | { method: "PICKUP"; pickupPointId: number; name: string; address: string; hours: string }
  | {
      method: "COURIER";
      country: string;
      city: string;
      street: string;
      building: string;
      apartment?: string;
      postalCode: string;
      comment?: string;
    };

export interface ShopperSeedContext {
  dicts: Record<LocaleCode, SeedDictionary>;
  /** Fixed "today" of the seed (ms since epoch). */
  baseDate: number;
  /** Category key → id (from seedCategories). */
  categoryIds: Map<string, number>;
  /** Category key → top-level category key. */
  categoryRoots: Map<string, string>;
  /** Pickup point key → id. */
  pickupPointIds: Map<string, number>;
  /** Email → user id for every seeded account. */
  userIdsByEmail: Map<string, number>;
  /** Seeded currencies + locale mapping (prisma/seed/store.ts), read back through loadCurrencyData. */
  currencyData: CurrencyData;
}

export interface ShopperSeedSummary {
  promos: number;
  addresses: number;
  orders: number;
  orderItems: number;
  orderEvents: number;
  cartItems: number;
  favorites: number;
  reviews: number;
  pendingReviews: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function accountByEmail(email: string): DemoAccount {
  const account = DEMO_ACCOUNTS.find((candidate) => candidate.email === email);
  if (!account) throw new Error(`Unknown demo account ${email}`);
  return account;
}

function userId(ctx: ShopperSeedContext, email: string): number {
  const id = ctx.userIdsByEmail.get(email);
  if (!id) throw new Error(`User ${email} was not seeded`);
  return id;
}

// ---------------------------------------------------------------------------
// Catalog snapshot used to pick order lines
// ---------------------------------------------------------------------------

async function loadCatalog() {
  return prisma.product.findMany({
    where: { isActive: true },
    orderBy: { id: "asc" },
    select: {
      id: true,
      categoryId: true,
      basePrice: true,
      salePrice: true,
      translations: { select: { locale: true, name: true } },
      brand: { select: { translations: { select: { locale: true, name: true } } } },
      seller: { select: { translations: { select: { locale: true, name: true } } } },
      images: { orderBy: { sortOrder: "asc" }, take: 1, select: { url: true } },
      variants: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          price: true,
          stock: true,
          colorValueId: true,
          images: { orderBy: { sortOrder: "asc" }, take: 1, select: { url: true } },
          colorValue: { select: { translations: { select: { locale: true, value: true } } } },
          sizeValue: {
            select: {
              translations: { select: { locale: true, value: true } },
              attribute: { select: { translations: { select: { locale: true, name: true } } } },
            },
          },
        },
      },
    },
  });
}

type CatalogProduct = Awaited<ReturnType<typeof loadCatalog>>[number];
type CatalogVariant = CatalogProduct["variants"][number];

interface PickedLine {
  product: CatalogProduct;
  variant: CatalogVariant;
  quantity: number;
}

/**
 * Picks an in-stock (product, variant) whose variant price lies in the range,
 * preferring products not used yet anywhere in the demo data.
 */
function pickLine(
  catalog: readonly CatalogProduct[],
  rootOf: Map<number, string>,
  pick: Pick<DemoOrderItemPick, "root" | "minPrice" | "maxPrice">,
  used: Set<number>,
  rng: Rng,
): { product: CatalogProduct; variant: CatalogVariant } {
  const matches = (variant: CatalogVariant) => {
    const price = Number(variant.price);
    return variant.stock > 0 && price >= (pick.minPrice ?? 0) && price <= (pick.maxPrice ?? Number.POSITIVE_INFINITY);
  };
  const candidates = catalog.filter((product) => rootOf.get(product.categoryId) === pick.root && product.variants.some(matches));
  const fresh = candidates.filter((product) => !used.has(product.id));
  const pool = fresh.length > 0 ? fresh : candidates;
  if (pool.length === 0) throw new Error(`No ${pick.root} product priced ${pick.minPrice ?? 0}–${pick.maxPrice ?? "∞"} is in stock`);
  const product = rng.pick(pool);
  used.add(product.id);
  // Prefer the colour the product is named after (its first variant), so snapshots read naturally.
  const inRange = product.variants.filter(matches);
  const namedColor = product.variants[0]?.colorValueId ?? null;
  const preferred = inRange.filter((variant) => variant.colorValueId === namedColor);
  return { product, variant: rng.pick(preferred.length > 0 ? preferred : inRange) };
}

/** List price of a variant: keeps the product's discount ratio (same rule as getCartLines). */
function variantBasePrice(product: CatalogProduct, variantPrice: number): number {
  const sale = Number(product.salePrice);
  const base = sale > 0 ? round2((Number(product.basePrice) * variantPrice) / sale) : variantPrice;
  return Math.max(base, variantPrice);
}

/** "Black · Storage: 256 GB" in the given locale; null when the variant has no axis values. */
function variantLabel(variant: CatalogVariant, locale: LocaleCode): string | null {
  const color = variant.colorValue ? pickTranslation(variant.colorValue.translations, locale)?.value : undefined;
  const axisName = variant.sizeValue ? pickTranslation(variant.sizeValue.attribute.translations, locale)?.name : undefined;
  const axisValue = variant.sizeValue ? pickTranslation(variant.sizeValue.translations, locale)?.value : undefined;
  const parts = [color, axisName && axisValue ? `${axisName}: ${axisValue}` : undefined].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** An order line in the ORDER currency: the USD unit / list price converted with fromUsd (as placeOrder does). */
function itemSnapshot(line: PickedLine, locale: LocaleCode, currency: DisplayCurrency) {
  const { product, variant } = line;
  const name = pickTranslation(product.translations, locale)?.name;
  const seller = pickTranslation(product.seller.translations, locale)?.name;
  const brand = product.brand ? (pickTranslation(product.brand.translations, locale)?.name ?? null) : null;
  const image = variant.images[0]?.url ?? product.images[0]?.url ?? null;
  if (!name || !seller || !image) throw new Error(`Product ${product.id} lacks ${locale} snapshot data`);
  const unitUsd = Number(variant.price);
  return {
    productId: product.id,
    variantId: variant.id,
    quantity: line.quantity,
    unitPrice: fromUsd(unitUsd, currency),
    basePrice: fromUsd(variantBasePrice(product, unitUsd), currency),
    nameSnapshot: name,
    brandSnapshot: brand,
    variantSnapshot: variantLabel(variant, locale),
    imageSnapshot: image,
    sellerSnapshot: seller,
  };
}

type ItemSnapshot = ReturnType<typeof itemSnapshot>;

// ---------------------------------------------------------------------------
// Totals and timelines
// ---------------------------------------------------------------------------

/**
 * The checkout money rule, run like placeOrder: the promo is quoted by
 * quotePromoWith in the order currency (eligible subtotal over the promo's
 * category subtree; minTotal / FIXED values converted from USD; PERCENT as is)
 * at the placement time, then computeOrderTotals with the currency's delivery
 * pricing (free with FREE_SHIPPING or from the threshold, else the fee).
 */
async function priceOrder(
  items: readonly ItemSnapshot[],
  promoCode: string | null,
  currency: DisplayCurrency,
  delivery: { deliveryFee: number; freeDeliveryThreshold: number },
  placedAt: number,
): Promise<CheckoutTotals> {
  const lines = items.map((item) => ({ productId: item.productId, price: item.unitPrice, basePrice: item.basePrice, quantity: item.quantity }));
  let promo: { discount: number; freeShipping: boolean } | null = null;
  if (promoCode) {
    const quote = await quotePromoWith(prisma, promoCode, lines, new Date(placedAt), currency);
    if (!quote.ok) throw new Error(`Promo ${promoCode} does not apply (${quote.error}${quote.minTotal === undefined ? "" : `, minimum ${quote.minTotal} ${currency.code}`})`);
    promo = { discount: quote.quote.discount, freeShipping: quote.quote.freeShipping };
  }
  return computeOrderTotals(lines, promo, currency.code, delivery);
}

const CARD_FLOW: readonly OrderStatus[] = ["NEW", "PAID", "PACKED", "SHIPPED", "DELIVERED"];
/** Cash on delivery skips PAID; the order is marked paid when it is delivered. */
const CASH_FLOW: readonly OrderStatus[] = ["NEW", "PACKED", "SHIPPED", "DELIVERED"];

/** One event per status reached, strictly increasing timestamps, the last one is the order status. */
function buildTimeline(order: DemoOrderDef, placedAt: number, rng: Rng): { status: OrderStatus; at: number }[] {
  const flow = order.payment === "CARD" ? CARD_FLOW : CASH_FLOW;
  let statuses: OrderStatus[];
  if (order.status === "CANCELLED") {
    statuses = order.payment === "CARD" ? ["NEW", "PAID", "CANCELLED"] : ["NEW", "CANCELLED"];
  } else {
    const index = flow.indexOf(order.status);
    if (index < 0) throw new Error(`Order ${order.key}: status ${order.status} is not reachable with ${order.payment}`);
    statuses = flow.slice(0, index + 1);
  }
  const gap = (status: OrderStatus): number => {
    switch (status) {
      case "PAID":
        return 20 * 1000 + rng.int(5, 40) * 1000; // mock card payment right after placement
      case "PACKED":
        return 16 * HOUR_MS + rng.int(0, 6) * HOUR_MS + rng.int(0, 59) * MINUTE_MS;
      case "SHIPPED":
        return 18 * HOUR_MS + rng.int(0, 8) * HOUR_MS + rng.int(0, 59) * MINUTE_MS;
      case "DELIVERED":
        return 2 * DAY_MS + rng.int(0, 20) * HOUR_MS + rng.int(0, 59) * MINUTE_MS;
      case "CANCELLED":
        return 2 * HOUR_MS + rng.int(0, 3) * HOUR_MS + rng.int(0, 59) * MINUTE_MS;
      case "NEW":
        return 0;
    }
  };
  let at = placedAt;
  return statuses.map((status) => {
    at += gap(status);
    return { status, at };
  });
}

// ---------------------------------------------------------------------------
// Promos and addresses
// ---------------------------------------------------------------------------

interface SeededPromo {
  id: number;
  def: PromoDef;
}

async function seedPromos(ctx: ShopperSeedContext): Promise<Map<PromoCode, SeededPromo>> {
  const promos = new Map<PromoCode, SeededPromo>();
  for (const def of PROMOS) {
    const categoryId = def.categoryKey ? ctx.categoryIds.get(def.categoryKey) : null;
    if (categoryId === undefined) throw new Error(`Promo ${def.code}: unknown category ${def.categoryKey}`);
    const created = await prisma.promo.create({
      data: {
        code: def.code.toUpperCase(),
        type: def.type,
        value: def.value.toFixed(2),
        minTotal: def.minTotal === null ? null : def.minTotal.toFixed(2),
        startsAt: new Date(PROMO_STARTS_AT),
        endsAt: new Date(PROMO_ENDS_AT),
        usageLimit: def.usageLimit,
        // Every seeded order that used the code counts, whatever its status.
        usedCount: DEMO_ORDERS.filter((order) => order.promo === def.code).length,
        categoryId,
        isActive: true,
        createdAt: new Date(PROMO_STARTS_AT),
      },
    });
    promos.set(def.code, { id: created.id, def });
  }
  return promos;
}

interface SeededAddress {
  id: number;
  values: AddressValues;
}

async function seedAddresses(ctx: ShopperSeedContext): Promise<Map<string, SeededAddress>> {
  const addresses = new Map<string, SeededAddress>();
  const defaults = new Map<string, number>();
  for (const [index, def] of DEMO_ADDRESSES.entries()) {
    // Same validation + phone normalisation as the address book form.
    const parsed = addressInputSchema.safeParse({
      fullName: def.fullName,
      phone: def.phone,
      country: def.country,
      city: def.city,
      street: def.street,
      building: def.building,
      apartment: def.apartment,
      postalCode: def.postalCode,
      comment: def.comment,
    });
    if (!parsed.success) throw new Error(`Address ${def.key} is invalid: ${parsed.error.issues.map((i) => `${i.path.join(".")}=${i.message}`).join(", ")}`);
    const values = parsed.data;
    if (def.isDefault) defaults.set(def.ownerEmail, (defaults.get(def.ownerEmail) ?? 0) + 1);
    const createdAt = new Date(ctx.baseDate - (130 - index) * DAY_MS);
    const created = await prisma.address.create({
      data: {
        userId: userId(ctx, def.ownerEmail),
        fullName: values.fullName,
        phone: values.phone,
        country: values.country,
        city: values.city,
        street: values.street,
        building: values.building,
        apartment: values.apartment ?? null,
        postalCode: values.postalCode,
        comment: values.comment ?? null,
        isDefault: def.isDefault,
        createdAt,
        updatedAt: createdAt,
      },
    });
    addresses.set(def.key, { id: created.id, values });
  }
  for (const email of new Set(DEMO_ADDRESSES.map((def) => def.ownerEmail))) {
    if (defaults.get(email) !== 1) throw new Error(`${email} must have exactly one default address`);
  }
  return addresses;
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

interface PlannedOrder {
  def: DemoOrderDef;
  account: DemoAccount;
  locale: LocaleCode;
  placedAt: number;
  lines: PickedLine[];
}

function deliveryFor(
  plan: PlannedOrder,
  ctx: ShopperSeedContext,
  addresses: Map<string, SeededAddress>,
): { snapshot: DeliverySnapshot; addressId: number | null; pickupPointId: number | null; recipientName: string; recipientPhone: string } {
  const delivery = plan.def.delivery;
  if (delivery.method === "PICKUP") {
    const pickupPointId = ctx.pickupPointIds.get(delivery.pickupPoint);
    if (!pickupPointId) throw new Error(`Order ${plan.def.key}: unknown pickup point ${delivery.pickupPoint}`);
    const texts = ctx.dicts[plan.locale].pickupPoints[delivery.pickupPoint];
    return {
      snapshot: { method: "PICKUP", pickupPointId, name: texts.name, address: texts.address, hours: texts.hours },
      addressId: null,
      pickupPointId,
      recipientName: plan.account.name,
      recipientPhone: plan.account.phone,
    };
  }
  const address = addresses.get(delivery.address);
  if (!address) throw new Error(`Order ${plan.def.key}: unknown address ${delivery.address}`);
  const v = address.values;
  const snapshot: DeliverySnapshot = {
    method: "COURIER",
    country: v.country,
    city: v.city,
    street: v.street,
    building: v.building,
    ...(v.apartment ? { apartment: v.apartment } : {}),
    postalCode: v.postalCode,
    ...(v.comment ? { comment: v.comment } : {}),
  };
  return { snapshot, addressId: address.id, pickupPointId: null, recipientName: v.fullName, recipientPhone: v.phone };
}

function paymentFor(
  def: DemoOrderDef,
  number: string,
  timeline: readonly { status: OrderStatus; at: number }[],
): { paymentProvider: string | null; paymentRef: string | null; paymentStatus: PaymentStatus; paidAt: Date | null } {
  const reached = (status: OrderStatus) => timeline.find((event) => event.status === status)?.at;
  if (def.payment === "CARD") {
    const paidAt = reached("PAID");
    if (paidAt === undefined) throw new Error(`Card order ${def.key} has no PAID event`);
    return {
      paymentProvider: "mock",
      paymentRef: `mock_${number}`,
      paymentStatus: def.status === "CANCELLED" ? "REFUNDED" : "PAID",
      paidAt: new Date(paidAt),
    };
  }
  const deliveredAt = reached("DELIVERED");
  return {
    paymentProvider: null,
    paymentRef: null,
    paymentStatus: deliveredAt === undefined ? (def.status === "CANCELLED" ? "FAILED" : "PENDING") : "PAID",
    paidAt: deliveredAt === undefined ? null : new Date(deliveredAt),
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Seeds promos, addresses, orders, Alex's cart and favorites, and the demo
 * shoppers' reviews. Must run after products, users and pickup points exist;
 * product rating aggregates are recomputed by the caller afterwards.
 */
export async function seedShopperData(ctx: ShopperSeedContext): Promise<ShopperSeedSummary> {
  const rng = createRng(SEED_RNG_SEED + 2);
  const promos = await seedPromos(ctx);
  const addresses = await seedAddresses(ctx);

  const catalog = await loadCatalog();
  const rootByCategoryId = new Map<number, string>();
  for (const [key, id] of ctx.categoryIds) {
    const root = ctx.categoryRoots.get(key);
    if (root) rootByCategoryId.set(id, root);
  }
  const used = new Set<number>();

  // 1. Plan every order (deterministic picks), then number them in placement order.
  const plans: PlannedOrder[] = DEMO_ORDERS.map((def) => {
    const account = accountByEmail(def.ownerEmail);
    const placedAt = ctx.baseDate - def.placedDaysAgo * DAY_MS - rng.int(1, 8) * HOUR_MS - rng.int(0, 59) * MINUTE_MS;
    const lines = def.items.map((pick) => ({ ...pickLine(catalog, rootByCategoryId, pick, used, rng), quantity: pick.quantity }));
    return { def, account, locale: account.preferredLocale, placedAt, lines };
  });
  plans.sort((a, b) => a.placedAt - b.placedAt);

  const lastByYear = new Map<number, number>();
  let itemCount = 0;
  let eventCount = 0;
  const reviewTargets: { email: string; locale: LocaleCode; productId: number; approved: boolean; after: number }[] = [];

  for (const plan of plans) {
    const { def, account, locale } = plan;
    const year = new Date(plan.placedAt).getUTCFullYear();
    const sequence = (lastByYear.get(year) ?? 0) + 1;
    lastByYear.set(year, sequence);
    const number = `${year}-${String(sequence).padStart(6, "0")}`;

    // The order is priced and stored in its locale's display currency (snapshot: code + rate).
    const { currency, delivery: deliveryPricing } = currencyContextFrom(ctx.currencyData, DEFAULT_STORE_SETTINGS, locale);
    const items = plan.lines.map((line) => itemSnapshot(line, locale, currency));
    const promo = def.promo ? promos.get(def.promo) : undefined;
    if (def.promo && !promo) throw new Error(`Order ${def.key}: promo ${def.promo} was not seeded`);
    const totals = await priceOrder(items, promo ? promo.def.code : null, currency, deliveryPricing, plan.placedAt);
    const timeline = buildTimeline(def, plan.placedAt, rng);
    const lastAt = timeline[timeline.length - 1].at;
    if (lastAt > ctx.baseDate - HOUR_MS) throw new Error(`Order ${def.key}: timeline ends in the future`);
    const delivery = deliveryFor(plan, ctx, addresses);

    await prisma.order.create({
      data: {
        number,
        userId: userId(ctx, account.email),
        status: def.status,
        currency: currency.code,
        exchangeRate: currency.rate.toString(),
        subtotal: decimal(totals.subtotal),
        itemsDiscount: decimal(totals.itemsDiscount),
        discount: decimal(totals.promoDiscount),
        shippingFee: decimal(totals.deliveryFee),
        total: decimal(totals.total),
        locale: toDbLocale(locale),
        deliveryMethod: def.delivery.method,
        addressId: delivery.addressId,
        pickupPointId: delivery.pickupPointId,
        deliverySnapshot: delivery.snapshot satisfies Prisma.InputJsonObject,
        recipientName: delivery.recipientName,
        recipientPhone: delivery.recipientPhone,
        recipientEmail: account.email,
        paymentMethod: def.payment,
        ...paymentFor(def, number, timeline),
        promoId: promo?.id ?? null,
        promoCode: promo ? promo.def.code : null,
        createdAt: new Date(plan.placedAt),
        updatedAt: new Date(lastAt),
        items: {
          create: items.map((item) => ({
            productId: item.productId,
            variantId: item.variantId,
            quantity: item.quantity,
            unitPrice: decimal(item.unitPrice),
            basePriceSnapshot: decimal(item.basePrice),
            nameSnapshot: item.nameSnapshot,
            brandSnapshot: item.brandSnapshot,
            variantSnapshot: item.variantSnapshot,
            imageSnapshot: item.imageSnapshot,
            sellerSnapshot: item.sellerSnapshot,
          })),
        },
        events: { create: timeline.map((event) => ({ status: event.status, createdAt: new Date(event.at) })) },
      },
    });
    itemCount += items.length;
    eventCount += timeline.length;

    if (def.review) {
      for (const index of def.review.approved) {
        reviewTargets.push({ email: account.email, locale, productId: items[index].productId, approved: true, after: lastAt });
      }
      if (def.review.pending !== undefined) {
        reviewTargets.push({ email: account.email, locale, productId: items[def.review.pending].productId, approved: false, after: lastAt });
      }
    }
  }

  for (const [year, last] of lastByYear) {
    await prisma.orderSequence.upsert({ where: { year }, create: { year, last }, update: { last } });
  }

  // 2. Alex's DB cart (one selected line, one not) and favorites.
  const customerId = userId(ctx, CUSTOMER_EMAIL);
  const cartLines = CUSTOMER_CART.map((entry) => ({ ...pickLine(catalog, rootByCategoryId, { root: entry.root }, used, rng), entry }));
  const cartUpdatedAt = new Date(ctx.baseDate - 6 * HOUR_MS);
  await prisma.cart.create({
    data: {
      userId: customerId,
      createdAt: new Date(ctx.baseDate - 3 * DAY_MS),
      updatedAt: cartUpdatedAt,
      items: {
        create: cartLines.map(({ product, variant, entry }, index) => ({
          productId: product.id,
          variantId: variant.id,
          quantity: entry.quantity,
          selected: entry.selected,
          priceSeen: Number(variant.price).toFixed(2),
          createdAt: new Date(ctx.baseDate - (3 - index) * DAY_MS),
          updatedAt: cartUpdatedAt,
        })),
      },
    },
  });

  const favoriteIds = CUSTOMER_FAVORITES.map((root) => pickLine(catalog, rootByCategoryId, { root }, used, rng).product.id);
  await prisma.favorite.createMany({
    data: favoriteIds.map((productId, index) => ({
      userId: customerId,
      productId,
      createdAt: new Date(ctx.baseDate - (20 - index * 6) * DAY_MS),
    })),
  });

  // 3. The shoppers' own reviews (texts from the review locale's dictionary).
  const textIndex = new Map<string, number>();
  for (const [index, target] of reviewTargets.entries()) {
    const texts = ctx.dicts[target.locale].reviews.positive;
    const next = textIndex.get(target.locale) ?? rng.int(0, texts.length - 1);
    textIndex.set(target.locale, (next + 1) % texts.length);
    // Pending reviews were written recently and still await moderation.
    const createdAt = target.approved ? target.after + (index + 1) * DAY_MS + rng.int(1, 10) * HOUR_MS : ctx.baseDate - 20 * HOUR_MS;
    const writtenAt = Math.min(createdAt, ctx.baseDate - 20 * HOUR_MS);
    await prisma.review.create({
      data: {
        productId: target.productId,
        userId: userId(ctx, target.email),
        rating: target.approved ? (index % 2 === 0 ? 5 : 4) : 5,
        text: texts[next],
        locale: toDbLocale(target.locale),
        isApproved: target.approved,
        // Approved reviews were moderated a few hours later; the pending one still waits (moderatedAt null).
        moderatedAt: target.approved ? new Date(writtenAt + 3 * HOUR_MS) : null,
        helpfulCount: 0,
        createdAt: new Date(writtenAt),
      },
    });
  }

  return {
    promos: promos.size,
    addresses: addresses.size,
    orders: plans.length,
    orderItems: itemCount,
    orderEvents: eventCount,
    cartItems: cartLines.length,
    favorites: favoriteIds.length,
    reviews: reviewTargets.length,
    pendingReviews: reviewTargets.filter((target) => !target.approved).length,
  };
}
