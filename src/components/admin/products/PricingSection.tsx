"use client";

import { AlertTriangle, BadgePercent } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId } from "react";
import { useWatch } from "react-hook-form";
import { NumberField } from "@/components/admin/form/fields";
import type { ProductForm } from "@/components/admin/products/editor-types";
import { EditorSection } from "@/components/admin/products/editor-ui";
import { PRICE_MODES, resolvePricing, type PriceMode } from "@/components/admin/products/product-schema";

const cents = (value: number): number => Math.round(value * 100);

/**
 * Lowest / highest variant price typed in the Variants section (null without a valid price).
 * Product.salePrice is what cards, the price sort and the price filter show; the cart charges
 * the variant price — the two are separate fields, so the section shows both.
 */
export function variantPriceRange(variants: readonly { price?: unknown }[] | undefined): { min: number; max: number } | null {
  const prices = (variants ?? []).map((variant) => variant.price).filter((price): price is number => typeof price === "number" && Number.isFinite(price) && price > 0);
  return prices.length > 0 ? { min: Math.min(...prices), max: Math.max(...prices) } : null;
}

/**
 * 2. Pricing: list price plus either a discount percent or a sale price (the person
 * picks which one they type; the other is derived with the shared money rule and shown).
 * Below it the variant price range, with a non-blocking warning when the sale price lies
 * outside it (the storefront would advertise a price the cart does not charge).
 */
export function PricingSection({ form, currency }: { form: ProductForm; currency: string }) {
  const t = useTranslations("admin.products.editor.pricing");
  const tSections = useTranslations("admin.products.editor.sections");
  const format = useFormatter();
  const groupId = useId();
  const control = form.control;
  const [basePrice, priceMode, salePrice, discountPercent, variants] = useWatch({ control, name: ["basePrice", "priceMode", "salePrice", "discountPercent", "variants"] });
  const pricing = resolvePricing(basePrice, priceMode, salePrice, discountPercent);
  const money = (value: number) => format.number(value, { style: "currency", currency });
  const range = variantPriceRange(variants);
  const outsideRange = pricing !== null && range !== null && (cents(pricing.salePrice) < cents(range.min) || cents(pricing.salePrice) > cents(range.max));

  function switchMode(mode: PriceMode) {
    if (mode === priceMode) return;
    // Carry the current discount over to the other input so nothing is lost.
    if (pricing) {
      if (mode === "sale") form.setValue("salePrice", pricing.discountPercent !== null ? pricing.salePrice : null, { shouldDirty: true });
      else form.setValue("discountPercent", pricing.discountPercent, { shouldDirty: true });
    }
    form.setValue("priceMode", mode, { shouldDirty: true });
    form.clearErrors(["salePrice", "discountPercent"]);
  }

  const summary = pricing
    ? pricing.discountPercent !== null
      ? t("summaryDiscount", { price: money(pricing.salePrice), base: money(pricing.basePrice), percent: pricing.discountPercent })
      : t("summaryNoDiscount", { price: money(pricing.salePrice) })
    : t("summaryMissing");

  return (
    <EditorSection id="pricing" title={tSections("pricing")} description={t("description")}>
      <div className="grid gap-4 sm:grid-cols-2">
        <NumberField control={control} name="basePrice" label={t("basePrice")} description={t("basePriceHint")} decimals={2} fixedDecimals suffix={currency} required />
        <fieldset className="min-w-0 space-y-1.5">
          <legend id={`${groupId}-legend`} className="text-sm font-medium text-foreground">
            {t("mode")}
          </legend>
          <div className="flex h-10 overflow-hidden rounded-sm border border-border bg-surface-muted p-0.5">
            {PRICE_MODES.map((mode) => (
              <label
                key={mode}
                className={`flex flex-1 cursor-pointer items-center justify-center rounded-xs px-2 text-sm whitespace-nowrap has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-700 ${
                  priceMode === mode ? "bg-surface font-semibold text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <input type="radio" name={`${groupId}-mode`} value={mode} checked={priceMode === mode} onChange={() => switchMode(mode)} className="sr-only" />
                {mode === "percent" ? t("modePercent") : t("modeSale")}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {priceMode === "percent" ? (
          <NumberField
            key="percent"
            control={control}
            name="discountPercent"
            label={t("discountPercent")}
            description={t("discountPercentHint")}
            decimals={0}
            suffix="%"
          />
        ) : (
          <NumberField key="sale" control={control} name="salePrice" label={t("salePrice")} description={t("salePriceHint")} decimals={2} fixedDecimals suffix={currency} />
        )}
        <div className="min-w-0 space-y-1.5">
          <p className="text-sm font-medium text-foreground">{priceMode === "percent" ? t("salePrice") : t("discountPercent")}</p>
          <p className="flex h-10 items-center rounded-sm border border-dashed border-border px-3 text-sm text-muted-foreground tabular-nums" aria-live="polite">
            {pricing
              ? priceMode === "percent"
                ? money(pricing.salePrice)
                : pricing.discountPercent !== null
                  ? t("percentValue", { percent: pricing.discountPercent })
                  : t("noDiscount")
              : "—"}
          </p>
          <p className="text-xs text-muted-foreground">{t("derivedHint")}</p>
        </div>
      </div>

      <p className="flex items-start gap-2 rounded-sm bg-surface-muted px-3 py-2 text-sm" aria-live="polite">
        <BadgePercent aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand-700" />
        <span className="min-w-0 wrap-break-word">{summary}</span>
      </p>

      {range && (
        <div aria-live="polite" className="space-y-2">
          <p className="text-sm text-muted-foreground tabular-nums">
            {t("variantPrices", { single: cents(range.min) === cents(range.max) ? "yes" : "no", min: money(range.min), max: money(range.max) })}
          </p>
          {outsideRange && pricing && (
            <p className="flex items-start gap-2 rounded-sm border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-600" />
              <span className="min-w-0 wrap-break-word">{t("variantPriceMismatch", { price: money(pricing.salePrice) })}</span>
            </p>
          )}
        </div>
      )}
    </EditorSection>
  );
}
