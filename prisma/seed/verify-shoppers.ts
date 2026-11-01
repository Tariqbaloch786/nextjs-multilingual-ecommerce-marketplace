/**
 * db:verify checks for the demo shopper data seeded by prisma/seed/shoppers.ts:
 * demo accounts, promo codes, addresses, historical orders (numbers, currency
 * snapshots, totals recomputed with the checkout money rule, snapshots,
 * timelines, payment state), the order sequence, Alex's cart and favorites and
 * the shoppers' own reviews.
 */
import type { Prisma } from "@prisma/client";
import { DEMO_ACCOUNTS } from "../../src/config/demo-accounts";
import type { LocaleCode } from "../../src/config/site";
import { currencyContextFrom, loadCurrencyData } from "../../src/lib/currency";
import { normalizePhone } from "../../src/lib/identifier";
import { fromDbLocale, getCartLines, pickTranslation, toDbLocale } from "../../src/lib/i18n-db";
import { formatMoney, fromUsd, orderDisplayCurrency } from "../../src/lib/money";
import { computeOrderTotals } from "../../src/lib/order-types";
import { prisma } from "../../src/lib/prisma";
import { quotePromoWith } from "../../src/lib/promo";
import { addressInputSchema } from "../../src/lib/validation/address";
import { DEFAULT_STORE_SETTINGS } from "../../src/lib/validation/settings";
import { CUSTOMER_CART, CUSTOMER_EMAIL, CUSTOMER_FAVORITES, DEMO_ADDRESSES, DEMO_ORDERS, GUEST_EMAIL, KUNDE_EMAIL, PROMOS, PROMO_ENDS_AT, PROMO_STARTS_AT, SEED_LOCALE_CURRENCIES } from "./data";
import { loadDictionaries } from "./dictionary";

type Expect = (condition: boolean, message: string) => void;

const toCents = (value: Prisma.Decimal | number): number => Math.round(Number(value) * 100);
const ORDER_NUMBER = /^2026-\d{6}$/;
const nonEmpty = (value: string | null | undefined): boolean => typeof value === "string" && value.trim().length > 0;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const sortedJoin = (values: readonly string[]): string => [...values].sort().join(",");

