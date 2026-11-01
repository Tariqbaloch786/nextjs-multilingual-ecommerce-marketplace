"use client";

import { RotateCcw, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useFormState } from "react-hook-form";
import { deleteProducts, saveProduct } from "@/actions/admin/products";
import { AdminForm, useAdminForm, type AdminSubmitResult } from "@/components/admin/form/AdminForm";
import { FormActions } from "@/components/admin/form/FormActions";
import { useProductDeleteBlockedText } from "@/components/admin/products/delete-blocked";
import type { ProductEditorData, ProductEditorOptions, SavedTranslationState } from "@/components/admin/products/editor-types";
import { Callout, SectionNav, type EditorSectionLink } from "@/components/admin/products/editor-ui";
import { ImagesSection } from "@/components/admin/products/ImagesSection";
import { MainSection } from "@/components/admin/products/MainSection";
import { PricingSection } from "@/components/admin/products/PricingSection";
import {
  normalizeTranslation,
  PRODUCT_TRANSLATION_FIELDS,
  productFormSchema,
  translationHash,
  type ProductConcurrency,
  type ProductFormValues,
} from "@/components/admin/products/product-schema";
import { SpecsSection } from "@/components/admin/products/SpecsSection";
import { TranslationsSection } from "@/components/admin/products/TranslationsSection";
import { VariantsSection } from "@/components/admin/products/VariantsSection";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { LOCALE_CODES, type LocaleCode } from "@/config/site";
import { useRouter } from "@/i18n/navigation";
import type { TranslatedLocale } from "@/lib/admin/translations";

export interface ProductEditorProps {
  data: ProductEditorData;
  options: ProductEditorOptions;
  /** Currency of the admin locale (prices are entered in it). */
  currency: string;
}

type Tokens = Omit<ProductConcurrency, "baseline">;

const tokensOf = (concurrency: ProductConcurrency): Tokens => ({
  updatedAt: concurrency.updatedAt,
  variantsVersion: concurrency.variantsVersion,
  specsVersion: concurrency.specsVersion,
});

/** A locale's slug follows its name until the person edits it; stored rows keep their slug. */
const touchedOf = (saved: Record<LocaleCode, SavedTranslationState>): Record<LocaleCode, boolean> =>
  Object.fromEntries(LOCALE_CODES.map((code) => [code, saved[code].exists && Boolean(saved[code].slug)])) as Record<LocaleCode, boolean>;

/** Field paths per section (error markers in the section nav). */
const SECTION_FIELDS = {
  main: ["categoryId", "brandId", "sellerId", "sku", "isActive", "deliveryDays"],
  pricing: ["basePrice", "priceMode", "salePrice", "discountPercent"],
  variants: ["secondAxis", "variants"],
  specs: ["specs"],
  translations: ["translations"],
} as const;

/**
 * The product editor (/admin/products/new and /admin/products/{id}): one react-hook-form
 * instance shared by the sections (main, pricing, variants, specs, translations — saved
 * together by `saveProduct` in one transaction) plus the images section, which saves each
 * change immediately. Sticky section nav on desktop, collapsible on phones; dirty guard,
 * optimistic concurrency (a `conflict` offers a reload).
 */
