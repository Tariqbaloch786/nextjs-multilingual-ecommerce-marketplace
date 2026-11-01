/**
 * Locale-independent catalog definitions for the demo seed (Phase 1.1 taxonomy:
 * Clothing + Electronics) plus the demo shopper plan (promo codes, saved
 * addresses, historical orders, cart and favorites; inserted by
 * prisma/seed/shoppers.ts). All shopper-facing text comes from
 * prisma/seed/i18n/<locale>.json; the keys below are the join points.
 */

export const SEED_RNG_SEED = 20261031;
/** Products per top-level category. */
export const PRODUCT_TARGETS: Record<string, number> = { clothing: 80, electronics: 70 };
export const IMAGE_BASE = "https://picsum.photos/seed";

export const productImageUrl = (seed: string, width = 800, height = 1067) =>
  `${IMAGE_BASE}/${seed}/${width}/${height}`;

// ---------------------------------------------------------------------------
// Attribute values (keys must exist in the dictionaries where noted)
// ---------------------------------------------------------------------------

export const COLORS = [
  { key: "black", hex: "#111111" },
  { key: "white", hex: "#FFFFFF" },
  { key: "red", hex: "#D32F2F" },
  { key: "blue", hex: "#1E88E5" },
  { key: "navy", hex: "#1A237E" },
  { key: "green", hex: "#2E7D32" },
  { key: "beige", hex: "#D7CCC8" },
  { key: "grey", hex: "#9E9E9E" },
  { key: "pink", hex: "#EC407A" },
  { key: "yellow", hex: "#FDD835" },
  { key: "brown", hex: "#6D4C41" },
  { key: "purple", hex: "#7E57C2" },
] as const;
export type ColorKey = (typeof COLORS)[number]["key"];

/** Value text is the uppercase key; no translation needed. */
export const LETTER_SIZES = ["xs", "s", "m", "l", "xl", "xxl"] as const;
/** EU shoe sizes; value text is the number. */
export const SHOE_SIZES = [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46] as const;
/** Translated through dictionary.sizes. */
export const ONE_SIZE = "one-size";

/** dictionary.materials */
export const MATERIAL_KEYS = [
  "cotton",
  "polyester",
  "linen",
  "wool",
  "silk",
  "denim",
  "leather",
  "nylon",
  "viscose",
  "elastane",
  "canvas",
] as const;
export type MaterialKey = (typeof MATERIAL_KEYS)[number];

/** dictionary.attributeValues.season / .fit / .connectivity */
export const SEASON_KEYS = ["spring-summer", "autumn-winter", "all-season"] as const;
export const FIT_KEYS = ["regular", "slim", "relaxed", "oversized"] as const;
export const CONNECTIVITY_KEYS = ["bluetooth", "wifi", "usb-c", "5g", "nfc", "hdmi"] as const;
export type ConnectivityKey = (typeof CONNECTIVITY_KEYS)[number];

/** Labels are built from dictionary.units ({n} GB / {n} TB). */
export const STORAGE_VALUES = [
  { key: "64gb", n: "64", unit: "gb", priceFactor: 1 },
  { key: "128gb", n: "128", unit: "gb", priceFactor: 1.12 },
  { key: "256gb", n: "256", unit: "gb", priceFactor: 1.3 },
  { key: "512gb", n: "512", unit: "gb", priceFactor: 1.55 },
  { key: "1tb", n: "1", unit: "tb", priceFactor: 1.9 },
  { key: "2tb", n: "2", unit: "tb", priceFactor: 2.4 },
] as const;
export type StorageKey = (typeof STORAGE_VALUES)[number]["key"];

export const RAM_VALUES = [
  { key: "4gb", n: "4" },
  { key: "6gb", n: "6" },
  { key: "8gb", n: "8" },
  { key: "12gb", n: "12" },
  { key: "16gb", n: "16" },
  { key: "32gb", n: "32" },
] as const;
export type RamKey = (typeof RAM_VALUES)[number]["key"];

export const SCREEN_VALUES = [
  { key: "6-1in", n: "6.1" },
  { key: "6-7in", n: "6.7" },
  { key: "10-9in", n: "10.9" },
  { key: "13-3in", n: "13.3" },
  { key: "15-6in", n: "15.6" },
  { key: "24in", n: "24" },
  { key: "27in", n: "27" },
  { key: "32in", n: "32" },
  { key: "43in", n: "43" },
  { key: "55in", n: "55" },
  { key: "65in", n: "65" },
] as const;
export type ScreenKey = (typeof SCREEN_VALUES)[number]["key"];

export const BATTERY_VALUES = [
  { key: "3000mah", n: "3000" },
  { key: "4500mah", n: "4500" },
  { key: "5000mah", n: "5000" },
  { key: "8000mah", n: "8000" },
  { key: "10000mah", n: "10000" },
  { key: "20000mah", n: "20000" },
] as const;
export type BatteryKey = (typeof BATTERY_VALUES)[number]["key"];

/** Attribute definitions; names come from dictionary.attributes[key]. */
export const ATTRIBUTES = [
  { key: "color", type: "color", filterable: true },
  { key: "size", type: "size", filterable: true },
  { key: "material", type: "select", filterable: false },
  { key: "season", type: "select", filterable: false },
  { key: "fit", type: "select", filterable: false },
  { key: "storage", type: "select", filterable: true },
  { key: "ram", type: "select", filterable: true },
  { key: "screen-size", type: "select", filterable: false },
  { key: "battery", type: "select", filterable: false },
  { key: "connectivity", type: "select", filterable: false },
] as const;
export type AttributeKey = (typeof ATTRIBUTES)[number]["key"];

