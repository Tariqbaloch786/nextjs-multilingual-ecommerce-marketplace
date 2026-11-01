/**
 * db:verify checks for the Phase 6.1 seed data:
 *   - display currencies (rates, symbol position, no overrides), the locale →
 *     currency mapping and the resulting currency contexts (delivery pricing
 *     converted from the USD settings), read through src/lib/currency.ts;
 *   - the store profile (English row = STORE_NAME, every locale resolves to it);
 *   - strip and sidebar banners in every locale through getBanners (texts from
 *     the seed dictionaries, category links, the scheduled strip banner);
 *   - no seeded meta title / description contains the store name;
 *   - exactly the planned missing translation (bn of one product) and that the
 *     storefront falls back to English for it (getProductBySlug).
 */
import { LOCALE_CODES, STORE_NAME } from "../../src/config/site";
import { loadCurrencyContext, loadCurrencyData } from "../../src/lib/currency";
import { getBanners, getProductBySlug, toDbLocale } from "../../src/lib/i18n-db";
import { formatMoney, fromUsd } from "../../src/lib/money";
import { prisma } from "../../src/lib/prisma";
import { loadStoreSettings } from "../../src/lib/settings";
import { loadStoreNames } from "../../src/lib/store-name";
import { scopedProductId } from "./admin";
import { MISSING_TRANSLATIONS, NEEDS_REVIEW, SEED_CURRENCIES, SEED_LOCALE_CURRENCIES, SIDEBAR_BANNERS, STRIP_BANNERS } from "./data";
import { loadDictionaries } from "./dictionary";

type Expect = (condition: boolean, message: string) => void;