export async function verifyShopperData(expect: Expect): Promise<void> {
  const dicts = loadDictionaries();

  // --- Demo accounts: email + phone (both verified), name, role, locale.
  for (const account of DEMO_ACCOUNTS) {
    const user = await prisma.user.findUnique({ where: { email: account.email } });
    expect(user !== null, `demo account ${account.email} missing`);
    if (!user) continue;
    expect(user.phone === account.phone, `${account.email}: phone ${user.phone} ≠ ${account.phone}`);
    expect(user.name === account.name, `${account.email}: name ${user.name} ≠ ${account.name}`);
    expect(user.role === account.role, `${account.email}: role ${user.role} ≠ ${account.role}`);
    expect(user.preferredLocale === toDbLocale(account.preferredLocale), `${account.email}: preferredLocale ${user.preferredLocale}`);
    expect(user.emailVerified !== null && user.phoneVerified !== null, `${account.email}: email/phone must be verified`);
    const byPhone = await prisma.user.findUnique({ where: { phone: account.phone }, select: { email: true } });
    expect(byPhone?.email === account.email, `${account.phone}: phone lookup does not find ${account.email}`);
  }
  expect((await prisma.user.count({ where: { email: GUEST_EMAIL } })) === 1, "guest account missing");
  console.log(`demo accounts: ${DEMO_ACCOUNTS.map((a) => `${a.email}/${a.phone}=${a.role}`).join(", ")}`);

  // --- Promos.
  const categories = await prisma.category.findMany({ select: { id: true, parentId: true, translations: { where: { locale: "en" }, select: { slug: true } } } });
  // Promo scopes are top-level category keys, which equal the English root slugs.
  const rootIdByKey = new Map(categories.filter((c) => c.parentId === null).map((c) => [c.translations[0]?.slug ?? "", c.id]));
  const promos = await prisma.promo.findMany({ include: { _count: { select: { orders: true } } } });
  expect(promos.length === PROMOS.length, `expected ${PROMOS.length} promos, got ${promos.length}`);
  for (const def of PROMOS) {
    const row = promos.find((p) => p.code === def.code);
    expect(row !== undefined, `promo ${def.code} missing`);
    if (!row) continue;
    const categoryId = def.categoryKey ? (rootIdByKey.get(def.categoryKey) ?? -1) : null;
    expect(row.type === def.type, `${def.code}: type ${row.type} ≠ ${def.type}`);
    expect(Number(row.value) === def.value, `${def.code}: value ${row.value} ≠ ${def.value}`);
    expect((row.minTotal === null ? null : Number(row.minTotal)) === def.minTotal, `${def.code}: minTotal ${row.minTotal} ≠ ${def.minTotal}`);
    expect(row.usageLimit === def.usageLimit, `${def.code}: usageLimit ${row.usageLimit} ≠ ${def.usageLimit}`);
    expect(row.categoryId === categoryId, `${def.code}: categoryId ${row.categoryId} ≠ ${categoryId}`);
    expect(row.isActive, `${def.code}: must be active`);
    expect(row.startsAt?.toISOString() === new Date(PROMO_STARTS_AT).toISOString() && row.endsAt?.toISOString() === new Date(PROMO_ENDS_AT).toISOString(), `${def.code}: wrong validity window`);
    expect(row.usedCount === row._count.orders, `${def.code}: usedCount ${row.usedCount} ≠ ${row._count.orders} orders`);
    expect(row.usageLimit === null || row.usedCount <= row.usageLimit, `${def.code}: usedCount above usageLimit`);
  }
  console.log(`promos: ${promos.map((p) => `${p.code} ${p.type} ${Number(p.value)} min ${p.minTotal ?? "-"} scope ${p.categoryId ?? "all"} used ${p.usedCount}/${p.usageLimit ?? "∞"}`).join(" | ")}`);

  // --- Addresses: per owner the seeded count, exactly one default, valid + normalised.
  for (const email of new Set(DEMO_ADDRESSES.map((a) => a.ownerEmail))) {
    const rows = await prisma.address.findMany({ where: { user: { email } } });
    const expected = DEMO_ADDRESSES.filter((a) => a.ownerEmail === email);
    expect(rows.length === expected.length, `${email}: expected ${expected.length} addresses, got ${rows.length}`);
    expect(rows.filter((r) => r.isDefault).length === 1, `${email}: exactly one default address expected`);
    for (const row of rows) {
      const parsed = addressInputSchema.safeParse({ ...row, apartment: row.apartment ?? undefined, comment: row.comment ?? undefined });
      expect(parsed.success, `address ${row.id} of ${email} fails addressInputSchema`);
      expect(normalizePhone(row.phone) === row.phone, `address ${row.id}: phone ${row.phone} not normalised`);
    }
    console.log(`addresses ${email}: ${rows.map((r) => `${r.country} ${r.city}${r.isDefault ? " (default)" : ""}`).join(", ")}`);
  }

  // --- Orders.
  const pickupTexts = await prisma.pickupPointTranslation.findMany();
  const orders = await prisma.order.findMany({
    orderBy: { number: "asc" },
    include: {
      user: { select: { email: true } },
      promo: true,
      address: true,
      events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      items: {
        orderBy: { id: "asc" },
        include: {
          product: { select: { categoryId: true, translations: { select: { locale: true, name: true } } } },
          variant: { select: { price: true } },
        },
      },
    },
  });
  expect(orders.length === DEMO_ORDERS.length, `expected ${DEMO_ORDERS.length} orders, got ${orders.length}`);
  for (const email of [CUSTOMER_EMAIL, KUNDE_EMAIL]) {
    const mine = orders.filter((o) => o.user.email === email);
    const plan = DEMO_ORDERS.filter((o) => o.ownerEmail === email);
    expect(mine.length === plan.length, `${email}: expected ${plan.length} orders, got ${mine.length}`);
    expect(sortedJoin(mine.map((o) => o.status)) === sortedJoin(plan.map((o) => o.status)), `${email}: statuses ${sortedJoin(mine.map((o) => o.status))}`);
    const account = DEMO_ACCOUNTS.find((a) => a.email === email);
    expect(mine.every((o) => o.locale === toDbLocale(account?.preferredLocale ?? "en")), `${email}: orders must use the account locale`);
  }
  const numbers = orders.map((o) => o.number);
  expect(numbers.every((n) => ORDER_NUMBER.test(n)), `order numbers must match ${ORDER_NUMBER}: ${numbers.join(", ")}`);
  expect(new Set(numbers).size === numbers.length, "order numbers must be unique");

  const currencyData = await loadCurrencyData();
  for (const order of orders) {
    const tag = `order ${order.number}`;
    const locale: LocaleCode = fromDbLocale(order.locale);

    // Currency snapshot: the order locale's display currency at the seeded rate (en → USD 1, de → EUR 0.92).
    const context = currencyContextFrom(currencyData, DEFAULT_STORE_SETTINGS, locale);
    expect(order.currency === SEED_LOCALE_CURRENCIES[locale] && order.currency === context.currency.code, `${tag}: currency ${order.currency} ≠ ${context.currency.code} of ${locale}`);
    expect(Number(order.exchangeRate) === context.currency.rate, `${tag}: exchangeRate ${order.exchangeRate} ≠ ${context.currency.rate}`);
    const currency = orderDisplayCurrency({ currency: order.currency, exchangeRate: Number(order.exchangeRate) });

    // Items and snapshots.
    expect(order.items.length >= 1 && order.items.length <= 4, `${tag}: ${order.items.length} items (expected 1–4)`);
    for (const item of order.items) {
      const ok = [item.nameSnapshot, item.brandSnapshot, item.variantSnapshot, item.imageSnapshot, item.sellerSnapshot].every(nonEmpty);
      expect(ok, `${tag}: item ${item.id} has an empty snapshot`);
      expect(!item.brandSnapshot || !item.nameSnapshot.toLowerCase().includes(item.brandSnapshot.toLowerCase()), `${tag}: nameSnapshot "${item.nameSnapshot}" contains the brand`);
      expect(item.nameSnapshot === pickTranslation(item.product.translations, locale)?.name, `${tag}: nameSnapshot not in the order locale (${locale})`);
      expect(toCents(item.basePriceSnapshot) >= toCents(item.unitPrice), `${tag}: basePriceSnapshot below unitPrice`);
      expect(item.quantity >= 1, `${tag}: quantity must be positive`);
      // Prices are stored in USD; the order line is the variant price converted at the snapshot rate.
      expect(item.variant !== null && toCents(item.unitPrice) === toCents(fromUsd(Number(item.variant.price), currency)), `${tag}: unitPrice ${item.unitPrice} ≠ fromUsd(${item.variant?.price}) in ${order.currency}`);
    }

    // Totals: the checkout money rule in the order currency (quotePromoWith + computeOrderTotals, as placeOrder).
    const lines = order.items.map((i) => ({ productId: i.productId, price: Number(i.unitPrice), basePrice: Number(i.basePriceSnapshot), quantity: i.quantity }));
    let promo: { discount: number; freeShipping: boolean } | null = null;
    if (order.promo) {
      expect(order.promoCode === order.promo.code, `${tag}: promoCode ${order.promoCode} ≠ ${order.promo.code}`);
      const quote = await quotePromoWith(prisma, order.promo.code, lines, order.createdAt, currency);
      expect(quote.ok, `${tag}: promo ${order.promo.code} does not apply in ${order.currency} (${quote.ok ? "" : quote.error})`);
      if (quote.ok) promo = { discount: quote.quote.discount, freeShipping: quote.quote.freeShipping };
    } else {
      expect(order.promoCode === null, `${tag}: promoCode without promo`);
    }
    const totals = computeOrderTotals(lines, promo, order.currency, context.delivery);
    const columns = { subtotal: order.subtotal, itemsDiscount: order.itemsDiscount, discount: order.discount, shippingFee: order.shippingFee, total: order.total };
    const expected = { subtotal: totals.subtotal, itemsDiscount: totals.itemsDiscount, discount: totals.promoDiscount, shippingFee: totals.deliveryFee, total: totals.total };
    for (const key of Object.keys(columns) as (keyof typeof columns)[]) {
      expect(toCents(columns[key]) === toCents(expected[key]), `${tag}: ${key} ${columns[key]} ≠ money rule ${expected[key]} ${order.currency}`);
    }
    expect(toCents(order.total) === toCents(order.subtotal) - toCents(order.discount) + toCents(order.shippingFee), `${tag}: total ≠ subtotal − discount + shipping`);

    // Timeline: one event per status reached, increasing, last = order status.
    const statuses = order.events.map((e) => e.status);
    expect(statuses[0] === "NEW", `${tag}: first event must be NEW`);
    expect(statuses[statuses.length - 1] === order.status, `${tag}: last event ${statuses[statuses.length - 1]} ≠ status ${order.status}`);
    expect(new Set(statuses).size === statuses.length, `${tag}: duplicate status events`);
    expect(order.events.every((e, i) => i === 0 || e.createdAt.getTime() > order.events[i - 1].createdAt.getTime()), `${tag}: event timestamps must increase`);
    expect(order.events[0]?.createdAt.getTime() === order.createdAt.getTime(), `${tag}: NEW event must match createdAt`);
    expect(order.createdAt.getTime() < Date.now(), `${tag}: placed in the future`);

    // Payment state.
    if (order.paymentMethod === "CARD") {
      expect(order.paymentProvider === "mock" && order.paymentRef === `mock_${order.number}`, `${tag}: card orders use the mock provider`);
      expect(statuses.includes("PAID") && order.paidAt !== null, `${tag}: card orders are paid at placement`);
      expect(order.paymentStatus === (order.status === "CANCELLED" ? "REFUNDED" : "PAID"), `${tag}: paymentStatus ${order.paymentStatus}`);
    } else {
      expect(order.paymentProvider === null && order.paymentRef === null, `${tag}: cash orders have no provider`);
      expect(!statuses.includes("PAID"), `${tag}: cash orders skip the PAID status`);
      const delivered = order.status === "DELIVERED";
      expect(order.paymentStatus === (delivered ? "PAID" : "PENDING"), `${tag}: cash paymentStatus ${order.paymentStatus}`);
      expect(delivered ? order.paidAt !== null : order.paidAt === null, `${tag}: cash paidAt must be set only on delivery`);
    }

    // Delivery snapshot and recipient.
    const snapshot = asRecord(order.deliverySnapshot);
    expect(snapshot !== null && snapshot.method === order.deliveryMethod, `${tag}: deliverySnapshot.method mismatch`);
    if (snapshot && order.deliveryMethod === "PICKUP") {
      const texts = pickupTexts.find((t) => t.pickupPointId === order.pickupPointId && t.locale === order.locale);
      expect(snapshot.pickupPointId === order.pickupPointId, `${tag}: pickupPointId mismatch`);
      expect(texts !== undefined && snapshot.name === texts.name && snapshot.address === texts.address && snapshot.hours === texts.hours, `${tag}: pickup snapshot not in the order locale`);
    } else if (snapshot) {
      const a = order.address;
      expect(a !== null, `${tag}: courier order without addressId`);
      if (a) {
        const same =
          snapshot.country === a.country &&
          snapshot.city === a.city &&
          snapshot.street === a.street &&
          snapshot.building === a.building &&
          snapshot.postalCode === a.postalCode &&
          (snapshot.apartment ?? null) === a.apartment &&
          (snapshot.comment ?? null) === a.comment;
        expect(same, `${tag}: courier snapshot differs from the address`);
        expect(order.recipientName === a.fullName && order.recipientPhone === a.phone, `${tag}: recipient must come from the address`);
      }
    }
    expect(normalizePhone(order.recipientPhone) === order.recipientPhone && nonEmpty(order.recipientName), `${tag}: recipient phone/name invalid`);
    expect(order.recipientEmail === order.user.email, `${tag}: recipientEmail ≠ account email`);
    expect(order.updatedAt.getTime() === order.events[order.events.length - 1]?.createdAt.getTime(), `${tag}: updatedAt must match the last event`);

    console.log(
      `  ${order.number} ${order.user.email?.padEnd(20)} ${order.status.padEnd(9)} ${order.deliveryMethod.padEnd(7)} ${order.paymentMethod.padEnd(16)} ` +
        `${order.paymentStatus.padEnd(8)} items ${order.items.length} | ${order.currency} ${Number(order.exchangeRate)} | ${Number(order.subtotal).toFixed(2)} − ${Number(order.discount).toFixed(2)}${order.promoCode ? ` (${order.promoCode})` : ""} + ${Number(order.shippingFee).toFixed(2)} = ${formatMoney(Number(order.total), currency, locale)} | ${statuses.join("→")}`,
    );
  }
  const sample = orders.find((o) => o.locale === "de")?.items[0];
  if (sample) console.log(`  de snapshot: ${sample.brandSnapshot} / ${sample.nameSnapshot} | ${sample.variantSnapshot} | ${sample.sellerSnapshot}`);

  // --- Order sequence matches the highest number per year.
  const sequences = await prisma.orderSequence.findMany();
  const maxByYear = new Map<number, number>();
  for (const number of numbers) {
    const [year, seq] = number.split("-").map(Number);
    maxByYear.set(year, Math.max(maxByYear.get(year) ?? 0, seq));
  }
  expect(sequences.length === maxByYear.size, `expected ${maxByYear.size} OrderSequence rows, got ${sequences.length}`);
  for (const [year, max] of maxByYear) {
    const row = sequences.find((s) => s.year === year);
    expect(row?.last === max, `OrderSequence(${year}).last ${row?.last} ≠ max order number ${max}`);
  }
  console.log(`order sequence: ${sequences.map((s) => `${s.year}=${s.last}`).join(", ")}`);

  // --- Alex's cart and favorites (read back through the query layer).
  const cart = await prisma.cart.findFirst({ where: { user: { email: CUSTOMER_EMAIL } }, include: { items: { include: { variant: true } } } });
  expect(cart !== null && cart.items.length === CUSTOMER_CART.length, `${CUSTOMER_EMAIL}: cart must have ${CUSTOMER_CART.length} lines`);
  if (cart) {
    expect(cart.items.filter((i) => i.selected).length === CUSTOMER_CART.filter((c) => c.selected).length, `${CUSTOMER_EMAIL}: wrong number of selected cart lines`);
    expect(cart.items.every((i) => i.variant !== null && i.priceSeen !== null && toCents(i.priceSeen) === toCents(i.variant.price)), "cart priceSeen must equal the variant price");
    const lines = await getCartLines("en", cart.items.map((i) => ({ productId: i.productId, variantId: i.variantId })));
    expect(lines.length === cart.items.length && lines.every((l) => l.available && l.brandName !== null), "cart lines must resolve with a brand");
    console.log(`cart ${CUSTOMER_EMAIL}: ${lines.map((l) => `${l.brandName} / ${l.name}`).join(" | ")}`);
  }
  const favorites = await prisma.favorite.count({ where: { user: { email: CUSTOMER_EMAIL } } });
  expect(favorites === CUSTOMER_FAVORITES.length, `${CUSTOMER_EMAIL}: expected ${CUSTOMER_FAVORITES.length} favorites, got ${favorites}`);

  // --- The shoppers' own reviews: on delivered products, in their language.
  for (const email of [CUSTOMER_EMAIL, KUNDE_EMAIL]) {
    const plans = DEMO_ORDERS.filter((o) => o.ownerEmail === email && o.review);
    const approvedExpected = plans.reduce((n, o) => n + (o.review?.approved.length ?? 0), 0);
    const pendingExpected = plans.filter((o) => o.review?.pending !== undefined).length;
    const reviews = await prisma.review.findMany({ where: { user: { email } } });
    const account = DEMO_ACCOUNTS.find((a) => a.email === email);
    const locale = account?.preferredLocale ?? "en";
    expect(reviews.filter((r) => r.isApproved).length === approvedExpected, `${email}: expected ${approvedExpected} approved reviews`);
    expect(reviews.filter((r) => !r.isApproved).length === pendingExpected, `${email}: expected ${pendingExpected} pending reviews`);
    expect(new Set(reviews.map((r) => r.productId)).size === reviews.length, `${email}: reviews must be on different products`);
    expect(reviews.every((r) => r.locale === toDbLocale(locale) && r.text !== null && dicts[locale].reviews.positive.includes(r.text)), `${email}: review texts must come from the ${locale} dictionary`);
    const delivered = new Set(orders.filter((o) => o.user.email === email && o.status === "DELIVERED").flatMap((o) => o.items.map((i) => i.productId)));
    expect(reviews.every((r) => delivered.has(r.productId)), `${email}: reviews must be on delivered products`);
  }
  console.log(`orders: ${orders.length}, favorites ${CUSTOMER_EMAIL}: ${favorites}`);
}
