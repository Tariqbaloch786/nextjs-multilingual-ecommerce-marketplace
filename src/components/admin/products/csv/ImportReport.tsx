"use client";

import { AlertTriangle, CircleX, Info, Search } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useId, useMemo, useState } from "react";
import { Pagination } from "@/components/admin/ui/Pagination";
import { StatusBadge, type BadgeTone } from "@/components/admin/ui/StatusBadge";
import type { CsvDelimiterChar, CsvFileReport, CsvMessage, CsvRowAction, CsvRowReport } from "./csv-shared";

type Filter = "all" | CsvRowAction;
const FILTERS: readonly Filter[] = ["all", "error", "create", "update", "unchanged"];
const PAGE_SIZES = [20, 50, 100] as const;

const ACTION_TONE: Record<CsvRowAction, BadgeTone> = { create: "success", update: "info", unchanged: "neutral", error: "danger" };
const DELIMITER_KEY: Record<CsvDelimiterChar, "comma" | "semicolon" | "tab"> = { ",": "comma", ";": "semicolon", "\t": "tab" };

/** Translated text of a report message (admin.productCsv.errors.* / warnings.*). */
export function useCsvMessageText(): (message: CsvMessage) => string {
  const t = useTranslations("admin.productCsv");
  return useCallback(
    (message: CsvMessage) => (message.level === "error" ? t(`errors.${message.code}`, message.values) : t(`warnings.${message.code}`, message.values)),
    [t],
  );
}

const LEVEL_ICON = { error: CircleX, warning: AlertTriangle, info: Info } as const;
const LEVEL_CLASS = { error: "text-danger", warning: "text-amber-600", info: "text-sky-600" } as const;

