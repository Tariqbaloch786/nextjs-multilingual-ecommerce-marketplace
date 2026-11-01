"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { CheckCheck, ExternalLink, Languages, PenLine, Sparkles } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { createContext, useContext, useMemo, useState, useTransition, type ReactNode } from "react";
import { bulkMarkReviewed, bulkTranslate, markReviewedAction, translateEntityAction, type TranslationActionFailure } from "@/actions/admin/translations";
import { InlineTranslationCell } from "@/components/admin/translations/InlineTranslationCell";
import { LocaleStatusChips } from "@/components/admin/translations/LocaleStatusChips";
import { BULK_TRANSLATE_CHUNK, TRANSLATIONS_TABLE } from "@/components/admin/translations/table-config";
import { TranslationEditorDrawer, type EditorChange, type EditorTarget } from "@/components/admin/translations/TranslationEditorDrawer";
import { useTranslationFeedback } from "@/components/admin/translations/use-translation-feedback";
import { Button } from "@/components/admin/ui/Button";
import { DataTable, type BulkAction, type BulkActionResult } from "@/components/admin/ui/DataTable";
import { LOCALE_CODES, getLocaleConfig, type LocaleCode } from "@/config/site";
import { Link, useRouter } from "@/i18n/navigation";
import {
  SOURCE_LOCALE,
  TARGET_LOCALES,
  getEntityDef,
  translationStatusOf,
  type TranslatableType,
  type TranslationStatus,
} from "@/lib/admin/translatable";
import type { FilterDef } from "@/lib/admin/table-params";
import type { TranslationIssueRow } from "@/lib/admin/translations";

type Target = NonNullable<TranslationIssueRow["target"]>;

/** A list row with local (optimistic / saved) changes applied; `serverTarget` is the unpatched value. */
interface ViewRow extends TranslationIssueRow {
  serverTarget: TranslationIssueRow["target"];
}

interface RowPatch {
  statuses?: Record<LocaleCode, TranslationStatus>;
  target?: Target;
}

type RowAction = "translate" | "review";

interface TableActions {
  focus: LocaleCode | null;
  busy: { key: string; action: RowAction } | null;
  openEditor: (row: ViewRow) => void;
  translateMissing: (row: ViewRow) => void;
  markReviewed: (row: ViewRow) => void;
  patch: (key: string, patch: RowPatch | null) => void;
  /** Re-renders the server page (completion bars, list) in a transition. */
  refresh: () => void;
}

const ActionsContext = createContext<TableActions | null>(null);

function useTableActions(): TableActions {
  const context = useContext(ActionsContext);
  if (!context) throw new Error("TranslationsTable cells must render inside the table");
  return context;
}

/** Target locales a row action works on (the filtered language, or every target language). */
const scopeOf = (focus: LocaleCode | null): readonly LocaleCode[] => (focus && focus !== SOURCE_LOCALE ? [focus] : TARGET_LOCALES);

const rowName = (row: TranslationIssueRow, untitled: string) => row.label ?? untitled;

// ---------------------------------------------------------------------------
// Cells (module-level components so their identity is stable across renders)
// ---------------------------------------------------------------------------

function Thumb({ row }: { row: TranslationIssueRow }) {
  if (row.thumbUrl) {
    return <Image src={row.thumbUrl} alt="" width={40} height={40} unoptimized className="size-10 shrink-0 rounded-xs border border-border object-cover" />;
  }
  if (row.swatch) {
    return <span aria-hidden="true" className="size-10 shrink-0 rounded-full border border-border" style={{ backgroundColor: row.swatch }} />;
  }
  return (
    <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-xs border border-border bg-surface-muted text-muted-foreground">
      <Languages className="size-4" />
    </span>
  );
}

