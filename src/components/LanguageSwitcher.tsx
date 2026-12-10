"use client";

import Image from "next/image";
import { Check, ChevronDown } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { LOCALES, getLocaleConfig, type LocaleCode } from "@/config/site";
import { usePathname, useRouter } from "@/i18n/navigation";

/**
 * Dropdown language switcher (flag + native name).
 *
 * Keeps the current path, query string and hash and swaps the locale segment
 * through next-intl's router. next-intl persists the choice in the NEXT_LOCALE
 * cookie configured in src/i18n/routing.ts (the middleware refreshes it too),
 * so the cookie is written in exactly one place.
 */
type Props = {
  /** "dark" for a brand-colored bar (white text), "light" for white/grey bars. */
  tone?: "light" | "dark";
  /** Compact height for the thin top bar. */
  size?: "sm" | "md";
  /** Where the list opens: "below" the trigger (header) or "above" it (a footer at the bottom of the screen). */
  placement?: "below" | "above";
};

const TRIGGER_TONE = {
  dark: "border-white/20 bg-white/10 text-white hover:bg-white/20 focus-visible:outline-white",
  light: "border-border bg-surface text-foreground hover:bg-surface-muted focus-visible:outline-brand-700",
} as const;

export function LanguageSwitcher({ tone = "light", size = "md", placement = "below" }: Props) {
  const t = useTranslations("languageSwitcher");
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

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  // Outside pointer interaction closes the list (focus follows the pointer, so
  // no refocus). Escape closes it and returns focus to the trigger.
  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      const root = rootRef.current;
      if (root && !root.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        close(true);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  // Move focus into the list when it opens (on the selected option).
  useEffect(() => {
    if (!open) return;
    const selected = listRef.current?.querySelector<HTMLButtonElement>(
      '[aria-selected="true"]',
    );
    selected?.focus();
  }, [open]);

  // Collapse the list when keyboard focus leaves the widget (Tab / Shift+Tab).
  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget as Node | null;
    if (open && next && !rootRef.current?.contains(next)) {
      setOpen(false);
    }
  }

  function handleListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const options = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ??
        [],
    );
    if (options.length === 0) return;
    const index = options.findIndex((el) => el === document.activeElement);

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
      default:
        return;
    }
    event.preventDefault();
    options[next]?.focus();
  }

  function selectLocale(code: LocaleCode) {
    close(true);
    if (code === locale) return;

    const { search, hash } = window.location;
    startTransition(() => {
      router.replace(pathname + search + hash, { locale: code });
    });
  }

  return (
    <div ref={rootRef} className="relative" onBlur={handleBlur}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={`${t("label")}. ${t("current", { language: current.nativeName })}`}
        aria-busy={isPending}
        className={`inline-flex max-w-48 items-center gap-2 rounded-sm border font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 ${TRIGGER_TONE[tone]} ${
          size === "sm" ? "h-7 px-2 text-xs" : "h-9 px-2.5 text-sm"
        } ${isPending ? "opacity-60" : ""}`}
      >
        <Image
          src={current.flag}
          alt=""
          width={20}
          height={15}
          className="shrink-0 rounded-xs"
        />
        <span lang={current.code} className="truncate">
          {current.nativeName}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`size-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={t("label")}
          onKeyDown={handleListKeyDown}
          className={`absolute end-0 z-50 min-w-56 rounded-md border border-border bg-surface p-1 text-foreground shadow-lg ${
            placement === "above" ? "bottom-full mb-2" : "top-full mt-2"
          }`}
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
                onClick={() => selectLocale(item.code)}
                className={`flex w-full items-center gap-3 rounded-sm px-3 py-2 text-start text-sm hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 ${
                  selected ? "font-medium" : ""
                }`}
              >
                <Image
                  src={item.flag}
                  alt=""
                  width={20}
                  height={15}
                  className="shrink-0 rounded-xs"
                />
                <span className="flex-1">{item.nativeName}</span>
                {selected && (
                  <Check aria-hidden="true" className="size-4 text-brand-700" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
