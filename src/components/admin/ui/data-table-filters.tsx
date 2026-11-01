"use client";

import { Check, ChevronDown, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useMemo, useState } from "react";
import { normalizeForSearch } from "@/components/admin/ui/tree-utils";
import { usePopover } from "@/components/admin/ui/use-popover";
import { formatDateRange, parseDateRange, type FilterDef, type FilterOption } from "@/lib/admin/table-params";

/**
 * Toolbar filter controls of DataTable. Each control is controlled by the raw
 * URL value (string | string[] | null) and reports the new raw value.
 */

const BOX =
  "flex h-10 min-w-0 items-center gap-2 rounded-sm border border-border bg-surface ps-3 text-sm focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand-700";

type SingleDef = Extract<FilterDef, { type: "select" }>;
type MultiDef = Extract<FilterDef, { type: "multiSelect" }>;
type BooleanDef = Extract<FilterDef, { type: "boolean" }>;
type DateRangeDef = Extract<FilterDef, { type: "dateRange" }>;

export function SelectFilter({ def, value, onChange, disabled }: { def: SingleDef; value: string | null; onChange: (value: string | null) => void; disabled?: boolean }) {
  const t = useTranslations("admin.table.filters");
  return (
    <label className={`${BOX} pe-1`}>
      <span className="shrink-0 text-muted-foreground">{def.label}</span>
      <select
        value={value ?? ""}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}
        className="h-full min-w-0 max-w-48 cursor-pointer truncate bg-transparent pe-1 font-medium focus:outline-none"
      >
        <option value="">{t("all")}</option>
        {def.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function BooleanFilter({ def, value, onChange, disabled }: { def: BooleanDef; value: string | null; onChange: (value: string | null) => void; disabled?: boolean }) {
  const t = useTranslations("admin.table.filters");
  return (
    <label className={`${BOX} pe-1`}>
      <span className="shrink-0 text-muted-foreground">{def.label}</span>
      <select
        value={value === "true" || value === "false" ? value : ""}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}
        className="h-full min-w-0 cursor-pointer bg-transparent pe-1 font-medium focus:outline-none"
      >
        <option value="">{t("all")}</option>
        <option value="true">{def.trueLabel ?? t("yes")}</option>
        <option value="false">{def.falseLabel ?? t("no")}</option>
      </select>
    </label>
  );
}

export function DateRangeFilter({ def, value, onChange, disabled }: { def: DateRangeDef; value: string | null; onChange: (value: string | null) => void; disabled?: boolean }) {
  const t = useTranslations("admin.table.filters");
  const labelId = useId();
  const range = parseDateRange(value) ?? { from: null, to: null };
  const update = (next: { from: string | null; to: string | null }) => {
    const encoded = formatDateRange(next);
    onChange(encoded === "" ? null : encoded);
  };
  return (
    <div role="group" aria-labelledby={labelId} className={`${BOX} flex-wrap pe-2 sm:flex-nowrap`}>
      <span id={labelId} className="shrink-0 text-muted-foreground">
        {def.label}
      </span>
      <label className="flex items-center gap-1">
        <span className="sr-only">{t("from")}</span>
        <input
          type="date"
          value={range.from ?? ""}
          max={range.to ?? undefined}
          disabled={disabled}
          onChange={(event) => update({ from: event.target.value || null, to: range.to })}
          className="h-8 min-w-0 bg-transparent font-medium focus:outline-none"
        />
      </label>
      <span aria-hidden="true" className="text-muted-foreground">
        –
      </span>
      <label className="flex items-center gap-1">
        <span className="sr-only">{t("to")}</span>
        <input
          type="date"
          value={range.to ?? ""}
          min={range.from ?? undefined}
          disabled={disabled}
          onChange={(event) => update({ from: range.from, to: event.target.value || null })}
          className="h-8 min-w-0 bg-transparent font-medium focus:outline-none"
        />
      </label>
    </div>
  );
}

/** Popover with checkboxes; changes apply immediately. */
export function MultiSelectFilter({ def, value, onChange, disabled }: { def: MultiDef; value: readonly string[]; onChange: (value: string[]) => void; disabled?: boolean }) {
  const t = useTranslations("admin.table.filters");
  const popover = usePopover();
  const [query, setQuery] = useState("");
  const searchable = def.searchable ?? def.options.length > 8;
  const selected = useMemo(() => new Set(value), [value]);
  const shown: readonly FilterOption[] = useMemo(() => {
    const needle = normalizeForSearch(query);
    return needle === "" ? def.options : def.options.filter((option) => normalizeForSearch(option.label).includes(needle));
  }, [def.options, query]);
  const selectedLabels = def.options.filter((option) => selected.has(option.value)).map((option) => option.label);

  const toggle = (optionValue: string) => {
    const next = selected.has(optionValue) ? value.filter((item) => item !== optionValue) : [...value, optionValue];
    onChange(next);
  };

  return (
    <div className="relative" onKeyDown={popover.panelKeyDown} onBlurCapture={popover.onBlurCapture}>
      <button
        ref={popover.triggerRef}
        type="button"
        disabled={disabled}
        aria-expanded={popover.open}
        aria-controls={popover.open ? popover.panelId : undefined}
        aria-haspopup="true"
        onClick={popover.toggle}
        className={`${BOX} pe-2 hover:bg-surface-muted disabled:opacity-50 ${selected.size > 0 ? "border-brand-300" : ""}`}
      >
        <span className="shrink-0 text-muted-foreground">{def.label}</span>
        <span className="min-w-0 truncate font-medium">
          {selected.size === 0 ? t("all") : selected.size === 1 ? selectedLabels[0] : t("selectedCount", { count: selected.size })}
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {popover.open && (
        <div
          ref={popover.panelRef}
          id={popover.panelId}
          role="group"
          aria-label={def.label}
          className="absolute start-0 top-full z-30 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-md border border-border bg-surface p-2 shadow-lg"
        >
          {searchable && (
            <label className="mb-2 flex h-9 items-center gap-2 rounded-sm border border-border px-2 focus-within:outline-2 focus-within:outline-brand-700">
              <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="sr-only">{t("searchOptions")}</span>
              <input
                type="search"
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("searchOptions")}
                className="h-full min-w-0 flex-1 bg-transparent text-sm focus:outline-none"
              />
            </label>
          )}
          <ul className="max-h-64 space-y-0.5 overflow-y-auto">
            {shown.map((option, index) => (
              <li key={option.value}>
                <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-surface-muted has-focus-visible:bg-surface-muted">
                  <input
                    type="checkbox"
                    autoFocus={!searchable && index === 0}
                    checked={selected.has(option.value)}
                    onChange={() => toggle(option.value)}
                    className="size-4 shrink-0 accent-brand-700 focus-visible:outline-2 focus-visible:outline-brand-700"
                  />
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  {selected.has(option.value) && <Check aria-hidden="true" className="size-4 shrink-0 text-brand-700" />}
                </label>
              </li>
            ))}
            {shown.length === 0 && <li className="px-2 py-3 text-center text-sm text-muted-foreground">{t("noOptions")}</li>}
          </ul>
          {selected.size > 0 && (
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-2">
              <span className="text-xs text-muted-foreground tabular-nums">{t("selectedCount", { count: selected.size })}</span>
              <button
                type="button"
                onClick={() => onChange([])}
                className="rounded-sm px-2 py-1 text-sm font-medium text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-700"
              >
                {t("clear")}
              </button>
            </div>
          )}
          <span className="sr-only" aria-live="polite">
            {t("selectedCount", { count: selected.size })}
          </span>
        </div>
      )}
    </div>
  );
}