// ---------------------------------------------------------------------------
// Brands, sellers, banners, pickup points, demo shoppers
// ---------------------------------------------------------------------------

/** Fictional brands (no real trademarks), 5 fashion + 5 electronics. Names are not translated. */
export const BRANDS = [
  { key: "nordvik", name: "Nordvik", group: "fashion" },
  { key: "aurelia", name: "Aurelia", group: "fashion" },
  { key: "kestrel", name: "Kestrel", group: "fashion" },
  { key: "brisa", name: "Brisa", group: "fashion" },
  { key: "velora", name: "Velora", group: "fashion" },
  { key: "vireo", name: "Vireo", group: "electronics" },
  { key: "orbita", name: "Orbita", group: "electronics" },
  { key: "terralux", name: "Terralux", group: "electronics" },
  { key: "pulsar", name: "Pulsar", group: "electronics" },
  { key: "lumen", name: "Lumen", group: "electronics" },
] as const;
export type BrandKey = (typeof BRANDS)[number]["key"];

export const SELLERS = [
  { key: "northline", rating: 4.8, reviewsCount: 12840, isVerified: true },
  { key: "bazaar-direct", rating: 4.5, reviewsCount: 48210, isVerified: true },
  { key: "techpoint", rating: 4.6, reviewsCount: 21045, isVerified: true },
  { key: "stylehub", rating: 4.3, reviewsCount: 9870, isVerified: false },
  { key: "gamezone", rating: 4.7, reviewsCount: 7420, isVerified: true },
] as const;
export type SellerKey = (typeof SELLERS)[number]["key"];

/** Seller pool per top-level category key. */
export const SELLER_POOL_BY_ROOT: Record<string, readonly SellerKey[]> = {
  clothing: ["stylehub", "northline", "bazaar-direct"],
  electronics: ["techpoint", "gamezone", "bazaar-direct"],
};

/** Hero banners; `category` is the category key the banner links to. */
export const BANNERS = [
  { key: "autumn-fashion-sale", category: "clothing-women" },
  { key: "new-smartphones", category: "electronics-phones-smartphones" },
  { key: "headphones-sale", category: "electronics-audio-headphones" },
  { key: "back-to-school", category: "clothing-kids-school" },
  { key: "gaming-week", category: "electronics-gaming" },
] as const;

/**
 * Slim promo strip under the header on the home page (rotates when there are
 * several). `startsDaysAgo` / `endsAt` give a banner a schedule window; the
 * start is relative to the seed's BASE_DATE ("started yesterday").
 */
export const STRIP_BANNERS = [
  { key: "strip-autumn-week", category: "clothing", startsDaysAgo: null, endsAt: null },
  { key: "strip-tech-days", category: "electronics", startsDaysAgo: 1, endsAt: "2027-12-31T23:59:59Z" },
] as const;

/** Promo cards in the category page sidebar, below the filters (desktop only). */
export const SIDEBAR_BANNERS = [
  { key: "sidebar-sneakers", category: "clothing-shoes-sneakers" },
  { key: "sidebar-smart-home", category: "electronics-smart-home" },
] as const;

export type BannerKey = (typeof BANNERS)[number]["key"] | (typeof STRIP_BANNERS)[number]["key"] | (typeof SIDEBAR_BANNERS)[number]["key"];

// ---------------------------------------------------------------------------
// Display currencies (Phase 6.1): prices stay in USD; each storefront locale is
// mapped to a currency with a manual rate (units per 1 USD). symbolPosition
// "auto" and no delivery overrides, so fee / threshold are the USD settings
// converted at the rate. Edited in admin Settings → Currencies.
// ---------------------------------------------------------------------------

export const SEED_CURRENCIES = [
  { code: "USD", rate: 1 },
  { code: "BRL", rate: 5.4 },
  { code: "RUB", rate: 92.5 },
  { code: "BDT", rate: 119.5 },
  { code: "EUR", rate: 0.92 },
  { code: "CNY", rate: 7.2 },
] as const;
export type SeedCurrencyCode = (typeof SEED_CURRENCIES)[number]["code"];

/** Storefront locale (URL code) → display currency. */
export const SEED_LOCALE_CURRENCIES = {
  en: "USD",
  "pt-BR": "BRL",
  ru: "RUB",
  bn: "BDT",
  es: "EUR",
  "zh-CN": "CNY",
  de: "EUR",
  fr: "EUR",
} as const satisfies Record<SeedLocale, SeedCurrencyCode>;

export const PICKUP_POINTS = [
  { key: "central", lat: 41.0122, lng: 28.9761 },
  { key: "north-mall", lat: 41.0781, lng: 28.9937 },
  { key: "riverside", lat: 40.9895, lng: 29.0245 },
] as const;

export type PickupPointKey = (typeof PICKUP_POINTS)[number]["key"];

// Demo accounts themselves (email, phone, name, role, locale) live in
// src/config/demo-accounts.ts so the sign-in code can share them.

/** Account that guest-submitted reviews/questions are attached to. */
export const GUEST_EMAIL = "guest@example.com";
/** Demo shopper with order history, addresses, a cart, favorites and reviews (en). */
export const CUSTOMER_EMAIL = "customer@example.com";
/** Second demo shopper (de) with a German order history and review. */
export const KUNDE_EMAIL = "kunde@example.com";

// ---------------------------------------------------------------------------
// Promo codes
// ---------------------------------------------------------------------------

export type PromoTypeKey = "PERCENT" | "FIXED" | "FREE_SHIPPING";

