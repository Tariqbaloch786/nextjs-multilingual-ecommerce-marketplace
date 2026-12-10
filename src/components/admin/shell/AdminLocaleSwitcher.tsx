"use client";

import { Check, ChevronDown } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition, type FocusEvent, type KeyboardEvent } from "react";
import { LOCALES, getLocaleConfig, type LocaleCode } from "@/config/site";
import { usePathname, useRouter } from "@/i18n/navigation";

/**
 * Admin UI language: flag + native name (flag + code on phones) opening a
 * listbox of the eight locales. Switching keeps the path, query and hash
 * (next-intl's router swaps the locale segment and writes the NEXT_LOCALE
 * cookie, so the storefront follows the same choice).
 *
 * Keyboard: Enter / Space / ArrowDown open the list on the current language,
 * ArrowUp / ArrowDown / Home / End move, Enter selects, Escape closes and
 * returns focus to the trigger; Tab out and outside clicks close it.
 */
export function AdminLocaleSwitcher() {
  const t = useTranslations("admin.shell");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const current = getLocaleConfig(locale);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
    function handlePointerDown(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget as Node | null;
    if (open && next && !rootRef.current?.contains(next)) setOpen(false);
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
    }
  }

  function handleListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const options = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])];
    if (options.length === 0) return;
    const index = options.findIndex((option) => option === document.activeElement);
    let next: number;
    switch (event.key) {
      case "ArrowDown":
        next = (index + 1) % options.length;
        break;
      case "ArrowUp":
        next = (index - 1 + options.length) % options.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = options.length - 1;
        break;
      case "Escape":
        event.preventDefault();
        close(true);
        return;
      default:
        return;
    }
    event.preventDefault();
    options[next]?.focus();
  }

  function select(code: LocaleCode) {
    close(true);
    if (code === locale) return;
    const { search, hash } = window.location;
    startTransition(() => {
      router.replace(`${pathname}${search}${hash}`, { locale: code });
    });
  }

  return (
    <div ref={rootRef} className="relative" onBlur={handleBlur}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={t("currentLanguage", { language: current.nativeName })}
        aria-busy={isPending}
        className={`inline-flex h-10 items-center gap-1.5 rounded-sm border border-border bg-surface px-2 text-sm font-medium hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
          isPending ? "opacity-60" : ""
        }`}
      >
        <Image src={current.flag} alt="" width={20} height={15} className="shrink-0 rounded-xs" />
        <span lang={current.code} className="hidden max-w-32 truncate md:inline">
          {current.nativeName}
        </span>
        <span aria-hidden="true" className="hidden text-xs uppercase sm:inline md:hidden">
          {current.code.slice(0, 2)}
        </span>
        <ChevronDown aria-hidden="true" className={`size-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={t("language")}
          onKeyDown={handleListKeyDown}
          className="absolute end-0 top-full z-50 mt-1 w-56 max-w-[calc(100vw-2rem)] rounded-md border border-border bg-surface p-1 text-foreground shadow-lg"
        >
          {LOCALES.map((item) => {
            const selected = item.code === locale;
            return (
              <button
                key={item.code}
                type="button"
                role="option"
                aria-selected={selected}
                lang={item.code}
                onClick={() => select(item.code)}
                className={`flex min-h-10 w-full items-center gap-3 rounded-sm px-3 py-2 text-start text-sm hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 ${
                  selected ? "font-semibold" : ""
                }`}
              >
                <Image src={item.flag} alt="" width={20} height={15} className="shrink-0 rounded-xs" />
                <span className="min-w-0 flex-1 truncate">{item.nativeName}</span>
                {selected && <Check aria-hidden="true" className="size-4 shrink-0 text-brand-700" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