/** Errors first, then warnings, then notes; each with an icon and a spoken level. */
export function CsvMessageList({ messages, className }: { messages: readonly CsvMessage[]; className?: string }) {
  const t = useTranslations("admin.productCsv.report.level");
  const text = useCsvMessageText();
  if (messages.length === 0) return null;
  const order = { error: 0, warning: 1, info: 2 } as const;
  const sorted = [...messages].sort((a, b) => order[a.level] - order[b.level]);
  return (
    <ul className={`space-y-1 ${className ?? ""}`}>
      {sorted.map((message, index) => {
        const Icon = LEVEL_ICON[message.level];
        return (
          <li key={index} className="flex min-w-0 items-start gap-1.5">
            <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${LEVEL_CLASS[message.level]}`} />
            <span className="min-w-0 wrap-break-word">
              <span className="sr-only">{t(message.level)}: </span>
              {text(message)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * One file of the dry-run / commit report: name, separator, row counts that double as
 * filters, file-level messages, SKU search and the row table (row number, SKU, result,
 * translated messages, changed columns) paged on the client.
 */
export function FileReportCard({ file, label }: { file: CsvFileReport; label: string }) {
  const t = useTranslations("admin.productCsv.report");
  const format = useFormatter();
  const id = useId();
  const [filter, setFilter] = useState<Filter>(file.counts.error > 0 ? "error" : "all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(50);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return file.rows.filter(
      (row) =>
        (filter === "all" || row.action === filter) &&
        (needle === "" || row.sku.toLowerCase().includes(needle) || (row.productSku ?? "").toLowerCase().includes(needle)),
    );
  }, [file.rows, filter, query]);
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);
  const countOf = (value: Filter) => (value === "all" ? file.totalRows : file.counts[value]);

  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 rounded-md border border-border bg-surface">
      <header className="border-b border-border px-4 py-3">
        <h3 id={`${id}-title`} className="text-base font-semibold">
          {label}
        </h3>
        <p className="mt-0.5 text-sm text-muted-foreground wrap-break-word">
          {file.delimiter
            ? t("file", { name: file.fileName, rows: file.totalRows, delimiter: t(`delimiter.${DELIMITER_KEY[file.delimiter]}`) })
            : t("fileUnread", { name: file.fileName })}
        </p>
      </header>

      {file.messages.length > 0 && (
        <div className={`border-b border-border px-4 py-3 text-sm ${file.fatal ? "bg-red-50/60" : ""}`}>
          <CsvMessageList messages={file.messages} />
        </div>
      )}

      {!file.fatal && file.totalRows > 0 && (
        <div className="space-y-3 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="group" aria-label={t("filterLabel")} className="flex flex-wrap gap-1.5">
              {FILTERS.map((value) => {
                const count = countOf(value);
                const active = filter === value;
                if (value !== "all" && count === 0) return null;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setFilter(value);
                      setPage(1);
                    }}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-sm border px-2.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                      active ? "border-brand-700 bg-brand-50 font-medium text-brand-800" : "border-border bg-surface text-foreground hover:bg-surface-muted"
                    }`}
                  >
                    {t(`filter.${value}`)}
                    <span className={`rounded-xs px-1 text-xs tabular-nums ${value === "error" ? "bg-red-100 text-red-800" : "bg-surface-muted text-muted-foreground"}`}>
                      {format.number(count)}
                    </span>
                  </button>
                );
              })}
            </div>
            <label className="relative block w-full min-w-0 sm:w-56">
              <span className="sr-only">{t("search")}</span>
              <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
                placeholder={t("search")}
                className="h-9 w-full rounded-sm border border-border bg-surface ps-8 pe-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-700"
              />
            </label>
          </div>

          {rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("noRows")}</p>
          ) : (
            <div className="@container space-y-3">
              {/* Narrow cards (phones, side columns): one card per row; a 4-column table would push the messages off-screen. */}
              <ul data-report-rows="" aria-label={t("tableLabel", { name: label })} className="space-y-2 @2xl:hidden">
                {pageRows.map((row) => (
                  <ReportCard key={row.row} row={row} />
                ))}
              </ul>
              <div
                role="region"
                aria-label={t("tableLabel", { name: label })}
                tabIndex={0}
                className="hidden overflow-x-auto rounded-sm border border-border focus-visible:outline-2 focus-visible:outline-brand-700 @2xl:block"
              >
                <table className="w-full min-w-160 border-collapse text-sm">
                  <thead className="bg-surface-muted text-start text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="w-20 px-3 py-2 text-start font-medium">
                        {t("columns.row")}
                      </th>
                      <th scope="col" className="w-56 px-3 py-2 text-start font-medium">
                        {t("columns.sku")}
                      </th>
                      <th scope="col" className="w-28 px-3 py-2 text-start font-medium">
                        {t("columns.action")}
                      </th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">
                        {t("columns.details")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((row) => (
                      <ReportRow key={row.row} row={row} />
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={page}
                pageSize={pageSize}
                total={rows.length}
                onPageChange={setPage}
                onPageSizeChange={(size) => {
                  setPageSize(size);
                  setPage(1);
                }}
                pageSizes={PAGE_SIZES}
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function ReportCard({ row }: { row: CsvRowReport }) {
  const t = useTranslations("admin.productCsv.report");
  return (
    <li className={`rounded-sm border border-border px-3 py-2 text-sm ${row.action === "error" ? "bg-red-50/40" : "bg-surface"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium tabular-nums">
          {t("rowAt", { row: String(row.row) })}
          {row.line !== row.row && <span className="ms-1.5 text-xs font-normal text-muted-foreground">{t("lineAt", { line: String(row.line) })}</span>}
        </span>
        <StatusBadge tone={ACTION_TONE[row.action]}>{t(`action.${row.action}`)}</StatusBadge>
      </div>
      <p className="mt-1 font-mono text-xs break-all">{row.sku}</p>
      {row.productSku && row.productSku !== row.sku && <p className="text-xs text-muted-foreground break-all">{t("product", { sku: row.productSku })}</p>}
      <CsvMessageList messages={row.messages} className="mt-1.5" />
      {row.changes.length > 0 && <p className="mt-1 text-xs text-muted-foreground break-all">{t("changes", { columns: row.changes.join(", ") })}</p>}
    </li>
  );
}

function ReportRow({ row }: { row: CsvRowReport }) {
  const t = useTranslations("admin.productCsv.report");
  return (
    <tr className={`border-t border-border align-top ${row.action === "error" ? "bg-red-50/40" : ""}`}>
      <th scope="row" className="px-3 py-2 text-start font-medium whitespace-nowrap tabular-nums">
        <span className="sr-only">{t("rowAt", { row: String(row.row) })}</span>
        <span aria-hidden="true">{row.row}</span>
        {row.line !== row.row && <span className="block text-xs font-normal text-muted-foreground">{t("lineAt", { line: String(row.line) })}</span>}
      </th>
      <td className="px-3 py-2">
        <span className="font-mono text-xs break-all">{row.sku}</span>
        {row.productSku && row.productSku !== row.sku && (
          <span className="mt-0.5 block text-xs text-muted-foreground break-all">{t("product", { sku: row.productSku })}</span>
        )}
      </td>
      <td className="px-3 py-2">
        <StatusBadge tone={ACTION_TONE[row.action]}>{t(`action.${row.action}`)}</StatusBadge>
      </td>
      <td className="px-3 py-2">
        <CsvMessageList messages={row.messages} />
        {row.changes.length > 0 && (
          <p className={`text-xs text-muted-foreground break-all ${row.messages.length > 0 ? "mt-1" : ""}`}>{t("changes", { columns: row.changes.join(", ") })}</p>
        )}
      </td>
    </tr>
  );
}
