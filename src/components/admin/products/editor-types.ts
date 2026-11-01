/**
 * Plain DTOs exchanged between the product admin pages (server), the client
 * components and the actions (CLIENT-SAFE: types only, no runtime imports from
 * server modules).
 */
import type { UseFormReturn } from "react-hook-form";
import type { CategoryTreeNode } from "@/components/admin/ui/tree-utils";
import type { LocaleCode } from "@/config/site";
import type { ProductConcurrency, ProductFormInput, ProductFormValues } from "./product-schema";

/** The editor's react-hook-form instance (input values, output = parsed schema values). */
export type ProductForm = UseFormReturn<ProductFormInput, unknown, ProductFormValues>;

/** One row of the products table. */
export interface AdminProductRow {
  id: number;
  sku: string;
  /** Name in the admin locale, else English, else null. */
  name: string | null;
  /** Language of `name` (for the lang attribute). */
  nameLocale: LocaleCode | null;
  thumbUrl: string | null;
  brandName: string | null;
  categoryPath: string[];
  sellerName: string | null;
  /** Product.salePrice: what cards, the price sort and the price filter show. */
  price: number;
  basePrice: number;
  discountPercent: number | null;
  /** Lowest / highest variant price — what the cart charges (null without variants). */
  variantPriceMin: number | null;
  variantPriceMax: number | null;
  /** Sum of the variants' stock. */
  stock: number;
  /** Lowest variant stock (null without variants). */
  minVariantStock: number | null;
  variantCount: number;
  isActive: boolean;
  rating: number;
  reviewsCount: number;
  soldCount: number;
  /** ISO timestamp. */
  createdAt: string;
  /** The product appears in at least one order (cannot be deleted). */
  ordered: boolean;
}

export interface AdminProductList {
  rows: AdminProductRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  lowStockThreshold: number;
}

/** What the editor knows about a locale's row in the database. */
export interface SavedTranslationState {
  exists: boolean;
  needsReview: boolean;
  /** translationHash of the stored values (null without a row). */
  hash: string | null;
  /** The stored slug (null without a row): the product's own slug is never "taken". */
  slug: string | null;
}

export interface ProductEditorImage {
  id: number;
  url: string;
  thumbUrl: string | null;
  alt: Partial<Record<LocaleCode, string>>;
}

export interface ProductEditorSummary {
  name: string | null;
  nameLocale: LocaleCode | null;
  isActive: boolean;
  rating: number;
  reviewsCount: number;
  soldCount: number;
  createdAt: string;
  updatedAt: string;
  ordered: boolean;
  /** Variant-specific images kept from the seed / import (not editable here). */
  variantImageCount: number;
}

/** Everything the editor needs for one product (or defaults for /new). */
export interface ProductEditorData {
  id: number | null;
  values: ProductFormInput;
  saved: Record<LocaleCode, SavedTranslationState>;
  concurrency: ProductConcurrency;
  images: ProductEditorImage[];
  summary: ProductEditorSummary | null;
}

export interface ValueOption {
  id: number;
  key: string;
  label: string;
  colorHex: string | null;
}

export interface SpecAttributeOption {
  id: number;
  key: string;
  name: string;
  /** Several values allowed on one product (connectivity …). */
  multiple: boolean;
  values: ValueOption[];
}

/** Choices of the editor's selects (translated in the admin locale, English fallback). */
export interface ProductEditorOptions {
  tree: CategoryTreeNode[];
  brands: { id: number; name: string; slug: string }[];
  /** Every seller (admins); null for sellers. */
  sellers: { id: number; name: string }[] | null;
  /** The seller's own shop (sellers); null for admins. */
  ownSeller: { id: number; name: string } | null;
  axisNames: { color: string; size: string; storage: string };
  colorValues: ValueOption[];
  axisValues: { size: ValueOption[]; storage: ValueOption[] };
  specAttributes: SpecAttributeOption[];
  /** Absolute site origin for the SEO preview. */
  siteUrl: string;
  isAdmin: boolean;
}