function EntityCell({ row }: { row: ViewRow }) {
  const t = useTranslations("admin.translations");
  const tEntities = useTranslations("admin.entities");
  const type = tEntities(row.type);
  return (
    <div className="flex min-w-0 items-center gap-3 text-start">
      <Thumb row={row} />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-normal text-muted-foreground">
          {type} · {t("idLabel", { id: row.id })}
        </p>
        <p lang={row.label ? "en" : undefined} className="truncate font-medium">
          {rowName(row, t("untitled", { id: row.id }))}
        </p>
        {row.secondary && (
          <p lang="en" className="truncate text-xs font-normal text-muted-foreground">
            {row.secondary}
          </p>
        )}
      </div>
      {row.editHref && (
        <Link
          href={row.editHref}
          title={t("openEditor", { type })}
          className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          <ExternalLink aria-hidden="true" className="size-4" />
          <span className="sr-only">{t("openEditor", { type })}</span>
        </Link>
      )}
    </div>
  );
}

function LanguagesCell({ row }: { row: ViewRow }) {
  const { focus } = useTableActions();
  return <LocaleStatusChips statuses={row.statuses} focus={focus} />;
}

function InlineCell({ row, locale }: { row: ViewRow; locale: LocaleCode }) {
  const t = useTranslations("admin.translations");
  const { patch } = useTableActions();
  const def = getEntityDef(row.type);
  const field = def.fields.find((f) => f.name === def.labelField);
  if (!field) return null;
  const serverValue = row.serverTarget?.values[field.name] ?? "";
  const current: Target = row.target ?? { locale, exists: false, needsReview: false, values: {} };

  return (
    <InlineTranslationCell
      // Remount only when the SERVER value changes (after a refresh), not on local saves.
      key={`${row.key}:${locale}:${serverValue}`}
      type={row.type}
      id={row.id}
      locale={locale}
      field={field}
      initialValue={current.values[field.name] ?? ""}
      source={row.source[field.name] ?? null}
      rowName={rowName(row, t("untitled", { id: row.id }))}
      onOptimistic={(value) => {
        if (!current.exists) return;
        const values = { ...current.values, [field.name]: value === "" ? null : value };
        const status = translationStatusOf(row.type, { needsReview: current.needsReview, values });
        patch(row.key, { statuses: { ...row.statuses, [locale]: status }, target: { ...current, values } });
      }}
      onSaved={(result) => {
        const values: Target["values"] = {};
        for (const name of Object.keys(row.source)) values[name] = result.values[name] ?? null;
        patch(row.key, { statuses: result.statuses, target: { locale, exists: true, needsReview: result.needsReview, values } });
      }}
      onReverted={() => patch(row.key, { statuses: row.statuses, target: current })}
    />
  );
}