export interface PromoDef {
  /** Stored upper-case; matched case-insensitively at checkout. */
  code: string;
  type: PromoTypeKey;
  /** Percent for PERCENT, amount for FIXED, 0 for FREE_SHIPPING. */
  value: number;
  /** Minimum ELIGIBLE goods total (sale prices). */
  minTotal: number | null;
  usageLimit: number | null;
  /** Category key whose subtree is eligible (null = whole catalog). */
  categoryKey: string | null;
}

/** Validity window shared by every demo promo. */
export const PROMO_STARTS_AT = "2026-01-01T00:00:00Z";
export const PROMO_ENDS_AT = "2027-12-31T23:59:59Z";

export const PROMOS = [
  { code: "WELCOME10", type: "PERCENT", value: 10, minTotal: 20, usageLimit: null, categoryKey: null },
  { code: "FREESHIP", type: "FREE_SHIPPING", value: 0, minTotal: 15, usageLimit: 500, categoryKey: null },
  { code: "ELECTRO15", type: "PERCENT", value: 15, minTotal: 100, usageLimit: 200, categoryKey: "electronics" },
] as const satisfies readonly PromoDef[];
export type PromoCode = (typeof PROMOS)[number]["code"];

// ---------------------------------------------------------------------------
// Demo shopper data: addresses and historical orders
// ---------------------------------------------------------------------------

/**
 * Saved addresses of the demo shoppers. This is user-entered account data
 * (like the account names), not catalog text, so it is not translated: each
 * shopper typed it in their own language. Phones are written the way a person
 * types them and normalised by the seed through addressInputSchema.
 */
export interface DemoAddressDef {
  key: string;
  ownerEmail: string;
  fullName: string;
  phone: string;
  /** ISO 3166-1 alpha-2, one of SUPPORTED_COUNTRIES. */
  country: string;
  city: string;
  street: string;
  building: string;
  apartment?: string;
  postalCode: string;
  comment?: string;
  isDefault: boolean;
}

export const DEMO_ADDRESSES: readonly DemoAddressDef[] = [
  {
    key: "alex-home",
    ownerEmail: CUSTOMER_EMAIL,
    fullName: "Alex Morgan",
    phone: "+1 (555) 010-0003",
    country: "US",
    city: "Springfield",
    street: "Maple Avenue",
    building: "742",
    apartment: "Apt 3B",
    postalCode: "62704",
    comment: "Please ring twice; the doorbell is quiet.",
    isDefault: true,
  },
  {
    key: "alex-office",
    ownerEmail: CUSTOMER_EMAIL,
    fullName: "Alex Morgan",
    phone: "+1 555 010 0103",
    country: "US",
    city: "Chicago",
    street: "West Madison Street",
    building: "200",
    apartment: "Suite 1200",
    postalCode: "60606",
    comment: "Office reception, 12th floor, weekdays 9–5.",
    isDefault: false,
  },
  {
    key: "lena-home",
    ownerEmail: KUNDE_EMAIL,
    fullName: "Lena Fischer",
    phone: "+49 1555 0100004",
    country: "DE",
    city: "Berlin",
    street: "Torstraße",
    building: "112",
    apartment: "Whg. 7",
    postalCode: "10119",
    comment: "Bitte beim Nachbarn abgeben, falls niemand öffnet.",
    isDefault: true,
  },
];

export type DemoOrderStatus = "NEW" | "PAID" | "PACKED" | "SHIPPED" | "DELIVERED" | "CANCELLED";

/** How the seed picks a product for an order line (deterministic PRNG over matching products). */
export interface DemoOrderItemPick {
  root: "clothing" | "electronics";
  /** Inclusive range on the product sale price. */
  minPrice?: number;
  maxPrice?: number;
  quantity: number;
}

export interface DemoOrderDef {
  key: string;
  ownerEmail: string;
  status: DemoOrderStatus;
  delivery: { method: "PICKUP"; pickupPoint: PickupPointKey } | { method: "COURIER"; address: string };
  payment: "CARD" | "CASH_ON_DELIVERY";
  promo?: PromoCode;
  /** Placement time = seed BASE_DATE minus this many days (minus a few PRNG hours). */
  placedDaysAgo: number;
  items: readonly DemoOrderItemPick[];
  /** Products of this order the owner reviews afterwards (indices into items). */
  review?: { approved: readonly number[]; pending?: number };
}

/**
 * Historical orders; numbers 2026-000001… are assigned in placement order.
 * Timelines: card orders are PAID right after placement (mock provider);
 * cash orders skip PAID and are marked paid on delivery; a cancelled card
 * order is refunded.
 */
