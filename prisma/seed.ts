/**
 * Database seed — run with `npm run db:seed` (prisma db seed → tsx prisma/seed.ts).
 *
 * Wipes every table and inserts deterministic demo data (same output on every
 * run thanks to the seeded PRNG): a Clothing + Electronics category tree,
 * brands, sellers, attributes, ~150 products with translations in EVERY
 * locale, hero / strip / sidebar banners, pickup points, the display
 * currencies with the locale mapping and the store profile
 * (prisma/seed/store.ts), the demo accounts from src/config/demo-accounts.ts
 * and, for the two demo shoppers, promo codes, addresses, historical orders
 * (snapshotted in their locale's currency), a cart, favorites and reviews
 * (prisma/seed/shoppers.ts), and the admin demo data: the demo seller account
 * linked to the seller with the most products, pending reviews / questions,
 * translation rows flagged for review, one deliberately missing translation
 * and the default store settings (prisma/seed/admin.ts). All shopper-facing
 * text comes from prisma/seed/i18n/<locale>.json; prisma/seed/data.ts holds
 * the structure. Seeded meta titles / descriptions never contain the store
 * name: the storefront appends it through the layout title template.
 * Files under public/uploads/{products,categories,brands,banners} are removed
 * with the rows they belonged to.
 */
import { Prisma, type Locale } from "@prisma/client";
import { DEMO_ACCOUNTS } from "../src/config/demo-accounts";
import { LOCALE_CODES, type LocaleCode } from "../src/config/site";
import { normalizeEmail, normalizePhone } from "../src/lib/identifier";
import { prisma } from "../src/lib/prisma";
import {
  ATTRIBUTES,
  BANNERS,
  BATTERY_VALUES,
  BRANDS,
  CATEGORY_TREE,
  COLORS,
  CONNECTIVITY_KEYS,
  FIT_KEYS,
  GUEST_EMAIL,
  IMAGE_BASE,
  LETTER_SIZES,
  MATERIAL_KEYS,
  ONE_SIZE,
  PICKUP_POINTS,
  PRODUCT_TARGETS,
  PRODUCT_TYPES,
  RAM_VALUES,
  SCREEN_VALUES,
  SEASON_KEYS,
  SEED_RNG_SEED,
  SELLERS,
  SELLER_POOL_BY_ROOT,
  SHOE_SIZES,
  SIDEBAR_BANNERS,
  STORAGE_VALUES,
  STRIP_BANNERS,
  productImageUrl,
  type BannerKey,
  type AttributeKey,
  type CategoryDef,
  type ColorKey,
  type ProductTypeDef,
  type StorageKey,
} from "./seed/data";
import { UPLOAD_DIRECTORY } from "../src/lib/storage/limits";
import { LocalStorage } from "../src/lib/storage/local";
import { seedAdminData } from "./seed/admin";
import { fill, loadDictionaries, type SeedDictionary } from "./seed/dictionary";
import { createRng, type Rng } from "./seed/prng";
import { seedShopperData } from "./seed/shoppers";
import { seedStoreData } from "./seed/store";

type Dictionaries = Record<LocaleCode, SeedDictionary>;

