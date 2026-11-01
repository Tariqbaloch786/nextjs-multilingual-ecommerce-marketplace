"use client";

import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useMemo } from "react";
import { useFieldArray, useWatch } from "react-hook-form";
import { CustomField, inputClassName } from "@/components/admin/form/fields";
import type { ProductEditorOptions, ProductForm, SpecAttributeOption } from "@/components/admin/products/editor-types";
import { EditorSection } from "@/components/admin/products/editor-ui";
import { MAX_SPECS } from "@/components/admin/products/product-schema";
import { Button } from "@/components/admin/ui/Button";

/**
 * 5. Specifications: one row per (non-axis) attribute with its value — several values for
 * attributes that allow it (connectivity). Colour, size and storage come from the variants.
 */
export function SpecsSection({ form, options }: { form: ProductForm; options: ProductEditorOptions }) {
  const t = useTranslations("admin.products.editor.specs");
  const tSections = useTranslations("admin.products.editor.sections");
  const control = form.control;
  const addId = useId();
  const { fields, append, remove } = useFieldArray({ control, name: "specs", keyName: "fieldKey" });
  const specs = useWatch({ control, name: "specs" });
  const byId = useMemo(() => new Map(options.specAttributes.map((attribute) => [attribute.id, attribute])), [options.specAttributes]);
  const used = new Set((specs ?? []).map((spec) => spec.attributeId));
  const available = options.specAttributes.filter((attribute) => !used.has(attribute.id));

  function add(attribute: SpecAttributeOption) {
    append({ key: `spec-new-${Date.now().toString(36)}`, attributeId: attribute.id, valueIds: [] }, { shouldFocus: false });
  }

  function changeAttribute(index: number, attributeId: number) {
    form.setValue(`specs.${index}.attributeId`, attributeId, { shouldDirty: true });
    form.setValue(`specs.${index}.valueIds`, [], { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
  }

  return (
    <EditorSection id="specs" title={tSections("specs")} description={t("description")}>
      {fields.length === 0 ? (
        <p className="rounded-md border border-border px-4 py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {fields.map((item, index) => {
            const spec = specs?.[index] ?? item;
            const attribute = byId.get(spec.attributeId);
            const name = attribute?.name ?? t("unknownAttribute");
            return (
              <li key={item.fieldKey} className="grid min-w-0 gap-3 p-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] sm:items-start">
                <CustomField
                  control={control}
                  name={`specs.${index}.attributeId`}
                  label={t("attribute")}
                  render={({ field, aria }) => (
                    <select
                      {...aria}
                      ref={field.ref}
                      name={field.name}
                      value={String(field.value ?? "")}
                      onChange={(event) => changeAttribute(index, Number(event.target.value))}
                      onBlur={field.onBlur}
                      className={`${inputClassName} cursor-pointer pe-8`}
                    >
                      {options.specAttributes.map((option) => (
                        <option key={option.id} value={option.id} disabled={option.id !== spec.attributeId && used.has(option.id)}>
                          {option.name}
                        </option>
                      ))}
                    </select>
                  )}
                />
                <CustomField
                  control={control}
                  name={`specs.${index}.valueIds`}
                  label={attribute?.multiple ? t("values") : t("value")}
                  required
                  render={({ field, aria, ids }) => {
                    const value = Array.isArray(field.value) ? (field.value as number[]) : [];
                    if (!attribute) return <p className="text-sm text-muted-foreground">—</p>;
                    if (attribute.multiple) {
                      return (
                        <div
                          id={aria.id}
                          role="group"
                          aria-labelledby={ids.labelId}
                          aria-describedby={aria["aria-describedby"]}
                          className="flex flex-wrap gap-1.5"
                        >
                          {attribute.values.map((option) => {
                            const checked = value.includes(option.id);
                            return (
                              <label
                                key={option.id}
                                className={`inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-700 ${
                                  checked ? "border-brand-600 bg-brand-50 font-medium text-brand-800" : "border-border bg-surface hover:bg-surface-muted"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  className="sr-only"
                                  checked={checked}
                                  onChange={() => field.onChange(checked ? value.filter((id) => id !== option.id) : [...value, option.id])}
                                  onBlur={field.onBlur}
                                />
                                {option.label}
                              </label>
                            );
                          })}
                        </div>
                      );
                    }
                    return (
                      <select
                        {...aria}
                        ref={field.ref}
                        name={field.name}
                        value={value[0] !== undefined ? String(value[0]) : ""}
                        onChange={(event) => field.onChange(event.target.value === "" ? [] : [Number(event.target.value)])}
                        onBlur={field.onBlur}
                        className={`${inputClassName} cursor-pointer pe-8`}
                      >
                        <option value="">{t("chooseValue")}</option>
                        {attribute.values.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    );
                  }}
                />
                <div className="flex justify-end sm:pt-7">
                  <Button variant="dangerGhost" size="iconSm" icon={Trash2} aria-label={t("remove", { name })} title={t("remove", { name })} onClick={() => remove(index)} />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {available.length > 0 && fields.length < MAX_SPECS && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-[1_1_14rem] space-y-1.5 sm:max-w-xs">
            <label htmlFor={addId} className="text-sm font-medium text-foreground">
              {t("add")}
            </label>
            <select
              id={addId}
              value=""
              onChange={(event) => {
                const attribute = byId.get(Number(event.target.value));
                if (attribute) add(attribute);
              }}
              className={`${inputClassName} cursor-pointer pe-8`}
            >
              <option value="">{t("chooseAttribute")}</option>
              {available.map((attribute) => (
                <option key={attribute.id} value={attribute.id}>
                  {attribute.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </EditorSection>
  );
}