export function ProductEditor({ data, options, currency }: ProductEditorProps) {
  const t = useTranslations("admin.products.editor");
  const tCommon = useTranslations("admin.common");
  const tSections = useTranslations("admin.products.editor.sections");
  const locale = useLocale() as LocaleCode;
  const router = useRouter();
  const notify = useAdminToast();
  const blockedText = useProductDeleteBlockedText();
  const [, startTransition] = useTransition();
  const { confirm, dialog } = useConfirm();
  const form = useAdminForm(productFormSchema, { defaultValues: data.values });
  const { errors } = useFormState({ control: form.control });

  const productId = data.id;
  const [saved, setSaved] = useState(data.saved);
  const savedRef = useRef(saved);
  useEffect(() => {
    savedRef.current = saved;
  }, [saved]);
  const [tokens, setTokens] = useState<Tokens>(() => tokensOf(data.concurrency));
  const [slugTouched, setSlugTouched] = useState(() => touchedOf(data.saved));
  const [conflict, setConflict] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const onSlugTouched = useCallback((code: LocaleCode) => setSlugTouched((current) => (current[code] ? current : { ...current, [code]: true })), []);

  /** Machine-translated rows are stored already: they become the locale's baseline (and its clean form values). */
  const onTranslated = useCallback(
    (entries: readonly TranslatedLocale[], force: boolean) => {
      const current = form.getValues("translations");
      const next = { ...savedRef.current };
      for (const entry of entries) {
        const values = normalizeTranslation({
          name: entry.values.name,
          slug: entry.values.slug,
          shortDescription: entry.values.shortDescription,
          description: entry.values.description,
          metaTitle: entry.values.metaTitle,
          metaDescription: entry.values.metaDescription,
        });
        const before = savedRef.current[entry.locale];
        const formValues = normalizeTranslation(current[entry.locale]);
        const untouched = (PRODUCT_TRANSLATION_FIELDS.every((field) => formValues[field] === "") ? null : translationHash(formValues)) === before.hash;
        // "Translate missing" keeps what the person typed meanwhile; "Translate from English" replaces it (confirmed).
        if (force || untouched) {
          for (const field of PRODUCT_TRANSLATION_FIELDS) form.resetField(`translations.${entry.locale}.${field}`, { defaultValue: values[field] });
        }
        next[entry.locale] = { exists: true, needsReview: true, hash: translationHash(values), slug: values.slug };
      }
      savedRef.current = next;
      setSaved(next);
      setSlugTouched((touched) => {
        const updated = { ...touched };
        for (const entry of entries) updated[entry.locale] = true;
        return updated;
      });
    },
    [form],
  );

  const onReviewed = useCallback((code: LocaleCode) => setSaved((current) => ({ ...current, [code]: { ...current[code], needsReview: false } })), []);

  async function submit(values: ProductFormValues): Promise<AdminSubmitResult> {
    setConflict(false);
    const baseline = Object.fromEntries(LOCALE_CODES.map((code) => [code, savedRef.current[code].hash])) as Record<LocaleCode, string | null>;
    const result = await saveProduct({ id: productId, locale, values, concurrency: { ...tokens, baseline } });
    if (!result.ok) {
      if (result.error === "conflict") setConflict(true);
      return result;
    }
    if (result.created) {
      form.reset(form.getValues());
      notify.success(t("created"));
      router.push(`/admin/products/${result.id}#images`);
      return { ok: true };
    }
    if (result.editor) {
      // Keep the discount input the person used (the reloaded data carries both values).
      form.reset({ ...result.editor.values, priceMode: values.priceMode });
      savedRef.current = result.editor.saved;
      setSaved(result.editor.saved);
      setTokens(tokensOf(result.editor.concurrency));
      setSlugTouched(touchedOf(result.editor.saved));
    }
    notify.success(t("saved"));
    startTransition(() => router.refresh());
    return { ok: true };
  }

  async function remove() {
    if (productId === null) return;
    const ok = await confirm({ title: t("deleteTitle"), description: t("deleteText"), confirmLabel: tCommon("delete"), destructive: true });
    if (!ok) return;
    setDeleting(true);
    const result = await deleteProducts({ ids: [productId] });
    setDeleting(false);
    if (result.ok) {
      form.reset(form.getValues());
      notify.success(t("deleted"));
      router.push("/admin/products");
    } else if (result.error === "in_use") {
      notify.error("blocked" in result ? blockedText(result.blocked, false) : t("deleteOrdered"));
    } else {
      notify.actionError(result.error);
    }
  }

  function reload() {
    // Clean first so the unsaved-changes guard lets the reload through.
    form.reset();
    setTimeout(() => window.location.reload(), 50);
  }

  const hasErrors = (paths: readonly string[]) => paths.some((path) => path in errors);
  const sections: EditorSectionLink[] = [
    { id: "main", label: tSections("main"), hasError: hasErrors(SECTION_FIELDS.main) },
    { id: "pricing", label: tSections("pricing"), hasError: hasErrors(SECTION_FIELDS.pricing) },
    { id: "images", label: tSections("images") },
    { id: "variants", label: tSections("variants"), hasError: hasErrors(SECTION_FIELDS.variants) },
    { id: "specs", label: tSections("specs"), hasError: hasErrors(SECTION_FIELDS.specs) },
    { id: "translations", label: tSections("translations"), hasError: hasErrors(SECTION_FIELDS.translations) },
  ];

  const ordered = data.summary?.ordered ?? false;
  const deleteHintId = "product-delete-hint";

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-6">
      <SectionNav sections={sections} />
      <AdminForm form={form} onSubmit={submit} resetOnSuccess={false} aria-label={productId === null ? t("newTitle") : t("editTitle")} className="min-w-0">
        {conflict && (
          <Callout
            tone="warning"
            icon={<RotateCcw aria-hidden="true" className="size-4" />}
            action={
              <Button size="sm" icon={RotateCcw} onClick={reload}>
                {t("reload")}
              </Button>
            }
          >
            {t("conflictText")}
          </Callout>
        )}
        <MainSection form={form} options={options} />
        <PricingSection form={form} currency={currency} />
        <ImagesSection productId={productId} initial={data.images} variantImageCount={data.summary?.variantImageCount ?? 0} />
        <VariantsSection form={form} options={options} currency={currency} />
        <SpecsSection form={form} options={options} />
        <TranslationsSection
          form={form}
          productId={productId}
          options={options}
          saved={saved}
          slugTouched={slugTouched}
          onSlugTouched={onSlugTouched}
          onTranslated={onTranslated}
          onReviewed={onReviewed}
        />
        <FormActions
          cancelHref="/admin/products"
          saveLabel={productId === null ? t("create") : tCommon("save")}
          extra={
            productId !== null ? (
              <>
                <Button
                  variant="dangerGhost"
                  icon={Trash2}
                  loading={deleting}
                  disabled={ordered}
                  aria-describedby={ordered ? deleteHintId : undefined}
                  onClick={() => void remove()}
                >
                  {tCommon("delete")}
                </Button>
                {ordered && (
                  <span id={deleteHintId} className="text-xs text-muted-foreground">
                    {t("deleteOrderedHint")}
                  </span>
                )}
              </>
            ) : undefined
          }
        />
      </AdminForm>
      {dialog}
    </div>
  );
}