/** Fixed "today" so createdAt values are reproducible. */
const BASE_DATE = Date.UTC(2026, 9, 31, 12, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;

const toDbLocale = (code: LocaleCode): Locale => code.replace("-", "_") as Locale;
/** Approved reviews / questions were moderated two hours after they were written (never after BASE_DATE). */
const moderatedAfter = (createdAt: Date): Date => new Date(Math.max(createdAt.getTime(), Math.min(BASE_DATE, createdAt.getTime() + 2 * 60 * 60 * 1000)));
/** Prices end in .99; serialised as fixed strings so Decimal columns get exact values. */
const money = (value: number): string => value.toFixed(2);
const round2 = (value: number): number => Math.round(value * 100) / 100;

const log = (message: string) => console.log(`[seed] ${message}`);

// ---------------------------------------------------------------------------
// Wipe
// ---------------------------------------------------------------------------

/**
 * Deletes every row, children before parents (Order → User is RESTRICT,
 * OrderItem → Product is RESTRICT). Plain deleteMany calls only: MariaDB
 * rejects relation filters inside DELETE.
 */
async function wipe(): Promise<void> {
  // Audit entries reference users (SET NULL), so they go first with everything else.
  await prisma.adminLog.deleteMany();
  await prisma.answer.deleteMany();
  await prisma.question.deleteMany();
  await prisma.reviewVote.deleteMany();
  await prisma.review.deleteMany();
  await prisma.orderEvent.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.orderSequence.deleteMany();
  await prisma.promo.deleteMany();
  await prisma.favorite.deleteMany();
  await prisma.cartItem.deleteMany();
  await prisma.cart.deleteMany();
  await prisma.address.deleteMany();
  await prisma.otpCode.deleteMany();
  await prisma.session.deleteMany();
  await prisma.account.deleteMany();
  await prisma.verificationToken.deleteMany();
  await prisma.user.deleteMany();
  await prisma.productAttribute.deleteMany();
  await prisma.variantImage.deleteMany();
  await prisma.productVariant.deleteMany();
  await prisma.productImageTranslation.deleteMany();
  await prisma.productImage.deleteMany();
  await prisma.productTranslation.deleteMany();
  await prisma.product.deleteMany();
  await prisma.attributeValueTranslation.deleteMany();
  await prisma.attributeValue.deleteMany();
  await prisma.attributeTranslation.deleteMany();
  await prisma.attribute.deleteMany();
  await prisma.bannerTranslation.deleteMany();
  await prisma.banner.deleteMany();
  await prisma.pickupPointTranslation.deleteMany();
  await prisma.pickupPoint.deleteMany();
  await prisma.sellerTranslation.deleteMany();
  await prisma.seller.deleteMany();
  await prisma.brandTranslation.deleteMany();
  await prisma.brand.deleteMany();
  await prisma.categoryTranslation.deleteMany();
  // The category self-relation uses NO ACTION, so delete leaves first. The leaf
  // set is computed in JS because MariaDB rejects a relation filter inside DELETE.
  for (let guard = 0; guard < 5; guard += 1) {
    const rows = await prisma.category.findMany({ select: { id: true, parentId: true } });
    if (rows.length === 0) break;
    const parents = new Set(rows.map((row) => row.parentId));
    const leaves = rows.filter((row) => !parents.has(row.id)).map((row) => row.id);
    await prisma.category.deleteMany({ where: { id: { in: leaves } } });
  }
  await prisma.setting.deleteMany();
  // LocaleCurrency → Currency is RESTRICT: mapping first.
  await prisma.localeCurrency.deleteMany();
  await prisma.currency.deleteMany();
  await prisma.storeProfileTranslation.deleteMany();
  await prisma.storeProfile.deleteMany();
  log("wiped existing data");
}

/**
 * Admin uploads (public/uploads/{products,categories,brands,banners}) belong
 * to rows that the wipe just deleted; remove them so they do not pile up.
 * Only the pipeline's own folders are touched.
 */
async function removeUploadedFiles(): Promise<void> {
  const storage = new LocalStorage();
  for (const directory of Object.values(UPLOAD_DIRECTORY)) await storage.removePrefix(directory);
  log(`removed uploaded files under ${storage.root}`);
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

interface SeedUsers {
  /** Reviewer user ids per locale (their display names come from the locale dictionary). */
  reviewersByLocale: Record<LocaleCode, number[]>;
  /** Demo seller account that answers questions. */
  sellerUserId: number;
  /** Account that guest-submitted reviews/questions are attached to. */
  guestUserId: number;
  /** Email → id for every seeded user. */
  idsByEmail: Map<string, number>;
}

/**
 * Demo accounts (src/config/demo-accounts.ts, verified email + phone so the
 * OTP sign-in finds them), the guest account and the per-locale reviewers.
 */
async function seedUsers(dicts: Dictionaries): Promise<SeedUsers> {
  const accountsSince = new Date(BASE_DATE - 140 * DAY_MS);
  for (const account of DEMO_ACCOUNTS) {
    // The sign-in code looks users up by the normalised identifier.
    if (normalizeEmail(account.email) !== account.email || normalizePhone(account.phone) !== account.phone) {
      throw new Error(`Demo account ${account.email} / ${account.phone} is not in normal form`);
    }
  }
  await prisma.user.createMany({
    data: [
      ...DEMO_ACCOUNTS.map((account, index) => {
        const createdAt = new Date(accountsSince.getTime() + index * DAY_MS);
        return {
          email: account.email,
          emailVerified: createdAt,
          phone: account.phone,
          phoneVerified: createdAt,
          name: account.name,
          role: account.role,
          preferredLocale: toDbLocale(account.preferredLocale),
          createdAt,
          updatedAt: createdAt,
        };
      }),
      { email: GUEST_EMAIL, name: null, role: "CUSTOMER" as const, preferredLocale: null },
      ...LOCALE_CODES.flatMap((locale) =>
        dicts[locale].reviews.names.map((name, index) => ({
          email: `reviewer-${locale.toLowerCase()}-${index + 1}@example.com`,
          name,
          role: "CUSTOMER" as const,
          preferredLocale: toDbLocale(locale),
        })),
      ),
    ],
  });
  const users = await prisma.user.findMany({ select: { id: true, email: true } });
  const idsByEmail = new Map(users.flatMap((user) => (user.email ? [[user.email, user.id] as const] : [])));
  const reviewersByLocale = Object.fromEntries(
    LOCALE_CODES.map((locale) => [
      locale,
      users.filter((user) => user.email?.startsWith(`reviewer-${locale.toLowerCase()}-`)).map((user) => user.id),
    ]),
  ) as Record<LocaleCode, number[]>;
  const sellerUserId = idsByEmail.get("seller@example.com");
  const guestUserId = idsByEmail.get(GUEST_EMAIL);
  if (!sellerUserId || !guestUserId) throw new Error("Demo seller/guest users missing");
  log(`users: ${users.length} (${DEMO_ACCOUNTS.length} demo accounts)`);
  return { reviewersByLocale, sellerUserId, guestUserId, idsByEmail };
}

// ---------------------------------------------------------------------------
// Attributes
// ---------------------------------------------------------------------------

interface AttributeIds {
  attributes: Record<AttributeKey, number>;
  /** `${attributeKey}:${valueKey}` → AttributeValue.id */
  values: Map<string, number>;
}

interface ValueDef {
  key: string;
  colorHex?: string;
  label: (dict: SeedDictionary) => string;
}

/** Value lists per attribute; labels are resolved per locale from the dictionary. */
function attributeValues(attribute: AttributeKey): ValueDef[] {
  switch (attribute) {
    case "color":
      return COLORS.map((c) => ({ key: c.key, colorHex: c.hex, label: (d) => d.colors[c.key].name }));
    case "size":
      return [
        ...LETTER_SIZES.map((key) => ({ key, label: () => key.toUpperCase() })),
        ...SHOE_SIZES.map((size) => ({ key: `eu-${size}`, label: () => String(size) })),
        { key: ONE_SIZE, label: (d) => d.sizes[ONE_SIZE] },
      ];
    case "material":
      return MATERIAL_KEYS.map((key) => ({ key, label: (d) => d.materials[key] }));
    case "season":
      return SEASON_KEYS.map((key) => ({ key, label: (d) => d.attributeValues.season[key] }));
    case "fit":
      return FIT_KEYS.map((key) => ({ key, label: (d) => d.attributeValues.fit[key] }));
    case "storage":
      return STORAGE_VALUES.map((v) => ({ key: v.key, label: (d) => fill(d.units[v.unit], { n: v.n }) }));
    case "ram":
      return RAM_VALUES.map((v) => ({ key: v.key, label: (d) => fill(d.units.gb, { n: v.n }) }));
    case "screen-size":
      return SCREEN_VALUES.map((v) => ({ key: v.key, label: (d) => fill(d.units.inch, { n: v.n }) }));
    case "battery":
      return BATTERY_VALUES.map((v) => ({ key: v.key, label: (d) => fill(d.units.mah, { n: v.n }) }));
    case "connectivity":
      return CONNECTIVITY_KEYS.map((key) => ({ key, label: (d) => d.attributeValues.connectivity[key] }));
  }
}

async function seedAttributes(dicts: Dictionaries): Promise<AttributeIds> {
  const ids = { attributes: {} as Record<AttributeKey, number>, values: new Map<string, number>() };

  for (const [index, attribute] of ATTRIBUTES.entries()) {
    const values = attributeValues(attribute.key);
    const created = await prisma.attribute.create({
      data: {
        key: attribute.key,
        type: attribute.type,
        filterable: attribute.filterable,
        sortOrder: index,
        translations: {
          create: LOCALE_CODES.map((locale) => ({
            locale: toDbLocale(locale),
            name: dicts[locale].attributes[attribute.key],
          })),
        },
        values: {
          create: values.map((value, sortOrder) => ({
            key: value.key,
            colorHex: value.colorHex ?? null,
            sortOrder,
            translations: {
              create: LOCALE_CODES.map((locale) => ({
                locale: toDbLocale(locale),
                value: value.label(dicts[locale]),
              })),
            },
          })),
        },
      },
      include: { values: true },
    });
    ids.attributes[attribute.key] = created.id;
    for (const value of created.values) ids.values.set(`${attribute.key}:${value.key}`, value.id);
  }
  log(`attributes: ${ATTRIBUTES.length} (${ids.values.size} values)`);
  return ids;
}

// ---------------------------------------------------------------------------
// Brands and sellers
// ---------------------------------------------------------------------------

async function seedBrands(dicts: Dictionaries): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const brand of BRANDS) {
    const created = await prisma.brand.create({
      data: {
        slug: brand.key,
        logoUrl: productImageUrl(`brand-${brand.key}`, 240, 240),
        translations: {
          create: LOCALE_CODES.map((locale) => ({
            locale: toDbLocale(locale),
            name: brand.name,
            description: dicts[locale].brands[brand.key].description,
          })),
        },
      },
    });
    ids.set(brand.key, created.id);
  }
  log(`brands: ${ids.size}`);
  return ids;
}