export const DEMO_ORDERS: readonly DemoOrderDef[] = [
  {
    key: "alex-delivered",
    ownerEmail: CUSTOMER_EMAIL,
    status: "DELIVERED",
    delivery: { method: "PICKUP", pickupPoint: "central" },
    payment: "CARD",
    promo: "WELCOME10",
    placedDaysAgo: 109,
    items: [
      { root: "clothing", minPrice: 15, maxPrice: 90, quantity: 1 },
      { root: "clothing", minPrice: 10, maxPrice: 60, quantity: 2 },
      { root: "clothing", minPrice: 20, maxPrice: 150, quantity: 1 },
    ],
    review: { approved: [0, 1], pending: 2 },
  },
  {
    key: "alex-cancelled",
    ownerEmail: CUSTOMER_EMAIL,
    status: "CANCELLED",
    delivery: { method: "PICKUP", pickupPoint: "north-mall" },
    payment: "CARD",
    placedDaysAgo: 72,
    items: [
      { root: "electronics", minPrice: 20, maxPrice: 120, quantity: 1 },
      { root: "clothing", minPrice: 10, maxPrice: 80, quantity: 1 },
    ],
  },
  {
    key: "alex-shipped",
    ownerEmail: CUSTOMER_EMAIL,
    status: "SHIPPED",
    delivery: { method: "COURIER", address: "alex-home" },
    payment: "CARD",
    placedDaysAgo: 4,
    items: [
      { root: "electronics", minPrice: 150, maxPrice: 900, quantity: 1 },
      { root: "electronics", minPrice: 5, maxPrice: 40, quantity: 2 },
    ],
  },
  {
    key: "alex-packed",
    ownerEmail: CUSTOMER_EMAIL,
    status: "PACKED",
    delivery: { method: "COURIER", address: "alex-office" },
    payment: "CASH_ON_DELIVERY",
    placedDaysAgo: 2,
    items: [
      { root: "clothing", minPrice: 30, maxPrice: 200, quantity: 1 },
      { root: "clothing", minPrice: 10, maxPrice: 50, quantity: 1 },
      { root: "electronics", minPrice: 10, maxPrice: 80, quantity: 1 },
      { root: "clothing", minPrice: 5, maxPrice: 30, quantity: 3 },
    ],
  },
  {
    key: "alex-paid",
    ownerEmail: CUSTOMER_EMAIL,
    status: "PAID",
    delivery: { method: "PICKUP", pickupPoint: "riverside" },
    payment: "CARD",
    placedDaysAgo: 1,
    // A single cheap item, so this order shows a delivery fee.
    items: [{ root: "clothing", minPrice: 5, maxPrice: 35, quantity: 1 }],
  },
  {
    key: "lena-delivered",
    ownerEmail: KUNDE_EMAIL,
    status: "DELIVERED",
    delivery: { method: "COURIER", address: "lena-home" },
    payment: "CASH_ON_DELIVERY",
    placedDaysAgo: 87,
    items: [
      { root: "clothing", minPrice: 30, maxPrice: 200, quantity: 1 },
      { root: "clothing", minPrice: 10, maxPrice: 60, quantity: 1 },
    ],
    review: { approved: [0] },
  },
  {
    key: "lena-shipped",
    ownerEmail: KUNDE_EMAIL,
    status: "SHIPPED",
    delivery: { method: "PICKUP", pickupPoint: "central" },
    payment: "CARD",
    promo: "ELECTRO15",
    placedDaysAgo: 5,
    // One electronics item above the promo minimum plus a clothing item that the promo does not cover.
    items: [
      { root: "electronics", minPrice: 150, maxPrice: 700, quantity: 1 },
      { root: "clothing", minPrice: 10, maxPrice: 60, quantity: 1 },
    ],
  },
  {
    key: "lena-new",
    ownerEmail: KUNDE_EMAIL,
    status: "NEW",
    delivery: { method: "PICKUP", pickupPoint: "north-mall" },
    payment: "CASH_ON_DELIVERY",
    placedDaysAgo: 1,
    items: [
      { root: "electronics", minPrice: 20, maxPrice: 150, quantity: 1 },
      { root: "clothing", minPrice: 10, maxPrice: 70, quantity: 1 },
    ],
  },
];

/** Alex's DB cart (one selected line, one unselected) and favorites; picked by PRNG from these roots. */
export const CUSTOMER_CART: readonly { root: "clothing" | "electronics"; quantity: number; selected: boolean }[] = [
  { root: "electronics", quantity: 1, selected: true },
  { root: "clothing", quantity: 2, selected: false },
];
export const CUSTOMER_FAVORITES: readonly ("clothing" | "electronics")[] = ["clothing", "electronics", "clothing"];

// ---------------------------------------------------------------------------
// Admin demo data (Phase 6): seller account link, moderation queues,
// translation review flags. Inserted by prisma/seed/admin.ts.
// ---------------------------------------------------------------------------

/** Demo SELLER account; the seed links it (User.sellerId) to the seller that owns the most products. */
export const SELLER_EMAIL = "seller@example.com";

/** Which products an item goes on: the linked demo seller's, or the first product of another seller. */
export type SellerScope = "linked" | "other";

/** Locales are URL codes (as in src/config/site.ts). */
type SeedLocale = "en" | "pt-BR" | "ru" | "bn" | "es" | "zh-CN" | "de" | "fr";

/**
 * Reviews awaiting moderation in addition to Alex's own pending review,
 * written by catalog reviewers in `locale`; the text is
 * `reviews.<kind>[textIndex]` of that locale's dictionary (indices mean the
 * same sentence in every locale), on a product in the `category` subtree
 * that fits it. One is
 * on the demo seller's products so the seller's queue is not empty, one is
 * not so seller scoping is visible.
 */
export const PENDING_REVIEWS: readonly {
  scope: SellerScope;
  /** Category key; the product must be in its subtree. */
  category: string;
  locale: SeedLocale;
  kind: "neutral" | "negative";
  textIndex: number;
}[] = [
  // "Arrived with a scratch on the side…" (2★, with a photo)
  { scope: "linked", category: "electronics", locale: "ru", kind: "negative", textIndex: 2 },
  // "Okay for everyday use. Runs a little small…" (3★)
  { scope: "other", category: "clothing-men", locale: "es", kind: "neutral", textIndex: 3 },
];

