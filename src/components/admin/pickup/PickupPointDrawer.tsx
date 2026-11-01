"use client";

import { CheckCheck, ExternalLink, Languages, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useWatch } from "react-hook-form";
import { deletePickupPointsAction, loadPickupPointEditor, savePickupPoint } from "@/actions/admin/pickup-points";
import { markReviewedAction, translateEntityAction } from "@/actions/admin/translations";
import { AdminForm, useAdminForm } from "@/components/admin/form/AdminForm";
import { NumberField, SwitchField, TextField } from "@/components/admin/form/fields";
import { FormActions } from "@/components/admin/form/FormActions";
import {
  COORDINATE_DECIMALS,
  emptyPickupPointValues,
  PICKUP_FIELD_MAX,
  PICKUP_FIELDS,
  pickupPointFormSchema,
  type PickupField,
  type PickupPointFormInput,
  type PickupPointFormOutput,
} from "@/components/admin/pickup/pickup-schema";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { useTranslationFeedback } from "@/components/admin/translations/use-translation-feedback";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { Drawer } from "@/components/admin/ui/Modal";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import { TranslationTabs } from "@/components/admin/ui/TranslationTabs";
import { DEFAULT_LOCALE, LOCALE_CODES, type LocaleCode } from "@/config/site";
import type { PickupPointEditorData, PickupPointLocaleState } from "@/lib/admin/pickup-points";
import { statusesOf, type TranslationRowState, type TranslationStatus } from "@/lib/admin/translatable";

/** Form values of a saved point (empty strings for absent translations). */
export function pickupValuesOf(data: PickupPointEditorData | null): PickupPointFormInput {
  if (!data) return emptyPickupPointValues();
  const translations = {} as PickupPointFormInput["translations"];
  for (const code of LOCALE_CODES) {
    const values = data.translations[code].values;
    translations[code] = { name: values.name ?? "", address: values.address ?? "", hours: values.hours ?? "" };
  }
  return { isActive: data.isActive, lat: data.lat, lng: data.lng, translations };
}

const textOf = (value: string | null | undefined): string => (value ?? "").trim();

type SavedTranslations = Record<LocaleCode, PickupPointLocaleState>;

/** Live status of every locale from the form values (same rule as the server and the Translations page). */
function liveStatuses(values: PickupPointFormInput["translations"] | undefined, saved: SavedTranslations | null): Record<LocaleCode, TranslationStatus> {
  const rows: Partial<Record<LocaleCode, TranslationRowState>> = {};
  for (const code of LOCALE_CODES) {
    const current = values?.[code];
    const text = Object.fromEntries(PICKUP_FIELDS.map((field) => [field, textOf(current?.[field])])) as Record<PickupField, string>;
    if (PICKUP_FIELDS.every((field) => text[field] === "")) continue;
    const before = saved?.[code];
    // A flagged row stays amber until this locale is edited (or marked reviewed).
    const unchanged = before?.exists === true && PICKUP_FIELDS.every((field) => textOf(before.values[field]) === text[field]);
    rows[code] = { needsReview: unchanged && before.needsReview, values: text };
  }
  return statusesOf("pickupPoint", rows);
}

export interface PickupPointDrawerProps {
  /** The saved point, or null for a new one. */
  data: PickupPointEditorData | null;
  onClose: () => void;
  /** After a create: the new id (the parent switches the URL to ?edit={id}). */
  onCreated: (data: PickupPointEditorData) => void;
  /** Saved / changed: the parent refreshes the list. */
  onSaved: () => void;
  onDeleted: () => void;
}

/**
 * Editor drawer of a pickup point: active switch, coordinates, and name / address /
 * opening hours per language in translation tabs with live status dots, "Translate
 * from English" / "Translate N missing" (saved points), "Mark reviewed" for flagged
 * languages, and Delete (refused while orders reference the point).
 */