async function seedSellers(dicts: Dictionaries): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const seller of SELLERS) {
    const created = await prisma.seller.create({
      data: {
        rating: money(seller.rating),
        reviewsCount: seller.reviewsCount,
        isVerified: seller.isVerified,
        logoUrl: productImageUrl(`seller-${seller.key}`, 240, 240),
        translations: {
          create: LOCALE_CODES.map((locale) => ({
            locale: toDbLocale(locale),
            name: dicts[locale].sellers[seller.key].name,
            about: dicts[locale].sellers[seller.key].about,
          })),
        },
      },
    });
    ids.set(seller.key, created.id);
  }
  log(`sellers: ${ids.size}`);
  return ids;
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

interface CategoryIndex {
  ids: Map<string, number>;
  /** category key → top-level key */
  roots: Map<string, string>;
}

async function seedCategories(dicts: Dictionaries): Promise<CategoryIndex> {
  const index: CategoryIndex = { ids: new Map(), roots: new Map() };

  const create = async (
    def: CategoryDef,
    parentId: number | null,
    parentSlugs: Partial<Record<LocaleCode, string>>,
    rootKey: string,
    sortOrder: number,
    depth: number,
  ): Promise<void> => {
    if (depth > 2) throw new Error(`Category ${def.key} exceeds 3 levels`);
    const slugs: Partial<Record<LocaleCode, string>> = {};
    const translations = LOCALE_CODES.map((locale) => {
      const entry = dicts[locale].categories[def.key];
      if (!entry) throw new Error(`${locale}: missing category ${def.key}`);
      const parentSlug = parentSlugs[locale];
      const slug = parentSlug ? `${parentSlug}-${entry.slug}` : entry.slug;
      slugs[locale] = slug;
      const templates = dicts[locale].templates;
      return {
        locale: toDbLocale(locale),
        name: entry.name,
        slug,
        // No store name: the storefront's title template appends "| {storeName}".
        metaTitle: fill(templates.categoryMetaTitle, { name: entry.name }),
        metaDescription: fill(templates.categoryMetaDescription, { name: entry.name }),
      };
    });

    const created = await prisma.category.create({
      data: {
        parentId,
        iconKey: def.iconKey ?? null,
        imageUrl: productImageUrl(`cat-${def.key}`, 600, 400),
        sortOrder,
        translations: { create: translations },
      },
    });
    index.ids.set(def.key, created.id);
    index.roots.set(def.key, rootKey);

    for (const [childIndex, child] of (def.children ?? []).entries()) {
      await create(child, created.id, slugs, rootKey, childIndex, depth + 1);
    }
  };

  for (const [rootIndex, root] of CATEGORY_TREE.entries()) {
    await create(root, null, {}, root.key, rootIndex, 0);
  }
  log(`categories: ${index.ids.size}`);
  return index;
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

interface VariantSpec {
  colorKey: ColorKey | null;
  /** Second variant axis: letter/shoe/one size for clothing, storage tier for electronics. */
  sizeKey: string | null;
  storageKey: StorageKey | null;
  priceFactor: number;
}

interface ProductSpec {
  /** Database id, set once the product is inserted. */
  id?: number;
  number: number;
  sku: string;
  type: ProductTypeDef;
  brandKey: string;
  brandName: string;
  sellerKey: string;
  primaryColor: ColorKey | null;
  material: string | null;
  season: string | null;
  fit: string | null;
  /** Storage tier used in the listing title (smallest offered). */
  primaryStorage: StorageKey | null;
  ram: string | null;
  screen: string | null;
  battery: string | null;
  connectivity: string[];
  basePrice: number;
  salePrice: number;
  discountPercent: number | null;
  rating: number;
  reviewsCount: number;
  soldCount: number;
  deliveryDays: number;
  createdAt: Date;
  imageCount: number;
  variants: VariantSpec[];
}

function contiguousRun<T>(items: readonly T[], length: number, rng: Rng): T[] {
  const start = rng.int(0, Math.max(0, items.length - length));
  return items.slice(start, start + length);
}

const storageFactor = (key: StorageKey): number =>
  STORAGE_VALUES.find((v) => v.key === key)?.priceFactor ?? 1;

/** 1 product per type, then round-robin until the root's target count is reached. */
function allocate(types: ProductTypeDef[], target: number): Map<string, number> {
  const counts = new Map(types.map((t) => [t.key, 1]));
  let total = types.length;
  for (let i = 0; total < target; i = (i + 1) % types.length) {
    const key = types[i].key;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    total += 1;
  }
  return counts;
}

function buildVariants(type: ProductTypeDef, colors: readonly ColorKey[], rng: Rng): VariantSpec[] {
  const variants: VariantSpec[] = [];
  const twoColors = rng.chance(0.4);
  switch (type.axes) {
    case "color-size":
    case "color-shoe-size": {
      const pool: readonly string[] = type.axes === "color-shoe-size" ? SHOE_SIZES.map((s) => `eu-${s}`) : LETTER_SIZES;
      const sizes = contiguousRun(pool, twoColors ? 2 : rng.int(2, 4), rng);
      for (const colorKey of colors.slice(0, twoColors ? 2 : 1)) {
        for (const sizeKey of sizes) variants.push({ colorKey, sizeKey, storageKey: null, priceFactor: 1 });
      }
      break;
    }
    case "color-one-size":
    case "color-only": {
      for (const colorKey of colors.slice(0, rng.int(2, 4))) {
        variants.push({ colorKey, sizeKey: type.axes === "color-one-size" ? ONE_SIZE : null, storageKey: null, priceFactor: 1 });
      }
      break;
    }
    case "color-storage":
    case "storage-only": {
      const pool = type.specs?.storage ?? [];
      const storages = contiguousRun(pool, Math.min(pool.length, type.axes === "storage-only" ? rng.int(2, 4) : 2), rng);
      const base = storageFactor(storages[0]);
      const colorList = type.axes === "storage-only" ? [null] : colors.slice(0, twoColors ? 2 : 1);
      for (const colorKey of colorList) {
        for (const storageKey of storages) {
          variants.push({ colorKey, sizeKey: null, storageKey, priceFactor: storageFactor(storageKey) / base });
        }
      }
      break;
    }
  }
  return variants;
}

function buildProductSpecs(categories: CategoryIndex): ProductSpec[] {
  const rng = createRng(SEED_RNG_SEED);
  const specs: ProductSpec[] = [];

  const byRoot = new Map<string, ProductTypeDef[]>();
  for (const type of PRODUCT_TYPES) {
    const rootKey = categories.roots.get(type.category);
    if (!rootKey) throw new Error(`Unknown category ${type.category} for product type ${type.key}`);
    byRoot.set(rootKey, [...(byRoot.get(rootKey) ?? []), type]);
  }

  let number = 0;
  for (const [rootKey, types] of byRoot) {
    const target = PRODUCT_TARGETS[rootKey];
    if (target === undefined) throw new Error(`No product target for root category ${rootKey}`);
    const counts = allocate(types, target);
    const sellerPool = SELLER_POOL_BY_ROOT[rootKey] ?? ["bazaar-direct"];

    for (const type of types) {
      const colorPool: readonly ColorKey[] = type.colors ?? COLORS.map((c) => c.key);
      for (let i = 0; i < (counts.get(type.key) ?? 0); i += 1) {
        number += 1;
        const brandKey = type.brands[i % type.brands.length];
        const brand = BRANDS.find((b) => b.key === brandKey);
        if (!brand) throw new Error(`Unknown brand ${brandKey}`);
        const colors = type.axes === "storage-only" ? [] : rng.shuffle(colorPool);
        const variants = buildVariants(type, colors, rng);
        const basePrice = rng.int(type.price[0], type.price[1]) - 0.01;
        const discountPercent = rng.chance(0.4) ? rng.pick([10, 15, 20, 25, 30, 40, 50]) : null;
        const salePrice = discountPercent ? round2(basePrice * (1 - discountPercent / 100)) : basePrice;
        const specsDef = type.specs ?? {};
        const connectivityPool = specsDef.connectivity ?? [];

        specs.push({
          number,
          sku: `${type.key.replace(/-/g, "").toUpperCase().slice(0, 8)}-${String(number).padStart(4, "0")}`,
          type,
          brandKey,
          brandName: brand.name,
          sellerKey: sellerPool[number % sellerPool.length],
          primaryColor: colors[0] ?? null,
          material: type.materials?.length ? rng.pick(type.materials) : null,
          season: type.season ? rng.pick(SEASON_KEYS) : null,
          fit: type.fit ? rng.pick(FIT_KEYS) : null,
          primaryStorage: variants.find((v) => v.storageKey)?.storageKey ?? null,
          ram: specsDef.ram?.length ? rng.pick(specsDef.ram) : null,
          screen: specsDef.screen?.length ? rng.pick(specsDef.screen) : null,
          battery: specsDef.battery?.length ? rng.pick(specsDef.battery) : null,
          connectivity: connectivityPool.length ? rng.sample(connectivityPool, rng.int(1, Math.min(3, connectivityPool.length))) : [],
          basePrice,
          salePrice,
          discountPercent,
          rating: rng.int(35, 50) / 10,
          reviewsCount: Math.floor(rng.next() ** 2 * 2500),
          soldCount: Math.floor(rng.next() ** 2 * 60000),
          deliveryDays: rng.int(1, 7),
          createdAt: new Date(BASE_DATE - rng.int(0, 180) * DAY_MS),
          imageCount: rng.int(3, 5),
          variants,
        });
      }
    }
  }
  return specs;
}

function storageLabel(dict: SeedDictionary, key: StorageKey): string {
  const value = STORAGE_VALUES.find((v) => v.key === key);
  return value ? fill(dict.units[value.unit], { n: value.n }) : key;
}

function productTranslations(spec: ProductSpec, dicts: Dictionaries) {
  return LOCALE_CODES.map((locale) => {
    const d = dicts[locale];
    const t = d.templates;
    const type = d.productTypes[spec.type.key];
    const color = spec.primaryColor ? d.colors[spec.primaryColor] : null;
    const material = spec.material ? d.materials[spec.material] : "";
    const storage = spec.primaryStorage ? storageLabel(d, spec.primaryStorage) : "";
    const base = { brand: spec.brandName, type: type.name, color: color?.name ?? "", material, storage };

    const nameTemplate = storage && color ? t.productNameWithStorage : color ? t.productName : t.productNameNoColor;
    const name = fill(nameTemplate, base);
    const colorPart = color ? fill(t.colorPart, base) : "";
    const materialPart = material ? fill(t.materialPart, base) : "";
    const storagePart = storage ? fill(t.storagePart, base) : "";
    const shortDescription = fill(t.shortDescription, { ...base, colorPart, materialPart, storagePart });
    const materialSentence = material ? fill(t.materialSentence, base) : "";
    const description = fill(t.description, { ...base, materialSentence });
    const slug = [spec.brandKey, type.slug, color?.slug, String(spec.number)].filter(Boolean).join("-");

    return {
      locale: toDbLocale(locale),
      name,
      slug,
      shortDescription,
      description,
      // The name never contains the brand (cards render "Brand / Name"); the SEO title adds it back.
      // No store name: the storefront's title template appends "| {storeName}".
      metaTitle: fill(t.productMetaTitle, { brand: spec.brandName, name }),
      metaDescription: fill(t.productMetaDescription, { shortDescription }),
    };
  });
}

async function seedProducts(
  dicts: Dictionaries,
  categories: CategoryIndex,
  brands: Map<string, number>,
  sellers: Map<string, number>,
  attrs: AttributeIds,
): Promise<ProductSpec[]> {
  const specs = buildProductSpecs(categories);
  const valueId = (attrKey: AttributeKey, valueKey: string): number => {
    const id = attrs.values.get(`${attrKey}:${valueKey}`);
    if (!id) throw new Error(`Unknown attribute value ${attrKey}:${valueKey}`);
    return id;
  };
  const unique = <T>(items: (T | null)[]): T[] => [...new Set(items.filter((item): item is T => item !== null))];

  for (const spec of specs) {
    const categoryId = categories.ids.get(spec.type.category);
    const sellerId = sellers.get(spec.sellerKey);
    const brandId = brands.get(spec.brandKey);
    if (!categoryId || !sellerId || !brandId) throw new Error(`Unresolved references for ${spec.sku}`);

    const attributeRows: { attributeId: number; valueId: number }[] = [];
    const add = (attrKey: AttributeKey, valueKeys: string[]) => {
      for (const key of valueKeys) attributeRows.push({ attributeId: attrs.attributes[attrKey], valueId: valueId(attrKey, key) });
    };
    add("color", unique(spec.variants.map((v) => v.colorKey)));
    add("size", unique(spec.variants.map((v) => v.sizeKey)));
    add("storage", unique(spec.variants.map((v) => v.storageKey)));
    if (spec.material) add("material", [spec.material]);
    if (spec.season) add("season", [spec.season]);
    if (spec.fit) add("fit", [spec.fit]);
    if (spec.ram) add("ram", [spec.ram]);
    if (spec.screen) add("screen-size", [spec.screen]);
    if (spec.battery) add("battery", [spec.battery]);
    add("connectivity", spec.connectivity);

    const created = await prisma.product.create({
      data: {
        sku: spec.sku,
        brandId,
        sellerId,
        categoryId,
        basePrice: money(spec.basePrice),
        salePrice: money(spec.salePrice),
        discountPercent: spec.discountPercent,
        rating: spec.rating.toFixed(1),
        reviewsCount: spec.reviewsCount,
        soldCount: spec.soldCount,
        deliveryDays: spec.deliveryDays,
        createdAt: spec.createdAt,
        translations: { create: productTranslations(spec, dicts) },
        images: {
          create: Array.from({ length: spec.imageCount }, (_, i) => ({
            url: productImageUrl(`${spec.sku}-${i + 1}`),
            sortOrder: i,
          })),
        },
        variants: {
          create: spec.variants.map((variant, index) => ({
            sku: [spec.sku, variant.colorKey, variant.sizeKey ?? variant.storageKey].filter(Boolean).join("-"),
            price: money(round2(spec.salePrice * variant.priceFactor)),
            stock: spec.soldCount % 7 === 0 ? 0 : 3 + ((spec.number * 7 + index * 13) % 58),
            colorValueId: variant.colorKey ? valueId("color", variant.colorKey) : null,
            // Second axis: size for clothing, storage tier for electronics.
            sizeValueId: variant.sizeKey
              ? valueId("size", variant.sizeKey)
              : variant.storageKey
                ? valueId("storage", variant.storageKey)
                : null,
            images: variant.colorKey
              ? { create: [{ url: productImageUrl(`${spec.sku}-${variant.colorKey}`), sortOrder: 0 }] }
              : undefined,
          })),
        },
        attributes: { create: attributeRows },
      },
    });
    spec.id = created.id;
  }
  log(`products: ${specs.length} (${specs.reduce((n, s) => n + s.variants.length, 0)} variants)`);
  return specs;
}

// ---------------------------------------------------------------------------
// Reviews and Q&A
// ---------------------------------------------------------------------------

/**
 * 3–12 approved reviews per product (ratings skewed to 4–5, text in the
 * review's own locale, 20% with 1–3 photos) and 0–4 question/answer pairs,
 * then Product.rating / reviewsCount recomputed from the reviews.
 */
async function seedReviews(dicts: Dictionaries, specs: ProductSpec[], users: SeedUsers): Promise<void> {
  const rng = createRng(SEED_RNG_SEED + 1);
  const reviews: Prisma.ReviewCreateManyInput[] = [];
  let questionCount = 0;
  let answerCount = 0;

  for (const spec of specs) {
    if (!spec.id) throw new Error(`Product ${spec.sku} was not inserted`);
    const count = rng.int(3, 12);
    for (let i = 0; i < count; i += 1) {
      const locale = rng.pick(LOCALE_CODES);
      const texts = dicts[locale].reviews;
      const roll = rng.next();
      const kind = roll < 0.7 ? "positive" : roll < 0.9 ? "neutral" : "negative";
      const rating = kind === "positive" ? (rng.chance(0.6) ? 5 : 4) : kind === "neutral" ? 3 : rng.chance(0.5) ? 2 : 1;
      const photoCount = rng.chance(0.2) ? rng.int(1, 3) : 0;
      const createdAt = new Date(Math.min(BASE_DATE, spec.createdAt.getTime() + rng.int(1, 150) * DAY_MS));
      reviews.push({
        productId: spec.id,
        userId: rng.pick(users.reviewersByLocale[locale]),
        rating,
        text: rng.pick(texts[kind]),
        photos: photoCount
          ? Array.from({ length: photoCount }, (_, k) => productImageUrl(`review-${spec.sku}-${i}-${k}`, 600, 800))
          : undefined,
        locale: toDbLocale(locale),
        isApproved: true,
        helpfulCount: Math.floor(rng.next() ** 2 * 60),
        createdAt,
        moderatedAt: moderatedAfter(createdAt),
      });
    }

    const questions = rng.int(0, 4);
    for (let q = 0; q < questions; q += 1) {
      const locale = rng.pick(LOCALE_CODES);
      const texts = dicts[locale].reviews;
      const index = rng.int(0, texts.questions.length - 1);
      const askedAt = new Date(Math.min(BASE_DATE, spec.createdAt.getTime() + rng.int(1, 120) * DAY_MS));
      const answered = rng.chance(0.85);
      await prisma.question.create({
        data: {
          productId: spec.id,
          userId: rng.pick(users.reviewersByLocale[locale]),
          text: texts.questions[index],
          isApproved: true,
          moderatedAt: moderatedAfter(askedAt),
          locale: toDbLocale(locale),
          createdAt: askedAt,
          answers: answered
            ? {
                create: {
                  userId: users.sellerUserId,
                  text: texts.answers[index],
                  // Written by the demo seller account on behalf of the store (shown with a store badge).
                  isOfficial: true,
                  createdAt: new Date(Math.min(BASE_DATE, askedAt.getTime() + rng.int(0, 3) * DAY_MS)),
                },
              }
            : undefined,
        },
      });
      questionCount += 1;
      if (answered) answerCount += 1;
    }
  }

  await prisma.review.createMany({ data: reviews });
  log(`reviews: ${reviews.length} (${reviews.filter((r) => r.photos).length} with photos), questions: ${questionCount} (${answerCount} answered)`);
}

/**
 * Product.rating / reviewsCount from APPROVED reviews only (pending reviews
 * do not count until a moderator approves them). Runs after every review
 * source (catalog reviewers and demo shoppers) has been inserted.
 */
async function recomputeProductRatings(): Promise<void> {
  const stats = await prisma.review.groupBy({
    by: ["productId"],
    where: { isApproved: true },
    _avg: { rating: true },
    _count: { _all: true },
  });
  const rated = new Set(stats.map((stat) => stat.productId));
  for (const stat of stats) {
    await prisma.product.update({
      where: { id: stat.productId },
      data: { rating: (Math.round((stat._avg.rating ?? 0) * 10) / 10).toFixed(1), reviewsCount: stat._count._all },
    });
  }
  const unrated = (await prisma.product.findMany({ select: { id: true } })).map((p) => p.id).filter((id) => !rated.has(id));
  if (unrated.length > 0) await prisma.product.updateMany({ where: { id: { in: unrated } }, data: { rating: "0.0", reviewsCount: 0 } });
  log(`product ratings recomputed from approved reviews (${stats.length} products)`);
}

// ---------------------------------------------------------------------------
// Banners and pickup points
// ---------------------------------------------------------------------------

interface BannerPlan {
  key: BannerKey;
  category: string;
  /** Schedule: start this many days before BASE_DATE (null = no start date) and an optional end. */
  startsDaysAgo: number | null;
  endsAt: string | null;
}

/** Artwork size per slot: hero 1600×500, slim strip background 1600×120, sidebar card 600×450 (4:3). */
const BANNER_SLOTS = [
  { position: "hero", size: "1600/500", banners: BANNERS.map((b): BannerPlan => ({ ...b, startsDaysAgo: null, endsAt: null })) },
  { position: "strip", size: "1600/120", banners: STRIP_BANNERS.map((b): BannerPlan => ({ ...b })) },
  { position: "sidebar", size: "600/450", banners: SIDEBAR_BANNERS.map((b): BannerPlan => ({ ...b, startsDaysAgo: null, endsAt: null })) },
] as const;

async function seedBanners(dicts: Dictionaries, categories: CategoryIndex): Promise<Map<BannerKey, number>> {
  const ids = new Map<BannerKey, number>();
  const counts: string[] = [];
  for (const slot of BANNER_SLOTS) {
    for (const [index, banner] of slot.banners.entries()) {
      const categoryId = categories.ids.get(banner.category);
      if (!categoryId) throw new Error(`Banner ${banner.key} links to unknown category ${banner.category}`);
      const created = await prisma.banner.create({
        data: {
          position: slot.position,
          // Locale-neutral target; the UI resolves /c/{id} to the localized category slug.
          linkUrl: `/c/${categoryId}`,
          sortOrder: index,
          isActive: true,
          startsAt: banner.startsDaysAgo === null ? null : new Date(BASE_DATE - banner.startsDaysAgo * DAY_MS),
          endsAt: banner.endsAt === null ? null : new Date(banner.endsAt),
          translations: {
            create: LOCALE_CODES.map((locale) => ({
              locale: toDbLocale(locale),
              // Artwork may differ per language, hence a locale-specific seed.
              imageUrl: `${IMAGE_BASE}/banner-${banner.key}-${locale}/${slot.size}`,
              title: dicts[locale].banners[banner.key].title,
              subtitle: dicts[locale].banners[banner.key].subtitle,
            })),
          },
        },
      });
      ids.set(banner.key, created.id);
    }
    counts.push(`${slot.banners.length} ${slot.position}`);
  }
  log(`banners: ${counts.join(", ")}`);
  return ids;
}

async function seedPickupPoints(dicts: Dictionaries): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const point of PICKUP_POINTS) {
    const created = await prisma.pickupPoint.create({
      data: {
        lat: new Prisma.Decimal(point.lat),
        lng: new Prisma.Decimal(point.lng),
        translations: {
          create: LOCALE_CODES.map((locale) => ({
            locale: toDbLocale(locale),
            ...dicts[locale].pickupPoints[point.key],
          })),
        },
      },
    });
    ids.set(point.key, created.id);
  }
  log(`pickup points: ${PICKUP_POINTS.length}`);
  return ids;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const dicts = loadDictionaries();
  log(`dictionaries: ${LOCALE_CODES.join(", ")}`);

  await wipe();
  await removeUploadedFiles();
  const users = await seedUsers(dicts);
  const attrs = await seedAttributes(dicts);
  const brands = await seedBrands(dicts);
  const sellers = await seedSellers(dicts);
  const categories = await seedCategories(dicts);
  const specs = await seedProducts(dicts, categories, brands, sellers, attrs);
  await seedReviews(dicts, specs, users);
  const bannerIds = await seedBanners(dicts, categories);
  const pickupPointIds = await seedPickupPoints(dicts);
  const store = await seedStoreData(BASE_DATE);
  log(
    `store: ${store.currencies} currencies (${store.currencyData.currencies.map((c) => `${c.code} ${c.rate}`).join(", ")}), ` +
      `${store.mappings} locale mappings, store profile ${store.storeProfileId}`,
  );
  const shoppers = await seedShopperData({
    dicts,
    baseDate: BASE_DATE,
    categoryIds: categories.ids,
    categoryRoots: categories.roots,
    pickupPointIds,
    userIdsByEmail: users.idsByEmail,
    currencyData: store.currencyData,
  });
  log(
    `shoppers: ${shoppers.promos} promos, ${shoppers.addresses} addresses, ${shoppers.orders} orders ` +
      `(${shoppers.orderItems} items, ${shoppers.orderEvents} events), cart ${shoppers.cartItems} lines, ` +
      `${shoppers.favorites} favorites, ${shoppers.reviews} reviews (${shoppers.pendingReviews} pending)`,
  );
  const admin = await seedAdminData({
    dicts,
    baseDate: BASE_DATE,
    reviewersByLocale: users.reviewersByLocale,
    categoryIds: categories.ids,
    brandIds: brands,
    sellerIds: sellers,
    attributeIds: attrs.attributes,
    attributeValueIds: attrs.values,
    bannerIds,
    pickupPointIds,
    storeProfileId: store.storeProfileId,
  });
  log(
    `admin: seller@example.com → seller ${admin.linkedSellerId} (${admin.linkedSellerProducts} products), ` +
      `moderation queue ${admin.pendingReviews} reviews + ${admin.pendingQuestions} questions, ` +
      `${admin.needsReview} translations need review (+${admin.imageAltRows} image alt rows), ` +
      `${admin.missingTranslations.length} left missing (${admin.missingTranslations.join(", ")}), ${admin.settings} settings`,
  );
  await recomputeProductRatings();

  const perRoot = new Map<string, number>();
  for (const spec of specs) {
    const root = categories.roots.get(spec.type.category) ?? "?";
    perRoot.set(root, (perRoot.get(root) ?? 0) + 1);
  }
  log(`products per root: ${[...perRoot].map(([k, v]) => `${k}=${v}`).join(", ")}`);
}

async function run(): Promise<void> {
  const started = Date.now();
  try {
    await main();
    log(`done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  } catch (error) {
    console.error("[seed] failed:", error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void run();
