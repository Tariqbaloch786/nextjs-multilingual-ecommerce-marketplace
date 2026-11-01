/**
 * Category icon keys (ISOMORPHIC: no "use client", no server imports).
 *
 * `Category.iconKey` stores one of these stable keys (lucide icon names in kebab case).
 * The seed sets "shirt" (Clothing) and "smartphone" (Electronics). The storefront does
 * not draw category icons yet (CategoryTiles shows the image, CatalogMenu text only);
 * when it does, map the key with `categoryIcon(key)` from this module so the admin
 * preview and the shop agree.
 *
 * Labels: admin.categories.icons.<key>.
 */
import {
  Baby,
  Backpack,
  BookOpen,
  Camera,
  Car,
  Dumbbell,
  Footprints,
  Gamepad2,
  Gem,
  Gift,
  Glasses,
  Headphones,
  House,
  Laptop,
  Monitor,
  Package,
  PawPrint,
  Shirt,
  ShoppingBag,
  Smartphone,
  Sofa,
  Sparkles,
  Speaker,
  Tv,
  UtensilsCrossed,
  Watch,
  Wrench,
  type LucideIcon,
} from "lucide-react";

export const CATEGORY_ICON_KEYS = [
  "shirt",
  "footprints",
  "shopping-bag",
  "backpack",
  "glasses",
  "watch",
  "gem",
  "baby",
  "smartphone",
  "laptop",
  "monitor",
  "headphones",
  "speaker",
  "tv",
  "gamepad-2",
  "camera",
  "house",
  "sofa",
  "utensils-crossed",
  "sparkles",
  "dumbbell",
  "book-open",
  "car",
  "paw-print",
  "wrench",
  "gift",
  "package",
] as const;

export type CategoryIconKey = (typeof CATEGORY_ICON_KEYS)[number];

const ICONS: Record<CategoryIconKey, LucideIcon> = {
  shirt: Shirt,
  footprints: Footprints,
  "shopping-bag": ShoppingBag,
  backpack: Backpack,
  glasses: Glasses,
  watch: Watch,
  gem: Gem,
  baby: Baby,
  smartphone: Smartphone,
  laptop: Laptop,
  monitor: Monitor,
  headphones: Headphones,
  speaker: Speaker,
  tv: Tv,
  "gamepad-2": Gamepad2,
  camera: Camera,
  house: House,
  sofa: Sofa,
  "utensils-crossed": UtensilsCrossed,
  sparkles: Sparkles,
  dumbbell: Dumbbell,
  "book-open": BookOpen,
  car: Car,
  "paw-print": PawPrint,
  wrench: Wrench,
  gift: Gift,
  package: Package,
};

export function isCategoryIconKey(value: unknown): value is CategoryIconKey {
  return typeof value === "string" && (CATEGORY_ICON_KEYS as readonly string[]).includes(value);
}

/** The lucide icon of a stored key, or null for empty / unknown keys. */
export function categoryIcon(key: string | null | undefined): LucideIcon | null {
  return isCategoryIconKey(key) ? ICONS[key] : null;
}