/** Unanswered questions awaiting moderation: `reviews.questions[textIndex]` of the locale, on a product in the `category` subtree. */
export const PENDING_QUESTIONS: readonly { scope: SellerScope; category: string; locale: SeedLocale; textIndex: number }[] = [
  // "Is the size true to the chart…?"
  { scope: "linked", category: "clothing-women", locale: "en", textIndex: 1 },
  // "Does it come with a warranty…?"
  { scope: "linked", category: "electronics", locale: "de", textIndex: 0 },
  // "How do I care for it so it lasts longer?"
  { scope: "other", category: "clothing-shoes", locale: "zh-CN", textIndex: 7 },
];

/**
 * Translation rows flagged `needsReview` (machine-translated or edited text
 * awaiting a human check on the admin Translations page). Never English —
 * English is the source language. Product rows: the linked seller's first /
 * second product ("linked", nth) or another seller's first product ("other").
 * The productImage entry also creates alt-text rows (ProductImageTranslation)
 * for that product's first image in every locale.
 */
export type NeedsReviewTarget =
  | { entity: "product"; scope: SellerScope; nth: number; locale: SeedLocale }
  | { entity: "productImage"; scope: SellerScope; nth: number; locale: SeedLocale }
  | { entity: "category"; key: string; locale: SeedLocale }
  | { entity: "brand"; key: BrandKey; locale: SeedLocale }
  | { entity: "seller"; key: SellerKey; locale: SeedLocale }
  | { entity: "attribute"; key: AttributeKey; locale: SeedLocale }
  | { entity: "attributeValue"; attribute: AttributeKey; value: string; locale: SeedLocale }
  | { entity: "banner"; key: BannerKey; locale: SeedLocale }
  | { entity: "pickupPoint"; key: PickupPointKey; locale: SeedLocale }
  /** The store name (StoreProfileTranslation): the seed creates the row with STORE_NAME (a copied brand name awaiting review). */
  | { entity: "store"; locale: SeedLocale };

export const NEEDS_REVIEW: readonly NeedsReviewTarget[] = [
  { entity: "product", scope: "linked", nth: 0, locale: "de" },
  { entity: "product", scope: "other", nth: 0, locale: "ru" },
  { entity: "productImage", scope: "linked", nth: 0, locale: "es" },
  { entity: "category", key: "clothing-women-dresses", locale: "pt-BR" },
  { entity: "brand", key: "nordvik", locale: "bn" },
  { entity: "seller", key: "stylehub", locale: "fr" },
  { entity: "attribute", key: "material", locale: "zh-CN" },
  { entity: "attributeValue", attribute: "color", value: "navy", locale: "ru" },
  { entity: "banner", key: "gaming-week", locale: "de" },
  { entity: "pickupPoint", key: "riverside", locale: "es" },
  // Phase 6.1: more work for the Translations page, across entity types.
  { entity: "product", scope: "linked", nth: 1, locale: "fr" },
  { entity: "product", scope: "other", nth: 1, locale: "zh-CN" },
  { entity: "category", key: "electronics-audio", locale: "es" },
  { entity: "banner", key: "strip-tech-days", locale: "bn" },
  { entity: "attribute", key: "season", locale: "pt-BR" },
  { entity: "store", locale: "de" },
];

/**
 * Translation rows the seed deliberately leaves out (after everything else is
 * seeded), so the Translations page lists real "missing" work. The storefront
 * renders such a product in English at its English slug (`textLocale` → `lang`).
 * Product targets use the same scopes as NEEDS_REVIEW; keep them off the
 * NEEDS_REVIEW / productImage products.
 */
export const MISSING_TRANSLATIONS: readonly { entity: "product"; scope: SellerScope; nth: number; locale: SeedLocale }[] = [
  { entity: "product", scope: "other", nth: 2, locale: "bn" },
];

// ---------------------------------------------------------------------------
// Category tree (keys must exist in dictionary.categories; 3 levels)
// ---------------------------------------------------------------------------

export interface CategoryDef {
  key: string;
  iconKey?: string;
  children?: CategoryDef[];
}

const leaves = (parent: string, ...names: string[]): CategoryDef[] =>
  names.map((name) => ({ key: `${parent}-${name}` }));

export const CATEGORY_TREE: CategoryDef[] = [
  {
    key: "clothing",
    iconKey: "shirt",
    children: [
      { key: "clothing-women", children: leaves("clothing-women", "dresses", "tops", "jeans", "jackets", "sportswear", "underwear") },
      { key: "clothing-men", children: leaves("clothing-men", "tshirts", "shirts", "jeans", "jackets", "sportswear", "underwear") },
      { key: "clothing-kids", children: leaves("clothing-kids", "girls", "boys", "baby", "school") },
      { key: "clothing-shoes", children: leaves("clothing-shoes", "women", "men", "kids", "sneakers", "boots") },
      { key: "clothing-accessories", children: leaves("clothing-accessories", "bags", "belts", "hats", "scarves", "sunglasses", "watches") },
    ],
  },
  {
    key: "electronics",
    iconKey: "smartphone",
    children: [
      { key: "electronics-phones", children: leaves("electronics-phones", "smartphones", "tablets", "cases", "chargers", "power-banks") },
      { key: "electronics-computers", children: leaves("electronics-computers", "laptops", "desktops", "monitors", "peripherals", "storage") },
      { key: "electronics-audio", children: leaves("electronics-audio", "headphones", "speakers", "soundbars", "microphones") },
      { key: "electronics-tv", children: leaves("electronics-tv", "televisions", "projectors", "streaming", "mounts") },
      { key: "electronics-gaming", children: leaves("electronics-gaming", "consoles", "controllers", "headsets", "chairs") },
      { key: "electronics-smart-home", children: leaves("electronics-smart-home", "speakers", "cameras", "lighting", "vacuums", "kitchen") },
      { key: "electronics-wearables", children: leaves("electronics-wearables", "smartwatches", "bands", "vr") },
    ],
  },
];

