"use client";

import { Store } from "lucide-react";
import { useTranslations } from "next-intl";
import { CategoryTreeField, NumberField, SelectField, SwitchField, TextField } from "@/components/admin/form/fields";
import type { ProductEditorOptions, ProductForm } from "@/components/admin/products/editor-types";
import { EditorSection } from "@/components/admin/products/editor-ui";
import { MAX_DELIVERY_DAYS, MIN_DELIVERY_DAYS } from "@/components/admin/products/product-schema";

/** SKU input: capitals, digits and hyphens (spaces become hyphens while typing). */
const normalizeSku = (value: string): string => value.toUpperCase().replace(/\s+/g, "-");

/** 1. Main: category (leaf), brand, seller (admins), SKU, status, delivery days. */
export function MainSection({ form, options }: { form: ProductForm; options: ProductEditorOptions }) {
  const t = useTranslations("admin.products.editor");
  const control = form.control;

  return (
    <EditorSection id="main" title={t("sections.main")} description={t("main.description")}>
      <CategoryTreeField
        control={control}
        name="categoryId"
        tree={options.tree}
        leafOnly
        label={t("main.category")}
        description={t("main.categoryHint")}
        placeholder={t("main.categoryPlaceholder")}
        required
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          control={control}
          name="brandId"
          label={t("main.brand")}
          placeholder={t("main.noBrand")}
          options={options.brands.map((brand) => ({ value: brand.id, label: brand.name }))}
        />
        {options.isAdmin && options.sellers ? (
          <SelectField
            control={control}
            name="sellerId"
            label={t("main.seller")}
            required
            options={options.sellers.map((seller) => ({ value: seller.id, label: seller.name }))}
          />
        ) : (
          <div className="min-w-0 space-y-1.5">
            <p className="text-sm font-medium text-foreground">{t("main.seller")}</p>
            <p className="flex h-10 items-center gap-2 rounded-sm border border-border bg-surface-muted px-3 text-sm">
              <Store aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{options.ownSeller?.name ?? "—"}</span>
            </p>
            <p className="text-xs text-muted-foreground">{t("main.sellerFixed")}</p>
          </div>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          control={control}
          name="sku"
          label={t("main.sku")}
          description={t("main.skuHint")}
          required
          maxLength={40}
          autoComplete="off"
          dir="ltr"
          normalize={normalizeSku}
        />
        <NumberField
          control={control}
          name="deliveryDays"
          label={t("main.deliveryDays")}
          description={t("main.deliveryDaysHint", { min: MIN_DELIVERY_DAYS, max: MAX_DELIVERY_DAYS })}
          decimals={0}
          suffix={t("main.days")}
          required
        />
      </div>
      <SwitchField control={control} name="isActive" label={t("main.active")} description={t("main.activeHint")} />
    </EditorSection>
  );
}