export function PickupPointDrawer({ data: initialData, onClose, onCreated, onSaved, onDeleted }: PickupPointDrawerProps) {
  const t = useTranslations("admin.pickupPoints");
  const tCommon = useTranslations("admin.common");
  const tForm = useTranslations("admin.form");
  const notify = useAdminToast();
  const { failure } = useTranslationFeedback();
  const { confirm, dialog } = useConfirm();
  const [data, setData] = useState<PickupPointEditorData | null>(initialData);
  const [saved, setSaved] = useState<SavedTranslations | null>(initialData?.translations ?? null);
  const [locale, setLocale] = useState<LocaleCode>(DEFAULT_LOCALE);
  const [busyLocale, setBusyLocale] = useState<LocaleCode | "all" | null>(null);
  const [busy, setBusy] = useState<"delete" | "review" | null>(null);
  const form = useAdminForm(pickupPointFormSchema, { defaultValues: pickupValuesOf(initialData) });
  const { control, formState } = form;
  const translations = useWatch({ control, name: "translations" });
  const lat = useWatch({ control, name: "lat" });
  const lng = useWatch({ control, name: "lng" });
  const statuses = useMemo(() => liveStatuses(translations, saved), [translations, saved]);
  const errorLocales = useMemo(() => {
    const errors = formState.errors.translations;
    return errors ? LOCALE_CODES.filter((code) => errors[code] !== undefined) : [];
  }, [formState.errors.translations]);
  const locked = busy !== null || busyLocale !== null || formState.isSubmitting;
  // Read during render: react-hook-form only tracks isDirty for subscribed readers.
  const dirty = formState.isDirty;

  const askDiscard = () =>
    confirm({ title: tForm("discardTitle"), description: tForm("discardText"), confirmLabel: tForm("discard"), cancelLabel: tForm("keepEditing"), destructive: true });

  async function requestClose() {
    if (locked) return;
    if (dirty && !(await askDiscard())) return;
    onClose();
  }

  /** Reloads the saved state (values, needsReview, order count) after a write. */
  async function reload(id: number): Promise<PickupPointEditorData | null> {
    try {
      const result = await loadPickupPointEditor({ id });
      if (result.ok) {
        setData(result.point);
        setSaved(result.point.translations);
        return result.point;
      }
      notify.actionError(result.error);
    } catch {
      notify.actionError("unknown");
    }
    return null;
  }

  async function submit(values: PickupPointFormOutput) {
    const result = await savePickupPoint({ id: data?.id ?? null, values });
    if (!result.ok) return result;
    const fresh = await reload(result.id);
    form.reset(fresh ? pickupValuesOf(fresh) : form.getValues());
    notify.success(result.created ? t("toast.created") : t("toast.saved"));
    if (result.created && fresh) onCreated(fresh);
    else onSaved();
    return result;
  }

  /** Puts machine-translated rows (already stored with needsReview) into the form without touching other locales. */
  function applyTranslated(rows: { locale: LocaleCode; values: Record<string, string | null> }[]) {
    if (!data) return;
    const nextSaved: SavedTranslations = { ...(saved ?? data.translations) };
    for (const row of rows) {
      const values = { name: row.values.name ?? null, address: row.values.address ?? null, hours: row.values.hours ?? null };
      for (const field of PICKUP_FIELDS) form.resetField(`translations.${row.locale}.${field}`, { defaultValue: values[field] ?? "" });
      nextSaved[row.locale] = { exists: true, needsReview: true, values };
    }
    setSaved(nextSaved);
  }

  async function translate(mode: LocaleCode[] | "missing") {
    if (!data) return;
    setBusyLocale(mode === "missing" ? "all" : mode[0]);
    try {
      // "missing" only for languages that are empty in the form too, so unsaved typing is never overwritten.
      const missing = LOCALE_CODES.filter((code) => code !== DEFAULT_LOCALE && statuses[code] === "missing");
      const result = await translateEntityAction(
        mode === "missing" ? { type: "pickupPoint", id: data.id, mode, locales: missing } : { type: "pickupPoint", id: data.id, mode },
      );
      if (!result.ok) {
        failure(result);
        return;
      }
      applyTranslated(result.translated);
      notify.success(t("toast.translated", { count: result.translated.length }));
      onSaved();
    } catch {
      notify.actionError("unknown");
    } finally {
      setBusyLocale(null);
    }
  }

  async function markReviewed(code: LocaleCode) {
    if (!data) return;
    setBusy("review");
    try {
      const result = await markReviewedAction({ type: "pickupPoint", id: data.id, locales: [code] });
      if (!result.ok) {
        failure(result);
        return;
      }
      setSaved((current) => (current ? { ...current, [code]: { ...current[code], needsReview: false } } : current));
      notify.success(t("toast.markedReviewed"));
      onSaved();
    } catch {
      notify.actionError("unknown");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!data) return;
    const ok = await confirm({ title: t("confirm.deleteTitle"), description: t("confirm.deleteText"), confirmLabel: t("actions.delete"), destructive: true });
    if (!ok) return;
    setBusy("delete");
    try {
      const result = await deletePickupPointsAction({ ids: [data.id] });
      if (result.ok) {
        notify.success(t("toast.deleted"));
        onDeleted();
      } else if (result.error === "in_use" && "inUse" in result) {
        notify.error(t("inUse", { count: result.inUse }));
      } else {
        notify.actionError(result.error);
      }
    } catch {
      notify.actionError("unknown");
    } finally {
      setBusy(null);
    }
  }

  const flagged = data !== null && statuses[locale] === "needsReview";
  const hasCoordinates = typeof lat === "number" && Number.isFinite(lat) && typeof lng === "number" && Number.isFinite(lng);
  const mapHref = hasCoordinates ? `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}` : null;

  return (
    <>
      <Drawer
        open
        onClose={() => void requestClose()}
        title={data ? t("editor.titleEdit") : t("editor.titleNew")}
        description={
          data ? (
            <span className="flex flex-wrap items-center gap-2">
              <StatusBadge tone={data.isActive ? "success" : "neutral"}>{data.isActive ? tCommon("active") : tCommon("inactive")}</StatusBadge>
              <span>{t("editor.usedBy", { count: data.ordersCount })}</span>
            </span>
          ) : undefined
        }
        dismissible={!locked}
        size="lg"
      >
        <AdminForm form={form} onSubmit={submit} resetOnSuccess={false} aria-label={data ? t("editor.titleEdit") : t("editor.titleNew")}>
          <section className="space-y-4">
            <SwitchField control={control} name="isActive" label={t("editor.active")} description={t("editor.activeHint")} />
          </section>

          <section className="space-y-3 border-t border-border pt-4">
            <h3 className="text-sm font-semibold">{t("editor.location")}</h3>
            <p className="text-xs text-muted-foreground">{t("editor.coordinatesHint")}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberField control={control} name="lat" label={t("editor.lat")} decimals={COORDINATE_DECIMALS} placeholder="55.751244" />
              <NumberField control={control} name="lng" label={t("editor.lng")} decimals={COORDINATE_DECIMALS} placeholder="37.618423" />
            </div>
            {mapHref && (
              <a
                href={mapHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-700"
              >
                {t("actions.openMap")}
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </a>
            )}
          </section>

          <section className="space-y-3 border-t border-border pt-4">
            <h3 className="text-sm font-semibold">{t("editor.texts")}</h3>
            <p className="text-xs text-muted-foreground">{t("editor.textsHint")}</p>
            <TranslationTabs
              locales={LOCALE_CODES}
              statuses={statuses}
              value={locale}
              onChange={setLocale}
              errorLocales={errorLocales}
              busyLocale={busyLocale}
              onTranslate={data ? (code) => translate([code]) : undefined}
              onTranslateAllMissing={data ? () => translate("missing") : undefined}
            >
              <div key={locale} className="space-y-4">
                {!data && locale !== DEFAULT_LOCALE && (
                  <p className="flex items-start gap-2 rounded-sm border border-border bg-surface-muted px-3 py-2 text-xs text-muted-foreground">
                    <Languages aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                    <span>{t("editor.translateSaveFirst")}</span>
                  </p>
                )}
                {flagged && (
                  <div role="note" className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    <span className="min-w-0 flex-[1_1_14rem]">{t("editor.needsReview")}</span>
                    <Button size="sm" icon={CheckCheck} loading={busy === "review"} disabled={locked} onClick={() => void markReviewed(locale)}>
                      {t("editor.markReviewed")}
                    </Button>
                  </div>
                )}
                <TextField control={control} name={`translations.${locale}.name`} label={t("editor.name")} lang={locale} maxLength={PICKUP_FIELD_MAX} required={locale === DEFAULT_LOCALE} />
                <TextField control={control} name={`translations.${locale}.address`} label={t("editor.address")} lang={locale} maxLength={PICKUP_FIELD_MAX} required={locale === DEFAULT_LOCALE} />
                <TextField
                  control={control}
                  name={`translations.${locale}.hours`}
                  label={t("editor.hours")}
                  placeholder={t("editor.hoursPlaceholder")}
                  lang={locale}
                  maxLength={PICKUP_FIELD_MAX}
                  required={locale === DEFAULT_LOCALE}
                />
              </div>
            </TranslationTabs>
          </section>

          <FormActions
            onCancel={onClose}
            saveLabel={data ? tCommon("save") : t("editor.create")}
            extra={
              data ? (
                <Button variant="dangerGhost" icon={Trash2} loading={busy === "delete"} disabled={locked} onClick={() => void remove()}>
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