// ---------------------------------------------------------------------------
// Product types (keys must exist in dictionary.productTypes)
// ---------------------------------------------------------------------------

/**
 * Variant axes:
 * - color-size: color × letter size (apparel)
 * - color-shoe-size: color × EU shoe size
 * - color-one-size: color × "one size" (accessories)
 * - color-storage: color × storage (phones, tablets, laptops, consoles, VR)
 * - storage-only: storage tiers without color (drives)
 * - color-only: one variant per color
 */
export type VariantAxes =
  | "color-size"
  | "color-shoe-size"
  | "color-one-size"
  | "color-storage"
  | "storage-only"
  | "color-only";

export interface ElectronicsSpecs {
  storage?: readonly StorageKey[];
  ram?: readonly RamKey[];
  screen?: readonly ScreenKey[];
  battery?: readonly BatteryKey[];
  connectivity?: readonly ConnectivityKey[];
}

export interface ProductTypeDef {
  key: string;
  /** Leaf category key. */
  category: string;
  axes: VariantAxes;
  /** Base price range in USD. */
  price: readonly [number, number];
  brands: readonly BrandKey[];
  materials?: readonly MaterialKey[];
  season?: boolean;
  fit?: boolean;
  specs?: ElectronicsSpecs;
  colors?: readonly ColorKey[];
}

const APPAREL: readonly MaterialKey[] = ["cotton", "polyester", "linen", "viscose"];
const KNIT: readonly MaterialKey[] = ["cotton", "wool", "polyester"];
const OUTERWEAR: readonly MaterialKey[] = ["polyester", "wool", "nylon"];
const SPORT: readonly MaterialKey[] = ["polyester", "elastane", "nylon"];
const DENIM: readonly MaterialKey[] = ["denim"];
const SHOES: readonly MaterialKey[] = ["leather", "canvas", "polyester"];
const KIDS: readonly MaterialKey[] = ["cotton", "polyester"];

/** Colors for electronics (no pastel textiles). */
export const TECH_COLORS: readonly ColorKey[] = ["black", "white", "grey", "navy", "blue", "green"];

const apparel = (
  key: string,
  category: string,
  price: readonly [number, number],
  brands: readonly BrandKey[],
  materials: readonly MaterialKey[] = APPAREL,
  fit = true,
): ProductTypeDef => ({ key, category, axes: "color-size", price, brands, materials, season: true, fit });

const shoes = (key: string, category: string, price: readonly [number, number], brands: readonly BrandKey[], materials: readonly MaterialKey[] = SHOES): ProductTypeDef => ({
  key,
  category,
  axes: "color-shoe-size",
  price,
  brands,
  materials,
  season: true,
});

const accessory = (key: string, category: string, price: readonly [number, number], brands: readonly BrandKey[], materials: readonly MaterialKey[]): ProductTypeDef => ({
  key,
  category,
  axes: "color-one-size",
  price,
  brands,
  materials,
  season: true,
});

const device = (
  key: string,
  category: string,
  price: readonly [number, number],
  brands: readonly BrandKey[],
  specs: ElectronicsSpecs,
  axes: VariantAxes = "color-only",
): ProductTypeDef => ({ key, category, axes, price, brands, specs, colors: TECH_COLORS });

const PHONE: ElectronicsSpecs = { storage: ["128gb", "256gb", "512gb"], ram: ["8gb", "12gb"], screen: ["6-1in", "6-7in"], battery: ["4500mah", "5000mah"], connectivity: ["5g", "nfc", "bluetooth", "wifi", "usb-c"] };
const TABLET: ElectronicsSpecs = { storage: ["64gb", "128gb", "256gb"], ram: ["4gb", "6gb", "8gb"], screen: ["10-9in"], battery: ["8000mah"], connectivity: ["wifi", "bluetooth", "usb-c"] };
const LAPTOP: ElectronicsSpecs = { storage: ["256gb", "512gb", "1tb"], ram: ["8gb", "16gb", "32gb"], screen: ["13-3in", "15-6in"], connectivity: ["wifi", "bluetooth", "usb-c", "hdmi"] };
const DESKTOP: ElectronicsSpecs = { storage: ["512gb", "1tb", "2tb"], ram: ["16gb", "32gb"], connectivity: ["wifi", "bluetooth", "hdmi"] };
const MONITOR: ElectronicsSpecs = { screen: ["24in", "27in", "32in"], connectivity: ["hdmi", "usb-c"] };
const TV: ElectronicsSpecs = { screen: ["43in", "55in", "65in"], connectivity: ["wifi", "bluetooth", "hdmi"] };
const BT: ElectronicsSpecs = { connectivity: ["bluetooth"] };
const BT_WIFI: ElectronicsSpecs = { connectivity: ["bluetooth", "wifi"] };
const WIFI: ElectronicsSpecs = { connectivity: ["wifi"] };
const USB: ElectronicsSpecs = { connectivity: ["usb-c"] };
const WEARABLE: ElectronicsSpecs = { connectivity: ["bluetooth", "nfc", "wifi"] };