export async function verifyStoreData(expect: Expect): Promise<void> {
  const dicts = loadDictionaries();

  // --- Currencies and mapping.
  const data = await loadCurrencyData();
  expect(data.currencies.length === SEED_CURRENCIES.length, `expected ${SEED_CURRENCIES.length} currencies, got ${data.currencies.length}`);
  for (const seed of SEED_CURRENCIES) {
    const row = data.currencies.find((currency) => currency.code === seed.code);
    expect(row !== undefined, `currency ${seed.code} missing`);
    if (!row) continue;
    expect(row.rate === seed.rate, `${seed.code}: rate ${row.rate} ≠ ${seed.rate}`);
    expect(row.symbolPosition === "auto", `${seed.code}: symbolPosition ${row.symbolPosition} ≠ auto`);
    expect(row.deliveryFee === null && row.freeDeliveryThreshold === null, `${seed.code}: no delivery overrides are seeded`);
  }
  const settings = await loadStoreSettings();
  const samples: string[] = [];
  for (const locale of LOCALE_CODES) {
    expect(data.mapping[locale] === SEED_LOCALE_CURRENCIES[locale], `${locale}: mapped to ${data.mapping[locale]} ≠ ${SEED_LOCALE_CURRENCIES[locale]}`);
    const context = await loadCurrencyContext(locale);
    const seed = SEED_CURRENCIES.find((currency) => currency.code === SEED_LOCALE_CURRENCIES[locale]);
    expect(context.currency.code === SEED_LOCALE_CURRENCIES[locale] && context.currency.rate === seed?.rate, `${locale}: context currency ${context.currency.code} ${context.currency.rate}`);
    expect(context.currency.fractionDigits === 2, `${locale}: ${context.currency.code} should have 2 minor digits`);
    expect(
      context.delivery.deliveryFee === fromUsd(settings.deliveryFee, context.currency) &&
        context.delivery.freeDeliveryThreshold === fromUsd(settings.freeDeliveryThreshold, context.currency),
      `${locale}: delivery pricing ${JSON.stringify(context.delivery)} is not the USD settings converted`,
    );
    const money = (amount: number) => formatMoney(amount, context.currency, locale);
    samples.push(`${locale} ${context.currency.code} fee ${money(context.delivery.deliveryFee)} free from ${money(context.delivery.freeDeliveryThreshold)}`);
  }
  console.log(`currencies: ${data.currencies.map((c) => `${c.code} ${c.rate}`).join(", ")}`);
  console.log(`  ${samples.join(" | ")}`);

  // --- Store profile: one row set; English = STORE_NAME; other rows only where NEEDS_REVIEW plans a flagged copy.
  const profiles = await prisma.storeProfile.findMany({ include: { translations: true } });
  expect(profiles.length === 1, `expected one StoreProfile, got ${profiles.length}`);
  const rows = profiles[0]?.translations ?? [];
  const english = rows.find((row) => row.locale === "en");
  expect(english?.storeName === STORE_NAME && english.needsReview === false, `English store name must be "${STORE_NAME}" (not flagged)`);
  const plannedStoreLocales = NEEDS_REVIEW.flatMap((target) => (target.entity === "store" ? [toDbLocale(target.locale)] : []));
  const others = rows.filter((row) => row.locale !== "en");
  expect(
    others.length === plannedStoreLocales.length && others.every((row) => plannedStoreLocales.includes(row.locale) && row.needsReview && row.storeName === STORE_NAME),
    `store name rows besides English: ${others.map((row) => `${row.locale}${row.needsReview ? "*" : ""}`).join(",")}`,
  );
  const names = await loadStoreNames();
  expect(LOCALE_CODES.every((locale) => names[locale] === STORE_NAME), `every locale must resolve to "${STORE_NAME}": ${JSON.stringify(names)}`);
  console.log(`store profile: ${rows.map((row) => `${row.locale}${row.needsReview ? " (needs review)" : ""}`).join(", ")}; others fall back to English`);

  // --- Strip and sidebar banners in every locale.
  const now = Date.now();
  for (const [position, plans] of [
    ["strip", STRIP_BANNERS],
    ["sidebar", SIDEBAR_BANNERS],
  ] as const) {
    const stored = await prisma.banner.findMany({ where: { position }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] });
    expect(stored.length === plans.length, `expected ${plans.length} ${position} banners, got ${stored.length}`);
    expect(stored.every((banner) => banner.isActive && /^\/c\/\d+$/.test(banner.linkUrl ?? "")), `${position} banners must be active and link to /c/{id}`);
    for (const locale of LOCALE_CODES) {
      const banners = await getBanners(locale, position);
      const titles = plans.map((plan) => dicts[locale].banners[plan.key].title);
      expect(banners.length === plans.length, `${locale}: getBanners(${position}) returned ${banners.length}, expected ${plans.length}`);
      expect(JSON.stringify(banners.map((banner) => banner.title)) === JSON.stringify(titles), `${locale}: ${position} banner titles differ from the dictionary`);
      expect(banners.every((banner) => banner.imageUrl.includes(`-${locale}/`) && banner.subtitle !== null), `${locale}: ${position} banners need locale artwork and a subtitle`);
    }
    console.log(`${position} banners (de): ${(await getBanners("de", position)).map((banner) => `${banner.title} → ${banner.linkUrl}`).join(" | ")}`);
  }
  const scheduled = await prisma.banner.findMany({ where: { position: "strip", startsAt: { not: null } } });
  expect(
    scheduled.length === STRIP_BANNERS.filter((plan) => plan.startsDaysAgo !== null).length &&
      scheduled.every((banner) => (banner.startsAt?.getTime() ?? now) < now && (banner.endsAt === null || banner.endsAt.getTime() > now)),
    "the scheduled strip banner must have started and not ended",
  );

  // --- Seeded SEO texts carry no store name (the storefront's title template adds it).
  const productMeta = await prisma.productTranslation.count({ where: { OR: [{ metaTitle: { contains: STORE_NAME } }, { metaDescription: { contains: STORE_NAME } }] } });
  const categoryMeta = await prisma.categoryTranslation.count({ where: { OR: [{ metaTitle: { contains: STORE_NAME } }, { metaDescription: { contains: STORE_NAME } }] } });
  expect(productMeta === 0, `${productMeta} product meta titles / descriptions contain "${STORE_NAME}"`);
  expect(categoryMeta === 0, `${categoryMeta} category meta titles / descriptions contain "${STORE_NAME}"`);
  const emptyMeta = await prisma.productTranslation.count({ where: { OR: [{ metaTitle: null }, { metaTitle: "" }, { metaDescription: null }, { metaDescription: "" }] } });
  expect(emptyMeta === 0, `${emptyMeta} product translations lack a meta title / description`);

  // --- Exactly the planned missing translations; the storefront falls back to English for them.
  const counts = await prisma.productTranslation.groupBy({ by: ["productId"], _count: { _all: true } });
  const incomplete = counts.filter((group) => group._count._all !== LOCALE_CODES.length);
  expect(incomplete.length === MISSING_TRANSLATIONS.length, `expected ${MISSING_TRANSLATIONS.length} product(s) with a missing translation, got ${incomplete.length}`);
  for (const plan of MISSING_TRANSLATIONS) {
    const productId = await scopedProductId(plan.scope, plan.nth);
    expect(productId !== undefined, `missing-translation product ${plan.scope}#${plan.nth} not found`);
    if (productId === undefined) continue;
    const present = await prisma.productTranslation.findMany({ where: { productId }, select: { locale: true, slug: true, name: true } });
    const missing = LOCALE_CODES.filter((locale) => !present.some((row) => row.locale === toDbLocale(locale)));
    expect(missing.length === 1 && missing[0] === plan.locale, `product ${productId}: missing locales ${missing.join(",")} ≠ ${plan.locale}`);
    const englishRow = present.find((row) => row.locale === "en");
    const fallback = englishRow ? await getProductBySlug(plan.locale, englishRow.slug) : null;
    expect(
      fallback !== null && fallback.id === productId && fallback.textLocale === "en" && fallback.name === englishRow?.name,
      `${plan.locale}: getProductBySlug(${englishRow?.slug}) must fall back to the English text`,
    );
    console.log(`missing translation: product ${productId} ${plan.locale} → ${plan.locale}/p/${englishRow?.slug} shows "${fallback?.name}" (${fallback?.textLocale})`);
  }
}