function ActionsCell({ row }: { row: ViewRow }) {
  const t = useTranslations("admin.translations");
  const { focus, busy, openEditor, translateMissing, markReviewed } = useTableActions();
  const scope = scopeOf(focus);
  const name = rowName(row, t("untitled", { id: row.id }));
  const sourceReady = row.statuses[SOURCE_LOCALE] !== "missing";
  const canTranslate = sourceReady && scope.some((locale) => row.statuses[locale] === "missing");
  const reviewScope = focus ? [focus] : LOCALE_CODES;
  const canReview = reviewScope.some((locale) => row.statuses[locale] === "needsReview");
  const rowBusy = busy?.key === row.key;
  return (
    <div className="flex items-center justify-end gap-1">
      <Button size="iconSm" variant="ghost" icon={PenLine} aria-label={t("rowActions.editFor", { name })} title={t("rowActions.edit")} onClick={() => openEditor(row)} />
      <Button
        size="iconSm"
        variant="ghost"
        icon={Sparkles}
        aria-label={t("rowActions.translateMissingFor", { name })}
        title={t("rowActions.translateMissing")}
        loading={rowBusy && busy?.action === "translate"}
        disabled={!canTranslate || busy !== null}
        onClick={() => translateMissing(row)}
      />
      <Button
        size="iconSm"
        variant="ghost"
        icon={CheckCheck}
        aria-label={t("rowActions.markReviewedFor", { name })}
        title={t("rowActions.markReviewed")}
        loading={rowBusy && busy?.action === "review"}
        disabled={!canReview || busy !== null}
        onClick={() => markReviewed(row)}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Table
// ---------------------------------------------------------------------------

export interface TranslationsTableProps {
  rows: TranslationIssueRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** Language filter: its values are editable inline and row actions work on it only. */
  focusLocale: LocaleCode | null;
  /** Entity type filter (decides the inline column's field label). */
  typeFilter: TranslatableType | null;
  /** Toolbar filters (type, locale) with translated labels, built by the page. */
  filters: FilterDef<"type" | "locale">[];
  emptyState?: ReactNode;
}

/**
 * The Translations table: one row per entity with per-language status chips, inline
 * editing of the main text when a language is selected, row actions (edit all
 * languages in a drawer, translate missing, mark reviewed) and bulk actions.
 */
export function TranslationsTable({ rows, total, page, pageSize, pageCount, focusLocale, typeFilter, filters, emptyState }: TranslationsTableProps) {
  const t = useTranslations("admin.translations");
  const router = useRouter();
  const [, startTransition] = useTransition();
  const { failure, messageOf, notify } = useTranslationFeedback();
  const [patchState, setPatchState] = useState<{ source: TranslationIssueRow[]; patches: Record<string, RowPatch> }>({ source: rows, patches: {} });
  const patches = useMemo(() => (patchState.source === rows ? patchState.patches : {}), [patchState, rows]);
  const [busy, setBusy] = useState<TableActions["busy"]>(null);
  const [editor, setEditor] = useState<EditorTarget | null>(null);

  const viewRows = useMemo<ViewRow[]>(
    () =>
      rows.map((row) => {
        const patch = patches[row.key];
        const statuses = patch?.statuses ?? row.statuses;
        return {
          ...row,
          statuses,
          target: patch?.target ?? row.target,
          issueLocales: LOCALE_CODES.filter((locale) => statuses[locale] !== "translated"),
          serverTarget: row.target,
        };
      }),
    [rows, patches],
  );

  const actions = useMemo<TableActions>(() => {
    const refresh = () => startTransition(() => router.refresh());
    const patch = (key: string, next: RowPatch | null) =>
      setPatchState((current) => {
        const base = current.source === rows ? current.patches : {};
        const merged = { ...base };
        if (next) merged[key] = { ...base[key], ...next };
        else delete merged[key];
        return { source: rows, patches: merged };
      });
    return {
      focus: focusLocale,
      busy,
      patch,
      refresh,
      openEditor: (row) => setEditor({ type: row.type, id: row.id, locale: focusLocale ?? row.issueLocales.find((locale) => locale !== SOURCE_LOCALE) ?? null }),
      translateMissing: (row) => {
        setBusy({ key: row.key, action: "translate" });
        void translateEntityAction({ type: row.type, id: row.id, mode: "missing", locales: focusLocale && focusLocale !== SOURCE_LOCALE ? [focusLocale] : undefined }).then(
          (result) => {
            setBusy(null);
            if (!result.ok) {
              failure(result);
              return;
            }
            notify.success(t("bulk.translatedDone", { count: result.translated.length }));
            const focused = focusLocale ? result.translated.find((entry) => entry.locale === focusLocale) : undefined;
            patch(row.key, {
              statuses: result.statuses,
              ...(focused && focusLocale
                ? { target: { locale: focusLocale, exists: true, needsReview: true, values: Object.fromEntries(Object.keys(row.source).map((name) => [name, focused.values[name] ?? null])) } }
                : {}),
            });
            if (result.translated.length > 0) refresh();
          },
        );
      },
      markReviewed: (row) => {
        setBusy({ key: row.key, action: "review" });
        void markReviewedAction({ type: row.type, id: row.id, locales: focusLocale ? [focusLocale] : undefined }).then((result) => {
          setBusy(null);
          if (!result.ok) {
            failure(result);
            return;
          }
          notify.success(t("bulk.reviewedDone", { count: result.updated }));
          patch(row.key, { statuses: result.statuses, ...(row.target ? { target: { ...row.target, needsReview: false } } : {}) });
          refresh();
        });
      },
    };
  }, [rows, busy, focusLocale, failure, notify, t, router]);

  const failureResult = (result: TranslationActionFailure): BulkActionResult => ({ ok: false, error: result.error, message: messageOf(result) ?? undefined });
  const language = focusLocale ? getLocaleConfig(focusLocale).nativeName : null;
  const translateLocales = focusLocale && focusLocale !== SOURCE_LOCALE ? [focusLocale] : undefined;

  const bulkActions: BulkAction[] = [
    {
      id: "translate",
      label: language && translateLocales ? t("bulk.translateMissingIn", { language }) : t("bulk.translateMissing"),
      icon: Sparkles,
      onRun: async (ids) => {
        let written = 0;
        let noSource = 0;
        for (let start = 0; start < ids.length; start += BULK_TRANSLATE_CHUNK) {
          const result = await bulkTranslate({ keys: ids.slice(start, start + BULK_TRANSLATE_CHUNK), mode: "missing", locales: translateLocales });
          if (!result.ok) return failureResult(result);
          written += result.rows;
          noSource += result.failed.length;
        }
        if (noSource > 0) notify.info(t("bulk.noSource", { count: noSource }));
        return { ok: true, message: t("bulk.translatedDone", { count: written }) };
      },
    },
    {
      id: "review",
      label: language ? t("bulk.markReviewedIn", { language }) : t("bulk.markReviewed"),
      icon: CheckCheck,
      onRun: async (ids) => {
        const result = await bulkMarkReviewed({ keys: ids, locales: focusLocale ? [focusLocale] : undefined });
        return result.ok ? { ok: true, message: t("bulk.reviewedDone", { count: result.updated }) } : failureResult(result);
      },
    },
  ];

  const tFields = useTranslations("admin.translations.fields");
  const columns = useMemo<ColumnDef<ViewRow>[]>(() => {
    const inlineField = typeFilter ? getEntityDef(typeFilter).labelField : "name";
    const list: ColumnDef<ViewRow>[] = [
      {
        id: "entity",
        header: t("columns.entity"),
        cell: ({ row }) => <EntityCell row={row.original} />,
        meta: { rowHeader: true, sortId: "id", sortDescFirst: true, cellClassName: "min-w-60 max-w-sm" },
      },
      {
        id: "languages",
        header: t("columns.languages"),
        cell: ({ row }) => <LanguagesCell row={row.original} />,
        meta: { cellClassName: "min-w-52" },
      },
    ];
    if (focusLocale) {
      const locale = focusLocale;
      list.push({
        id: "inline",
        header: t("columns.inLanguage", {
          field: tFields(inlineField === "title" ? "title" : inlineField === "value" ? "value" : inlineField === "altText" ? "altText" : "name"),
          language: getLocaleConfig(locale).nativeName,
        }),
        cell: ({ row }) => <InlineCell row={row.original} locale={locale} />,
        meta: { cellClassName: "min-w-56" },
      });
    }
    list.push({
      id: "actions",
      header: () => <span className="sr-only">{t("columns.actions")}</span>,
      cell: ({ row }) => <ActionsCell row={row.original} />,
      meta: { align: "end" },
    });
    return list;
  }, [focusLocale, typeFilter, t, tFields]);

  return (
    <ActionsContext.Provider value={actions}>
      <DataTable
        config={TRANSLATIONS_TABLE}
        columns={columns}
        rows={viewRows}
        total={total}
        page={page}
        pageSize={pageSize}
        pageCount={pageCount}
        getRowId={(row) => row.key}
        getRowLabel={(row) => rowName(row, t("untitled", { id: row.id }))}
        filters={filters}
        searchPlaceholder={t("searchPlaceholder")}
        bulkActions={bulkActions}
        emptyState={emptyState}
        caption={t("tableCaption")}
      />
      {editor && (
        <TranslationEditorDrawer
          key={`${editor.type}:${editor.id}`}
          target={editor}
          onChange={(key, change: EditorChange) => {
            const focused = focusLocale ? change.locales[focusLocale] : undefined;
            const row = viewRows.find((candidate) => candidate.key === key);
            actions.patch(key, {
              statuses: change.statuses,
              ...(focused && focusLocale && row
                ? { target: { locale: focusLocale, exists: focused.exists, needsReview: focused.needsReview, values: Object.fromEntries(Object.keys(row.source).map((name) => [name, focused.values[name] ?? null])) } }
                : {}),
            });
          }}
          onClose={(changed) => {
            setEditor(null);
            if (changed) actions.refresh();
          }}
        />
      )}
    </ActionsContext.Provider>
  );
}
