"use client";

import { Trash2 } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useWatch } from "react-hook-form";
import { deletePromosAction, loadPromo, savePromo } from "@/actions/admin/promos";
import { AdminForm, useAdminForm } from "@/components/admin/form/AdminForm";
import { CategoryTreeField, DateTimeField, NumberField, SelectField, SwitchField, TextField } from "@/components/admin/form/fields";
import { FormActions } from "@/components/admin/form/FormActions";
import {
  normalizePromoCodeInput,
  PROMO_CODE_MAX,
  PROMO_TYPES,
  promoFormSchema,
  promoStatusOf,
  type PromoFormInput,
  type PromoFormOutput,
} from "@/components/admin/promos/promo-schema";
import { PROMO_STATUS_TONE } from "@/components/admin/promos/promo-ui";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { Drawer } from "@/components/admin/ui/Modal";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import type { CategoryTreeNode } from "@/components/admin/ui/tree-utils";
import { getLocaleConfig, type LocaleCode } from "@/config/site";
import type { AdminPromoRow } from "@/lib/admin/promos";

export function promoValuesOf(promo: AdminPromoRow | null): PromoFormInput {
  if (!promo) return { code: "", type: "PERCENT", value: null, minTotal: null, startsAt: null, endsAt: null, usageLimit: null, categoryId: null, isActive: true };
  return {
    code: promo.code,
    type: promo.type,
    value: promo.type === "FREE_SHIPPING" ? null : promo.value,
    minTotal: promo.minTotal,
    startsAt: promo.startsAt,
    endsAt: promo.endsAt,
    usageLimit: promo.usageLimit,
    categoryId: promo.categoryId,
    isActive: promo.isActive,
  };
}

export interface PromoDrawerProps {
  promo: AdminPromoRow | null;
  categoryTree: CategoryTreeNode[];
  onClose: () => void;
  onCreated: (promo: AdminPromoRow) => void;
  onSaved: () => void;
  onDeleted: () => void;
}

/**
 * Editor drawer of a promo code: code (upper-case), type, discount (percent 1–90 or
 * an amount; none for free delivery), minimum order, validity window, usage limit
 * (≥ uses so far), category scope (any level, clearable) and the active switch, with a
 * live status preview. Delete is refused for codes that were used.
 */
