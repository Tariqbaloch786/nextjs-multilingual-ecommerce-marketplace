"use client";

import { SlidersHorizontal, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { useCatalog, useCatalogParams } from "@/components/catalog/catalog-context";
import { FilterPanel } from "@/components/catalog/FilterPanel";
import { countActiveFilters } from "@/lib/catalog-params";

/** Mobile: "Filters (n)" button that opens the filter panel in a bottom sheet. */
export function FilterSheet({ total }: { total: number }) {
  const t = useTranslations("filters");
  const { isPending } = useCatalog();
  const { params } = useCatalogParams();
  const [open, setOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const active = countActiveFilters(params);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheetRef.current?.querySelector<HTMLElement>("button, input")?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="inline-flex h-9 items-center gap-2 rounded-sm border border-border bg-surface px-3 text-sm font-medium hover:border-brand-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 md:hidden"
      >
        <SlidersHorizontal aria-hidden="true" className="size-4" />
        <span className="whitespace-nowrap">{active > 0 ? t("openWithCount", { count: active }) : t("open")}</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:hidden" onPointerDown={(event) => event.target === event.currentTarget && close()}>
          <div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="flex max-h-[85vh] w-full flex-col rounded-t-lg bg-surface shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <h2 id={titleId} className="text-base font-bold">
                {t("title")}
              </h2>
              <button
                type="button"
                onClick={close}
                aria-label={t("close")}
                className="rounded-sm p-1 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700"
              >
                <X aria-hidden="true" className="size-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              <FilterPanel />
            </div>
            <div className="border-t border-border p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={close}
                aria-busy={isPending}
                className="w-full rounded-sm bg-brand-700 px-4 py-2.5 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60"
              >
                {t("showProducts", { count: total })}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
