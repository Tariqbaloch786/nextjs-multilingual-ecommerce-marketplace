"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { ProductDetails, ProductVariantDto, VariantOption } from "@/lib/i18n-db";

export interface AxisOption extends VariantOption {
  /** Any variant with this option (and the other selected axis) has stock. */
  available: boolean;
}

export interface ProductSelection {
  product: ProductDetails;
  colors: AxisOption[];
  /** Second axis options (size for clothing, storage for electronics). */
  seconds: AxisOption[];
  /** Translated name of the second axis attribute, if the product has one. */
  secondAxisName: string | null;
  colorId: number | null;
  secondId: number | null;
  setColorId: (id: number | null) => void;
  setSecondId: (id: number | null) => void;
  /** Variant matching the current selection, or null while a choice is still needed. */
  variant: ProductVariantDto | null;
  /** True when the product has several variants and the selection is incomplete. */
  needsChoice: boolean;
  /** Images to show: the selected variant's own images first, then the product images. */
  images: string[];
  price: number;
  basePrice: number;
}

const ProductContext = createContext<ProductSelection | null>(null);

function uniqueOptions(values: (VariantOption | null)[]): VariantOption[] {
  const seen = new Map<number, VariantOption>();
  for (const value of values) if (value && !seen.has(value.id)) seen.set(value.id, value);
  return [...seen.values()];
}

export function ProductSelectionProvider({ product, children }: { product: ProductDetails; children: ReactNode }) {
  const { variants } = product;
  const colorOptions = useMemo(() => uniqueOptions(variants.map((v) => v.color)), [variants]);
  const secondOptions = useMemo(() => uniqueOptions(variants.map((v) => v.size)), [variants]);

  const [colorId, setColorId] = useState<number | null>(colorOptions.length === 1 ? colorOptions[0].id : null);
  const [secondId, setSecondId] = useState<number | null>(secondOptions.length === 1 ? secondOptions[0].id : null);

  const value = useMemo<ProductSelection>(() => {
    const matches = (v: ProductVariantDto, color: number | null, second: number | null) =>
      (color === null || v.color?.id === color) && (second === null || v.size?.id === second);

    const colors: AxisOption[] = colorOptions.map((option) => ({
      ...option,
      available: variants.some((v) => v.color?.id === option.id && matches(v, null, secondId) && v.stock > 0),
    }));
    const seconds: AxisOption[] = secondOptions.map((option) => ({
      ...option,
      available: variants.some((v) => v.size?.id === option.id && matches(v, colorId, null) && v.stock > 0),
    }));

    const needsColor = colorOptions.length > 1 && colorId === null;
    const needsSecond = secondOptions.length > 1 && secondId === null;
    const variant =
      variants.length === 1 ? variants[0] : needsColor || needsSecond ? null : (variants.find((v) => matches(v, colorId, secondId)) ?? null);

    const variantImages = variant?.images ?? variants.find((v) => colorId !== null && v.color?.id === colorId)?.images ?? [];
    const images = [...new Set([...variantImages, ...product.images])];
    const price = variant ? variant.price : product.price;
    const ratio = product.price > 0 ? price / product.price : 1;

    // Name of the attribute that owns the second-axis values (size or storage).
    const secondAxisName =
      product.attributes.find((group) => group.values.some((option) => secondOptions.some((s) => s.id === option.id)))?.name ?? null;

    return {
      product,
      colors,
      seconds,
      secondAxisName,
      colorId,
      secondId,
      setColorId,
      setSecondId,
      variant,
      needsChoice: variants.length > 1 && variant === null,
      images,
      price,
      basePrice: Math.round(product.basePrice * ratio * 100) / 100,
    };
  }, [product, variants, colorOptions, secondOptions, colorId, secondId]);

  return <ProductContext.Provider value={value}>{children}</ProductContext.Provider>;
}

export function useProductSelection(): ProductSelection {
  const context = useContext(ProductContext);
  if (!context) throw new Error("useProductSelection must be used inside ProductSelectionProvider");
  return context;
}