export const PRODUCT_TYPES: ProductTypeDef[] = [
  // Clothing › Women
  apparel("dress", "clothing-women-dresses", [25, 120], ["aurelia", "nordvik"], ["cotton", "linen", "viscose", "silk"]),
  apparel("evening-dress", "clothing-women-dresses", [60, 260], ["aurelia"], ["silk", "polyester", "viscose"]),
  apparel("womens-tshirt", "clothing-women-tops", [10, 40], ["aurelia", "kestrel"], ["cotton", "polyester"]),
  apparel("blouse", "clothing-women-tops", [20, 80], ["aurelia"], ["cotton", "silk", "viscose"]),
  apparel("womens-jeans", "clothing-women-jeans", [30, 110], ["nordvik", "aurelia"], DENIM),
  apparel("womens-trousers", "clothing-women-jeans", [25, 90], ["aurelia", "nordvik"], ["cotton", "linen", "viscose"]),
  apparel("womens-jacket", "clothing-women-jackets", [50, 200], ["nordvik"], OUTERWEAR),
  apparel("coat", "clothing-women-jackets", [80, 300], ["nordvik", "aurelia"], ["wool", "polyester"]),
  apparel("leggings", "clothing-women-sportswear", [15, 70], ["kestrel", "aurelia"], SPORT),
  apparel("sports-bra", "clothing-women-sportswear", [15, 60], ["kestrel"], SPORT, false),
  apparel("bra", "clothing-women-underwear", [12, 50], ["aurelia"], ["cotton", "polyester", "elastane"], false),
  apparel("pyjamas", "clothing-women-underwear", [20, 70], ["aurelia", "nordvik"], ["cotton", "viscose"], false),
  // Clothing › Men
  apparel("mens-tshirt", "clothing-men-tshirts", [10, 40], ["nordvik", "kestrel"], ["cotton", "polyester"]),
  apparel("polo", "clothing-men-tshirts", [20, 70], ["nordvik", "kestrel"], ["cotton"]),
  apparel("mens-shirt", "clothing-men-shirts", [25, 90], ["nordvik"], ["cotton", "linen"]),
  apparel("mens-jeans", "clothing-men-jeans", [30, 120], ["nordvik"], DENIM),
  apparel("chinos", "clothing-men-jeans", [30, 90], ["nordvik"], ["cotton", "elastane"]),
  apparel("mens-jacket", "clothing-men-jackets", [50, 220], ["nordvik", "kestrel"], OUTERWEAR),
  apparel("puffer-jacket", "clothing-men-jackets", [70, 250], ["nordvik", "kestrel"], ["polyester", "nylon"]),
  apparel("tracksuit", "clothing-men-sportswear", [40, 140], ["kestrel"], SPORT),
  apparel("sports-tshirt", "clothing-men-sportswear", [12, 50], ["kestrel", "nordvik"], SPORT),
  apparel("boxers", "clothing-men-underwear", [10, 35], ["nordvik", "kestrel"], ["cotton", "elastane"], false),
  apparel("socks-pack", "clothing-men-underwear", [8, 25], ["nordvik", "kestrel"], ["cotton", "polyester"], false),
  // Clothing › Kids
  apparel("girls-dress", "clothing-kids-girls", [15, 60], ["brisa"], KIDS),
  apparel("boys-hoodie", "clothing-kids-boys", [15, 55], ["brisa", "kestrel"], KNIT),
  apparel("boys-jeans", "clothing-kids-boys", [15, 50], ["brisa", "nordvik"], DENIM),
  apparel("baby-bodysuit", "clothing-kids-baby", [8, 30], ["brisa"], ["cotton"], false),
  apparel("baby-romper", "clothing-kids-baby", [10, 40], ["brisa"], ["cotton"], false),
  apparel("school-shirt", "clothing-kids-school", [10, 35], ["brisa"], ["cotton", "polyester"]),
  apparel("school-trousers", "clothing-kids-school", [15, 45], ["brisa"], ["polyester", "cotton"]),
  // Clothing › Shoes
  shoes("heels", "clothing-shoes-women", [40, 160], ["aurelia", "velora"], ["leather"]),
  shoes("ballet-flats", "clothing-shoes-women", [25, 90], ["aurelia", "velora"], ["leather", "canvas"]),
  shoes("oxford-shoes", "clothing-shoes-men", [60, 200], ["nordvik", "velora"], ["leather"]),
  shoes("loafers", "clothing-shoes-men", [50, 180], ["nordvik", "velora"], ["leather"]),
  shoes("kids-sneakers", "clothing-shoes-kids", [20, 70], ["brisa", "kestrel"], ["canvas", "polyester"]),
  shoes("sneakers", "clothing-shoes-sneakers", [40, 180], ["kestrel", "nordvik"]),
  shoes("running-shoes", "clothing-shoes-sneakers", [50, 200], ["kestrel"], ["polyester", "nylon"]),
  shoes("ankle-boots", "clothing-shoes-boots", [60, 220], ["nordvik", "aurelia"], ["leather"]),
  shoes("winter-boots", "clothing-shoes-boots", [70, 250], ["nordvik", "kestrel"], ["leather", "nylon"]),
  // Clothing › Accessories
  accessory("handbag", "clothing-accessories-bags", [30, 250], ["velora", "aurelia"], ["leather", "canvas", "nylon"]),
  accessory("backpack", "clothing-accessories-bags", [20, 120], ["velora", "kestrel", "brisa"], ["nylon", "canvas", "polyester"]),
  accessory("leather-belt", "clothing-accessories-belts", [15, 80], ["velora", "nordvik"], ["leather"]),
  accessory("baseball-cap", "clothing-accessories-hats", [10, 40], ["velora", "kestrel"], ["cotton", "polyester"]),
  accessory("beanie", "clothing-accessories-hats", [10, 45], ["velora", "nordvik"], ["wool", "cotton"]),
  accessory("scarf", "clothing-accessories-scarves", [10, 60], ["velora", "aurelia"], ["wool", "silk", "cotton"]),
  accessory("sunglasses", "clothing-accessories-sunglasses", [20, 150], ["velora"], ["nylon"]),
  accessory("wristwatch", "clothing-accessories-watches", [40, 300], ["velora"], ["leather", "nylon"]),
  // Electronics › Smartphones & Tablets
  device("smartphone", "electronics-phones-smartphones", [200, 1100], ["vireo"], PHONE, "color-storage"),
  device("tablet", "electronics-phones-tablets", [150, 700], ["vireo", "orbita"], TABLET, "color-storage"),
  device("phone-case", "electronics-phones-cases", [8, 40], ["vireo", "velora"], USB),
  device("screen-protector", "electronics-phones-cases", [5, 25], ["vireo"], USB),
  device("charger", "electronics-phones-chargers", [10, 60], ["vireo", "orbita"], USB),
  device("usb-cable", "electronics-phones-chargers", [5, 25], ["vireo", "orbita"], USB),
  device("power-bank", "electronics-phones-power-banks", [15, 80], ["vireo", "orbita"], { battery: ["10000mah", "20000mah"], connectivity: ["usb-c"] }),
  // Electronics › Laptops & Computers
  device("laptop", "electronics-computers-laptops", [400, 1800], ["orbita"], LAPTOP, "color-storage"),
  device("gaming-laptop", "electronics-computers-laptops", [900, 2800], ["orbita", "pulsar"], { ...LAPTOP, ram: ["16gb", "32gb"], screen: ["15-6in"] }, "color-storage"),
  device("desktop-pc", "electronics-computers-desktops", [500, 2500], ["orbita"], DESKTOP, "color-storage"),
  device("monitor", "electronics-computers-monitors", [120, 700], ["orbita", "pulsar"], MONITOR),
  device("keyboard", "electronics-computers-peripherals", [20, 150], ["orbita", "pulsar"], BT_WIFI),
  device("mouse", "electronics-computers-peripherals", [12, 90], ["orbita", "pulsar"], BT),
  device("ssd", "electronics-computers-storage", [40, 250], ["orbita"], { storage: ["256gb", "512gb", "1tb", "2tb"], connectivity: ["usb-c"] }, "storage-only"),
  device("usb-flash-drive", "electronics-computers-storage", [8, 60], ["orbita", "vireo"], { storage: ["64gb", "128gb", "256gb"], connectivity: ["usb-c"] }, "storage-only"),
  device("external-hdd", "electronics-computers-storage", [50, 160], ["orbita"], { storage: ["1tb", "2tb"], connectivity: ["usb-c"] }, "storage-only"),
  // Electronics › Audio
  device("headphones", "electronics-audio-headphones", [30, 400], ["terralux", "vireo"], BT),
  device("earbuds", "electronics-audio-headphones", [25, 250], ["terralux", "vireo"], BT),
  device("bluetooth-speaker", "electronics-audio-speakers", [25, 300], ["terralux", "lumen"], BT),
  device("soundbar", "electronics-audio-soundbars", [80, 600], ["terralux", "pulsar"], { connectivity: ["bluetooth", "hdmi"] }),
  device("usb-microphone", "electronics-audio-microphones", [30, 200], ["terralux", "pulsar"], USB),
  // Electronics › TV & Video
  device("tv", "electronics-tv-televisions", [250, 1800], ["pulsar", "lumen"], TV),
  device("projector", "electronics-tv-projectors", [150, 1200], ["pulsar", "lumen"], { connectivity: ["hdmi", "wifi", "bluetooth"] }),
  device("streaming-stick", "electronics-tv-streaming", [25, 90], ["pulsar", "vireo"], { connectivity: ["wifi", "hdmi"] }),
  device("tv-mount", "electronics-tv-mounts", [15, 120], ["lumen", "pulsar"], {}),
  // Electronics › Gaming
  device("game-console", "electronics-gaming-consoles", [300, 650], ["pulsar"], { storage: ["512gb", "1tb"], connectivity: ["wifi", "bluetooth", "hdmi"] }, "color-storage"),
  device("game-controller", "electronics-gaming-controllers", [30, 90], ["pulsar"], BT),
  device("gaming-headset", "electronics-gaming-headsets", [40, 250], ["pulsar", "terralux"], BT),
  device("gaming-chair", "electronics-gaming-chairs", [120, 500], ["pulsar"], {}),
  // Electronics › Smart home & appliances
  device("smart-speaker", "electronics-smart-home-speakers", [30, 200], ["lumen", "terralux"], BT_WIFI),
  device("security-camera", "electronics-smart-home-cameras", [30, 180], ["lumen"], WIFI),
  device("smart-bulb", "electronics-smart-home-lighting", [10, 45], ["lumen"], BT_WIFI),
  device("robot-vacuum", "electronics-smart-home-vacuums", [150, 800], ["lumen"], WIFI),
  device("air-fryer", "electronics-smart-home-kitchen", [50, 220], ["lumen"], {}),
  device("electric-kettle", "electronics-smart-home-kitchen", [20, 90], ["lumen"], {}),
  // Electronics › Wearables
  device("smartwatch", "electronics-wearables-smartwatches", [80, 500], ["vireo"], WEARABLE),
  device("fitness-band", "electronics-wearables-bands", [25, 120], ["vireo", "kestrel"], WEARABLE),
  device("vr-headset", "electronics-wearables-vr", [250, 900], ["pulsar", "vireo"], { storage: ["128gb", "256gb"], connectivity: ["wifi", "bluetooth", "usb-c"] }, "color-storage"),
];
