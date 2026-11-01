"use client";

import { Coins, Trash2, Wand2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useFieldArray, useFormState, useWatch } from "react-hook-form";
import { FieldError } from "@/components/admin/form/FieldError";
import { CustomField, inputClassName, NumberField, TextField } from "@/components/admin/form/fields";
import type { ProductEditorOptions, ProductForm, ValueOption } from "@/components/admin/products/editor-types";
import { EditorSection } from "@/components/admin/products/editor-ui";
import {
  combinationKey,
  generatedVariantSku,
  MAX_VARIANTS,
  resolvePricing,
  SECOND_AXES,
  type ProductVariantInput,
  type SecondAxis,
} from "@/components/admin/products/product-schema";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";

const unique = (values: readonly (number | null)[]): number[] => [...new Set(values.filter((value): value is number => value !== null))];

function Swatch({ hex }: { hex: string | null }) {
  return (
    <span
      aria-hidden="true"
      className="size-4 shrink-0 rounded-full border border-black/15"
      style={{ background: hex ?? "repeating-linear-gradient(45deg, #e5e5e5 0 3px, #ffffff 3px 6px)" }}
    />
  );
}

function ToggleChip({ pressed, onToggle, children, disabled }: { pressed: boolean; onToggle: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onToggle}
      className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-700 disabled:opacity-50 ${
        pressed ? "border-brand-600 bg-brand-50 font-medium text-brand-800" : "border-border bg-surface text-foreground hover:bg-surface-muted"
      }`}
    >
      {children}
    </button>
  );
}

/**
 * 4. Variants: the second axis (none / size / storage), a colour × value generator that
 * adds only the missing combinations (an incomplete row — the default variant, or a row
 * without a value after the axis changed — is reused for the first new combination),
 * and one editable row per variant (SKU, price, stock). A product without axes has
 * exactly one default variant (no colour, no value).
 */
export function VariantsSection({ form, options, currency }: { form: ProductForm; options: ProductEditorOptions; currency: string }) {
  const t = useTranslations("admin.products.editor.variants");
  const tSections = useTranslations("admin.products.editor.sections");
  const format = useFormatter();
  const control = form.control;
  const { fields, append, remove } = useFieldArray({ control, name: "variants", keyName: "fieldKey" });
  const variants = useWatch({ control, name: "variants" });
  const [secondAxis, productSku, basePrice, priceMode, salePrice, discountPercent] = useWatch({
    control,
    name: ["secondAxis", "sku", "basePrice", "priceMode", "salePrice", "discountPercent"],
  });
  const { errors } = useFormState({ control, name: "variants" });
  const { confirm, dialog } = useConfirm();
  const pricing = resolvePricing(basePrice, priceMode, salePrice, discountPercent);

  const colorById = useMemo(() => new Map(options.colorValues.map((value) => [value.id, value])), [options.colorValues]);
  const optionById = useMemo(
    () => new Map([...options.axisValues.size, ...options.axisValues.storage].map((value) => [value.id, value])),
    [options.axisValues],
  );
  const axisValues: ValueOption[] = secondAxis === "none" ? [] : options.axisValues[secondAxis];
  const axisName = secondAxis === "none" ? "" : options.axisNames[secondAxis];

  const [pickedColors, setPickedColors] = useState<number[]>(() => unique(form.getValues("variants").map((variant) => variant.colorValueId)));
  const [pickedOptions, setPickedOptions] = useState<number[]>(() => unique(form.getValues("variants").map((variant) => variant.optionValueId)));
  const [notice, setNotice] = useState("");

  const keyOf = (colorValueId: number | null, optionValueId: number | null): [string | null, string | null] => [
    colorValueId !== null ? (colorById.get(colorValueId)?.key ?? null) : null,
    optionValueId !== null ? (optionById.get(optionValueId)?.key ?? null) : null,
  ];

  // Keep the generated SKUs of new rows in step with the product SKU while it is typed.
  const previousSku = useRef(productSku);
  useEffect(() => {
    const before = previousSku.current ?? "";
    previousSku.current = productSku;
    if (before === productSku) return;
    form.getValues("variants").forEach((variant, index) => {
      if (variant.id !== null) return;
      const [colorKey, valueKey] = keyOf(variant.colorValueId, variant.optionValueId);
      if (variant.sku === "" || variant.sku === generatedVariantSku(before, colorKey, valueKey)) {
        form.setValue(`variants.${index}.sku`, generatedVariantSku(productSku ?? "", colorKey, valueKey), { shouldDirty: true });
      }
    });
    // keyOf only reads the static option maps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productSku, form]);

  /** Combinations the generator would add (not counting reused incomplete rows). */
  const plan = useMemo(() => {
    const colorList: (number | null)[] = pickedColors.length > 0 ? pickedColors : [null];
    const optionList: (number | null)[] = secondAxis === "none" ? [null] : pickedOptions;
    const taken = new Set((variants ?? []).map((variant) => combinationKey(variant.colorValueId, variant.optionValueId)));
    const combos: { colorValueId: number | null; optionValueId: number | null }[] = [];
    for (const colorValueId of colorList) {
      for (const optionValueId of optionList) {
        if (!taken.has(combinationKey(colorValueId, optionValueId))) combos.push({ colorValueId, optionValueId });
      }
    }
    return combos;
  }, [pickedColors, pickedOptions, secondAxis, variants]);

  async function changeAxis(next: SecondAxis) {
    if (next === secondAxis) return;
    const rows = form.getValues("variants");
    const withValue = rows.filter((variant) => variant.optionValueId !== null).length;
    if (withValue > 0) {
      const ok = await confirm({ title: t("axisChangeTitle"), description: t("axisChangeText", { count: withValue }), confirmLabel: t("axisChangeConfirm") });
      if (!ok) return;
      rows.forEach((variant, index) => {
        if (variant.optionValueId !== null) form.setValue(`variants.${index}.optionValueId`, null, { shouldDirty: true });
      });
    }
    form.setValue("secondAxis", next, { shouldDirty: true });
    setPickedOptions([]);
    if (form.formState.isSubmitted) void form.trigger("variants");
  }

  function generate() {
    const rows = form.getValues("variants");
    const sku = form.getValues("sku") ?? "";
    const reused = new Set<number>();
    const additions: ProductVariantInput[] = [];
    let changed = 0;
    for (const combo of plan) {
      if (rows.length + additions.length >= MAX_VARIANTS && additions.length > 0) break;
      const [colorKey, valueKey] = keyOf(combo.colorValueId, combo.optionValueId);
      const generatedSku = generatedVariantSku(sku, colorKey, valueKey);
      // Reuse an incomplete row: same colour without a value, or the default variant.
      const index = rows.findIndex(
        (variant, i) =>
          !reused.has(i) &&
          ((combo.optionValueId !== null && variant.optionValueId === null && variant.colorValueId === combo.colorValueId) ||
            (variant.colorValueId === null && variant.optionValueId === null && (combo.colorValueId !== null || combo.optionValueId !== null))),
      );
      if (index >= 0) {
        reused.add(index);
        const variant = rows[index];
        const [oldColorKey, oldValueKey] = keyOf(variant.colorValueId, variant.optionValueId);
        const autoSku = variant.sku === "" || variant.sku === generatedVariantSku(sku, oldColorKey, oldValueKey);
        form.setValue(`variants.${index}.colorValueId`, combo.colorValueId, { shouldDirty: true });
        form.setValue(`variants.${index}.optionValueId`, combo.optionValueId, { shouldDirty: true });
        if (autoSku) form.setValue(`variants.${index}.sku`, generatedSku, { shouldDirty: true });
        changed += 1;
        continue;
      }
      additions.push({
        id: null,
        key: `new-${Date.now().toString(36)}-${rows.length + additions.length}`,
        sku: generatedSku,
        colorValueId: combo.colorValueId,
        optionValueId: combo.optionValueId,
        // The card (sale) price is the default; every row stays editable.
        price: (pricing?.salePrice ?? null) as unknown as number,
        stock: 0,
        originalStock: null,
      });
    }
    if (additions.length > 0) append(additions, { shouldFocus: false });
    setNotice(t("generated", { count: additions.length + changed }));
    if (form.formState.isSubmitted) void form.trigger("variants");
  }

  function applySalePriceToAll() {
    if (!pricing) return;
    form.getValues("variants").forEach((_, index) => form.setValue(`variants.${index}.price`, pricing.salePrice, { shouldDirty: true, shouldValidate: true }));
    setNotice(t("pricesUpdated", { price: format.number(pricing.salePrice, { style: "currency", currency }) }));
  }

  const toggle = (list: number[], id: number) => (list.includes(id) ? list.filter((entry) => entry !== id) : [...list, id]);
  const arrayError = errors.variants?.root?.message ?? errors.variants?.message;

  return (
    <EditorSection
      id="variants"
      title={tSections("variants")}
      description={t("description")}
      actions={
        pricing && fields.length > 0 ? (
          <Button size="sm" icon={Coins} onClick={applySalePriceToAll}>
            {t("useSalePrice")}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4 rounded-md border border-dashed border-border bg-surface-muted/40 p-3 md:p-4">
        <CustomField
          control={control}
          name="secondAxis"
          label={t("axis")}
          description={t("axisHint")}
          render={({ field, aria }) => (
            <select
              {...aria}
              ref={field.ref}
              name={field.name}
              value={(field.value as SecondAxis | undefined) ?? "none"}
              onChange={(event) => void changeAxis(event.target.value as SecondAxis)}
              onBlur={field.onBlur}
              className={`${inputClassName} cursor-pointer pe-8 sm:max-w-xs`}
            >
              {SECOND_AXES.map((axis) => (
                <option key={axis} value={axis}>
                  {axis === "none" ? t("axisNone") : options.axisNames[axis]}
                </option>
              ))}
            </select>
          )}
        />

        <fieldset className="min-w-0 space-y-2">
          <legend className="text-sm font-medium text-foreground">{t("colors", { axis: options.axisNames.color })}</legend>
          <p className="text-xs text-muted-foreground">{t("colorsHint")}</p>
          <div className="flex flex-wrap gap-1.5">
            {options.colorValues.map((value) => (
              <ToggleChip key={value.id} pressed={pickedColors.includes(value.id)} onToggle={() => setPickedColors((list) => toggle(list, value.id))}>
                <Swatch hex={value.colorHex} />
                {value.label}
              </ToggleChip>
            ))}
          </div>
        </fieldset>

        {secondAxis !== "none" && (
          <fieldset className="min-w-0 space-y-2">
            <legend className="text-sm font-medium text-foreground">{t("values", { axis: axisName })}</legend>
            <div className="flex flex-wrap gap-1.5">
              {axisValues.map((value) => (
                <ToggleChip key={value.id} pressed={pickedOptions.includes(value.id)} onToggle={() => setPickedOptions((list) => toggle(list, value.id))}>
                  {value.label}
                </ToggleChip>
              ))}
            </div>
          </fieldset>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="primary" size="sm" icon={Wand2} onClick={generate} disabled={plan.length === 0}>
            {t("generate")}
          </Button>
          <span className="text-xs text-muted-foreground">
            {secondAxis !== "none" && pickedOptions.length === 0 ? t("pickValues", { axis: axisName }) : t("generateHint", { count: plan.length })}
          </span>
        </div>
        <p className="sr-only" aria-live="polite">
          {notice}
        </p>
      </div>

      <FieldError message={arrayError} />

      {fields.length === 0 ? (
        <p className="rounded-md border border-border px-4 py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("count", { count: fields.length })}</p>
          <ul className="space-y-3">
            {fields.map((item, index) => {
              const variant = variants?.[index] ?? item;
              const color = variant.colorValueId !== null ? colorById.get(variant.colorValueId) : undefined;
              const option = variant.optionValueId !== null ? optionById.get(variant.optionValueId) : undefined;
              const name =
                color || option ? [color?.label ?? null, option?.label ?? null].filter((part): part is string => part !== null).join(" · ") : t("defaultVariant");
              const rowErrors = errors.variants?.[index];
              return (
                <li key={item.fieldKey} className="min-w-0 rounded-md border border-border p-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {color && <Swatch hex={color.colorHex} />}
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
                    {variant.id === null && <StatusBadge tone="brand">{t("new")}</StatusBadge>}
                    <Button variant="dangerGhost" size="iconSm" icon={Trash2} aria-label={t("remove", { name })} title={t("remove", { name })} onClick={() => remove(index)} />
                  </div>
                  <FieldError message={rowErrors?.colorValueId?.message} />
                  <FieldError message={rowErrors?.optionValueId?.message} />
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <TextField control={control} name={`variants.${index}.sku`} label={t("sku")} maxLength={64} dir="ltr" autoComplete="off" required />
                    <NumberField control={control} name={`variants.${index}.price`} label={t("price")} decimals={2} fixedDecimals suffix={currency} required />
                    <NumberField control={control} name={`variants.${index}.stock`} label={t("stock")} decimals={0} required />
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {dialog}
    </EditorSection>
  );
}
