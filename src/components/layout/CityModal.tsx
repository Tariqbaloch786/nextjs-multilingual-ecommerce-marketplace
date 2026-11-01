"use client";

import { Search, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { CITY_KEYS } from "@/config/cities";
import { useCityStore } from "@/stores/city";

/** Global delivery-city dialog (opened from the header selector and product delivery boxes). */
export function CityModal() {
  const t = useTranslations("city");
  const tHeader = useTranslations("header");
  const open = useCityStore((state) => state.modalOpen);
  const city = useCityStore((state) => state.city);
  const setCity = useCityStore((state) => state.setCity);
  const closeModal = useCityStore((state) => state.closeModal);
  const [query, setQuery] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeModal();
      }
    }
    function handlePointerDown(event: PointerEvent) {
      if (dialogRef.current && !dialogRef.current.contains(event.target as Node)) closeModal();
    }
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
      setQuery("");
      returnFocusRef.current?.focus();
    };
  }, [open, closeModal]);

  if (!open) return null;

  const normalized = query.trim().toLocaleLowerCase();
  const matches = CITY_KEYS.filter(
    (key) => !normalized || t(`names.${key}`).toLocaleLowerCase().includes(normalized) || key.includes(normalized),
  );

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-16 md:pt-24">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-md rounded-lg border border-border bg-surface p-4 shadow-lg"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-lg font-bold">
            {t("title")}
          </h2>
          <button
            type="button"
            onClick={closeModal}
            aria-label={tHeader("closeMenu")}
            className="rounded-sm p-1 text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>

        <label className="mt-3 flex items-center gap-2 rounded-sm border border-border px-3 py-2 focus-within:border-brand-500">
          <Search aria-hidden="true" className="size-4 text-muted-foreground" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("searchPlaceholder")}
            aria-label={t("searchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </label>

        <ul className="mt-3 max-h-72 overflow-y-auto" aria-label={t("title")}>
          {matches.map((key) => (
            <li key={key}>
              <button
                type="button"
                onClick={() => {
                  setCity(key);
                  closeModal();
                }}
                aria-current={key === city ? "true" : undefined}
                className={`flex w-full items-center justify-between rounded-sm px-3 py-2 text-start text-sm hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 ${
                  key === city ? "font-semibold text-brand-700" : ""
                }`}
              >
                {t(`names.${key}`)}
              </button>
            </li>
          ))}
          {matches.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">{t("noResults")}</li>}
        </ul>
      </div>
    </div>
  );
}
