"use client";

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, type LucideIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId } from "react";
import { PAGE_SIZES, pageCountOf } from "@/lib/admin/table-params";

/**
 * Controlled pager: "21–40 of 135", first / previous / next / last and an
 * optional rows-per-page select. DataTable wires it to the URL; use it
 * directly for any other paged list.
 */
export interface PaginationProps {
  /** 1-based current page. */
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  /** Shows the rows-per-page select when given. */
  onPageSizeChange?: (size: number) => void;
  pageSizes?: readonly number[];
  disabled?: boolean;
  className?: string;
}

function PagerButton({ icon: Icon, label, onClick, disabled }: { icon: LucideIcon; label: string; onClick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex size-9 items-center justify-center rounded-sm border border-border bg-surface text-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:pointer-events-none disabled:opacity-40"
    >
      <Icon aria-hidden="true" className="size-4 rtl:-scale-x-100" />
    </button>
  );
}

export function Pagination({ page, pageSize, total, onPageChange, onPageSizeChange, pageSizes = PAGE_SIZES, disabled = false, className }: PaginationProps) {
  const t = useTranslations("admin.table.pagination");
  const format = useFormatter();
  const sizeId = useId();
  const pageCount = pageCountOf(total, pageSize);
  const current = Math.min(Math.max(1, page), pageCount);
  const from = total === 0 ? 0 : (current - 1) * pageSize + 1;
  const to = Math.min(total, current * pageSize);
  const atStart = current <= 1 || disabled;
  const atEnd = current >= pageCount || disabled;

  return (
    <nav aria-label={t("label")} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm ${className ?? ""}`}>
      <p className="text-muted-foreground tabular-nums" aria-live="polite">
        {total === 0 ? t("empty") : t("range", { from, to, total })}
      </p>
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-4 gap-y-2">
        {onPageSizeChange && (
          <div className="flex items-center gap-2">
            <label htmlFor={sizeId} className="text-muted-foreground">
              {t("rowsPerPage")}
            </label>
            <select
              id={sizeId}
              value={pageSize}
              disabled={disabled}
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
              className="h-9 rounded-sm border border-border bg-surface px-2 text-sm focus-visible:outline-2 focus-visible:outline-brand-700"
            >
              {pageSizes.map((size) => (
                <option key={size} value={size}>
                  {format.number(size)}
                </option>
              ))}
            </select>
          </div>
        )}
        {/* min-w-0 + a wrapping label: long "page X of Y" phrasings (bn) take two lines instead of widening the page at 360 px */}
        <div className="flex min-w-0 items-center gap-1">
          <PagerButton icon={ChevronsLeft} label={t("first")} onClick={() => onPageChange(1)} disabled={atStart} />
          <PagerButton icon={ChevronLeft} label={t("previous")} onClick={() => onPageChange(current - 1)} disabled={atStart} />
          <span className="min-w-0 px-2 text-center leading-tight tabular-nums">{t("page", { page: current, count: pageCount })}</span>
          <PagerButton icon={ChevronRight} label={t("next")} onClick={() => onPageChange(current + 1)} disabled={atEnd} />
          <PagerButton icon={ChevronsRight} label={t("last")} onClick={() => onPageChange(pageCount)} disabled={atEnd} />
        </div>
      </div>
    </nav>
  );
}