export function PromoDrawer({ promo: initialPromo, categoryTree, onClose, onCreated, onSaved, onDeleted }: PromoDrawerProps) {
  const t = useTranslations("admin.promos");
  const tCommon = useTranslations("admin.common");
  const tForm = useTranslations("admin.form");
  const format = useFormatter();
  const locale = useLocale() as LocaleCode;
  const currency = getLocaleConfig(locale).currency;
  const notify = useAdminToast();
  const { confirm, dialog } = useConfirm();
  const [promo, setPromo] = useState<AdminPromoRow | null>(initialPromo);
  const [deleting, setDeleting] = useState(false);
  const form = useAdminForm(promoFormSchema, { defaultValues: promoValuesOf(initialPromo) });
  const { control, formState } = form;
  const [type, isActive, startsAt, endsAt, usageLimit] = useWatch({ control, name: ["type", "isActive", "startsAt", "endsAt", "usageLimit"] });
  const percentSign = useMemo(() => format.number(0.01, { style: "percent", numberingSystem: "latn" }).replace(/[0-9\s  .,]/g, ""), [format]);
  const locked = deleting || formState.isSubmitting;
  // Read during render: react-hook-form only tracks isDirty for subscribed readers.
  const dirty = formState.isDirty;

  const status = promoStatusOf({
    isActive: isActive === true,
    startsAt: startsAt ?? null,
    endsAt: endsAt ?? null,
    usageLimit: typeof usageLimit === "number" && Number.isFinite(usageLimit) ? usageLimit : null,
    usedCount: promo?.usedCount ?? 0,
  });

  const askDiscard = () =>
    confirm({ title: tForm("discardTitle"), description: tForm("discardText"), confirmLabel: tForm("discard"), cancelLabel: tForm("keepEditing"), destructive: true });

  async function requestClose() {
    if (locked) return;
    if (dirty && !(await askDiscard())) return;
    onClose();
  }

  async function submit(values: PromoFormOutput) {
    const result = await savePromo({ id: promo?.id ?? null, values });
    if (!result.ok) return result;
    let fresh: AdminPromoRow | null = null;
    try {
      const loaded = await loadPromo({ id: result.id, locale });
      if (loaded.ok) fresh = loaded.promo;
    } catch {
      // keep the submitted values
    }
    if (fresh) setPromo(fresh);
    form.reset(fresh ? promoValuesOf(fresh) : form.getValues());
    notify.success(result.created ? t("toast.created") : t("toast.saved"));
    if (result.created && fresh) onCreated(fresh);
    else onSaved();
    return result;
  }

  async function remove() {
    if (!promo) return;
    const ok = await confirm({ title: t("confirm.deleteTitle", { code: promo.code }), description: t("confirm.deleteText"), confirmLabel: t("actions.delete"), destructive: true });
    if (!ok) return;
    setDeleting(true);
    try {
      const result = await deletePromosAction({ ids: [promo.id] });
      if (result.ok) {
        notify.success(t("toast.deleted"));
        onDeleted();
      } else if (result.error === "in_use" && "inUse" in result) notify.error(t("inUse", { count: result.inUse }));
      else notify.actionError(result.error);
    } catch {
      notify.actionError("unknown");
    } finally {
      setDeleting(false);
    }
  }

  const used = promo?.usedCount ?? 0;
  // Offered for used codes too: the server refuses with in_use and the toast suggests deactivating.
  const canDelete = promo !== null;

  return (
    <>
      <Drawer
        open
        onClose={() => void requestClose()}
        title={promo ? t("editor.titleEdit") : t("editor.titleNew")}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>{t("editor.statusNow")}</span>
            <StatusBadge tone={PROMO_STATUS_TONE[status]}>{t(`status.${status}`)}</StatusBadge>
          </span>
        }
        dismissible={!locked}
        size="lg"
      >
        <AdminForm form={form} onSubmit={submit} resetOnSuccess={false} aria-label={promo ? t("editor.titleEdit") : t("editor.titleNew")}>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={control}
              name="code"
              label={t("editor.code")}
              description={t("editor.codeHint")}
              maxLength={PROMO_CODE_MAX}
              normalize={normalizePromoCodeInput}
              autoComplete="off"
              dir="ltr"
              required
              className="sm:col-span-2 [&_input]:font-mono [&_input]:uppercase"
            />
            <SelectField control={control} name="type" label={t("editor.type")} options={PROMO_TYPES.map((value) => ({ value, label: t(`type.${value}`) }))} required />
            {type === "FREE_SHIPPING" ? (
              <div className="min-w-0 space-y-1.5">
                <p className="text-sm font-medium">{t("editor.value")}</p>
                <p className="flex h-10 items-center text-sm text-muted-foreground">{t("editor.freeShippingHint")}</p>
              </div>
            ) : (
              <NumberField
                key={type}
                control={control}
                name="value"
                label={t("editor.value")}
                description={type === "PERCENT" ? t("editor.percentHint") : t("editor.fixedHint")}
                decimals={type === "PERCENT" ? 0 : 2}
                fixedDecimals={type === "FIXED"}
                suffix={type === "PERCENT" ? percentSign : currency}
                required
              />
            )}
            <NumberField
              control={control}
              name="minTotal"
              label={t("editor.minTotal")}
              description={t("editor.minTotalHint")}
              decimals={2}
              fixedDecimals
              suffix={currency}
              className="sm:col-span-2"
            />
          </div>

          <section className="space-y-3 border-t border-border pt-4">
            <h3 className="text-sm font-semibold">{t("editor.schedule")}</h3>
            <p className="text-xs text-muted-foreground">{t("editor.scheduleHint")}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <DateTimeField control={control} name="startsAt" label={t("editor.startsAt")} />
              <DateTimeField control={control} name="endsAt" label={t("editor.endsAt")} />
            </div>
          </section>

          <section className="space-y-4 border-t border-border pt-4">
            <NumberField
              control={control}
              name="usageLimit"
              label={t("editor.usageLimit")}
              description={
                <>
                  <span className="block">{t("editor.usageLimitHint")}</span>
                  <span className="block font-medium text-foreground">{t("editor.usedCount", { count: used })}</span>
                </>
              }
              decimals={0}
            />
            <CategoryTreeField
              control={control}
              name="categoryId"
              label={t("editor.category")}
              description={t("editor.categoryHint")}
              tree={categoryTree}
              allowClear
              placeholder={t("editor.categoryPlaceholder")}
            />
            <SwitchField control={control} name="isActive" label={t("editor.active")} description={t("editor.activeHint")} />
          </section>

          <FormActions
            onCancel={onClose}
            saveLabel={promo ? tCommon("save") : t("editor.create")}
            extra={
              canDelete ? (
                <Button variant="dangerGhost" icon={Trash2} loading={deleting} disabled={locked} onClick={() => void remove()}>
                  {t("actions.delete")}
                </Button>
              ) : undefined
            }
          />
        </AdminForm>
      </Drawer>
      {dialog}
    </>
  );
}
