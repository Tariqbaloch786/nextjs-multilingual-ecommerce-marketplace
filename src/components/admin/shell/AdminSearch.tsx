"use client";

import { LoaderCircle, Search, X } from "lucide-react";
import Image from "next/image";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { focusedElement, trapTabKey } from "@/components/auth/focus-trap";
import { Link, useRouter } from "@/i18n/navigation";
import {
  adminSearchMinLength,
  normalizeAdminSearchQuery,
  type AdminSearchCustomer,
  type AdminSearchOrder,
  type AdminSearchProduct,
  type AdminSearchResults,
} from "./search-shared";

const DEBOUNCE_MS = 250;
/** Below md the search is an icon that opens a full-width panel (matches Tailwind's md breakpoint). */
const PHONE_QUERY = "(max-width: 767px)";

type Status = "idle" | "short" | "loading" | "ready" | "error" | "expired";

type Option =
  | { group: "orders"; href: string; order: AdminSearchOrder }
  | { group: "products"; href: string; product: AdminSearchProduct }
  | { group: "customers"; href: string; customer: AdminSearchCustomer };

const GROUPS = ["orders", "products", "customers"] as const;

function toOptions(results: AdminSearchResults | null): Option[] {
  if (!results) return [];
  return [
    ...results.orders.map((order): Option => ({ group: "orders", href: order.href, order })),
    ...results.products.map((product): Option => ({ group: "products", href: product.href, product })),
    ...results.customers.map((customer): Option => ({ group: "customers", href: customer.href, customer })),
  ];
}

function isResults(value: unknown): value is AdminSearchResults {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return Array.isArray(record.orders) && Array.isArray(record.products) && Array.isArray(record.customers);
}

/**
 * Top-bar global search (combobox + grouped listbox) over GET /api/admin/search:
 * orders (number, email, phone), products (name, SKU) and, for admins,
 * customers. 250 ms debounce, stale requests aborted, answers cached per query.
 *
 * Keyboard: ArrowDown / ArrowUp move through the results (the first one is
 * highlighted when they arrive), Enter opens the highlighted one, Escape
 * closes the list (a second Escape clears the text), Ctrl/⌘+K focuses the
 * search from anywhere. On phones the search is an icon that opens a modal
 * panel across the top bar; Escape or Close return focus to the icon.
 */
export function AdminSearch({ isAdmin }: { isAdmin: boolean }) {
  const t = useTranslations("admin");
  const tStatus = useTranslations("orderStatus");
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AdminSearchResults | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [phonePanel, setPhonePanel] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cacheRef = useRef(new Map<string, AdminSearchResults>());
  const baseId = useId();
  const inputId = `${baseId}-input`;
  const listboxId = `${baseId}-listbox`;
  const optionId = (index: number) => `${baseId}-option-${index}`;

  const options = useMemo(() => toOptions(results), [results]);
  const showList = open && options.length > 0;
  const activeOption = activeIndex >= 0 && activeIndex < options.length ? options[activeIndex] : null;

  // Search as the user types: debounce, abort the previous request, reuse earlier answers.
  useEffect(() => {
    const normalized = normalizeAdminSearchQuery(query);
    if (!normalized) {
      setResults(null);
      setActiveIndex(-1);
      setStatus(query.trim() ? "short" : "idle");
      return;
    }
    const key = `${locale}\u0000${normalized}`;
    const cached = cacheRef.current.get(key);
    if (cached) {
      setResults(cached);
      setActiveIndex(toOptions(cached).length > 0 ? 0 : -1);
      setStatus("ready");
      return;
    }
    setStatus("loading");
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/admin/search?${new URLSearchParams({ q: normalized, locale })}`, {
          signal: controller.signal,
          headers: { accept: "application/json" },
          cache: "no-store",
        });
        if (response.status === 401) {
          setResults(null);
          setStatus("expired");
          return;
        }
        const body: unknown = response.ok ? await response.json() : null;
        if (!isResults(body)) throw new Error(`admin search failed (${response.status})`);
        cacheRef.current.set(key, body);
        setResults(body);
        setActiveIndex(toOptions(body).length > 0 ? 0 : -1);
        setStatus("ready");
      } catch {
        if (controller.signal.aborted) return;
        setResults(null);
        setActiveIndex(-1);
        setStatus("error");
      }
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, locale]);

  const closePhonePanel = useCallback(() => {
    setPhonePanel(false);
    setOpen(false);
  }, []);

  // Ctrl/⌘ + K from anywhere in the admin.
  useEffect(() => {
    function handleShortcut(event: globalThis.KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      event.preventDefault();
      if (window.matchMedia(PHONE_QUERY).matches) setPhonePanel(true);
      else inputRef.current?.focus();
      setOpen(true);
    }
    document.addEventListener("keydown", handleShortcut);
    return () => document.removeEventListener("keydown", handleShortcut);
  }, []);

  // Outside clicks close the list (and the phone panel).
  useEffect(() => {
    if (!open && !phonePanel) return;
    function handlePointerDown(event: PointerEvent) {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
      if (phonePanel) closePhonePanel();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open, phonePanel, closePhonePanel]);

  // Phone panel: modal while open (focus inside, Tab trapped, page scroll locked);
  // closing it returns focus to the control that opened it (the search icon).
  useEffect(() => {
    if (!phonePanel) return;
    const returnFocus = focusedElement() ?? triggerRef.current;
    inputRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const phone = window.matchMedia(PHONE_QUERY);
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      trapTabKey(event, panelRef.current);
    }
    function handleResize() {
      if (!phone.matches) setPhonePanel(false);
    }
    document.addEventListener("keydown", handleKeyDown);
    phone.addEventListener("change", handleResize);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      phone.removeEventListener("change", handleResize);
      // Only on phones: after a resize to md the input stays where focus is.
      if (phone.matches && returnFocus?.isConnected) returnFocus.focus();
    };
  }, [phonePanel]);

  // Keep the highlighted option visible.
  useEffect(() => {
    if (!showList || activeIndex < 0) return;
    document.getElementById(`${baseId}-option-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, showList, baseId]);

  const minLength = adminSearchMinLength(query.trim());
  let message: string | null = null;
  if (open) {
    if (status === "short") message = t("search.minChars", { count: minLength });
    else if (status === "loading" && options.length === 0) message = t("search.loading");
    else if (status === "error") message = t("search.error");
    else if (status === "expired") message = t("common.errors.auth_required");
    else if (status === "ready" && options.length === 0 && results) message = t("search.noResults", { query: results.query });
  }
  const popupVisible = open && (showList || message !== null);
  // Polite announcement of the outcome (the visible list itself is not a live region).
  const announcement =
    status === "loading"
      ? t("search.loading")
      : status === "ready"
        ? t("search.results", { count: options.length })
        : status === "error"
          ? t("search.error")
          : "";

  /** After choosing a result: empty, closed search (focus stays in the field; the phone panel returns it to the icon). */
  function finish() {
    setOpen(false);
    setQuery("");
    setActiveIndex(-1);
    if (phonePanel) setPhonePanel(false);
  }

  function go(option: Option) {
    finish();
    router.push(option.href);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        setOpen(true);
        if (options.length === 0) return;
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActiveIndex((index) => (index < 0 ? (step === 1 ? 0 : options.length - 1) : (index + step + options.length) % options.length));
        return;
      }
      case "Enter":
        event.preventDefault();
        if (open && activeOption) go(activeOption);
        else setOpen(true);
        return;
      case "Escape":
        event.preventDefault();
        if (popupVisible) setOpen(false);
        else if (query) setQuery("");
        else if (phonePanel) closePhonePanel();
        else inputRef.current?.blur();
        return;
      case "Tab":
        setOpen(false);
        return;
    }
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget as Node | null;
    if (next && !rootRef.current?.contains(next)) setOpen(false);
  }

  const placeholder = isAdmin ? t("search.placeholderAdmin") : t("search.placeholderSeller");

  return (
    <div ref={rootRef} onBlur={handleBlur} className="md:relative md:w-full md:max-w-xl">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setPhonePanel(true);
          setOpen(true);
        }}
        aria-label={t("search.open")}
        aria-haspopup="dialog"
        className="flex size-10 items-center justify-center rounded-sm hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 md:hidden"
      >
        <Search aria-hidden="true" className="size-5" />
      </button>

      {phonePanel && <div aria-hidden="true" onClick={closePhonePanel} className="fixed inset-0 z-40 bg-black/40 md:hidden" />}

      <div
        ref={panelRef}
        role={phonePanel ? "dialog" : undefined}
        aria-modal={phonePanel ? true : undefined}
        aria-label={phonePanel ? t("search.label") : undefined}
        className={
          phonePanel
            ? "fixed inset-x-0 top-0 z-50 border-b border-border bg-surface p-2 shadow-lg md:static md:z-auto md:border-0 md:bg-transparent md:p-0 md:shadow-none"
            : "hidden md:block"
        }
      >
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            if (activeOption) go(activeOption);
          }}
          className="flex items-center gap-2"
        >
          <label htmlFor={inputId} className="sr-only">
            {t("search.label")}
          </label>
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={inputRef}
              id={inputId}
              type="search"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={showList}
              aria-controls={showList ? listboxId : undefined}
              aria-activedescendant={showList && activeOption ? optionId(activeIndex) : undefined}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setOpen(true);
              }}
              onFocus={() => setOpen(true)}
              onKeyDown={handleKeyDown}
              placeholder={placeholder}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              maxLength={200}
              className="h-10 w-full min-w-0 rounded-sm border border-border bg-surface-muted ps-9 pe-9 text-base placeholder:text-muted-foreground focus:bg-surface focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-brand-700 md:text-sm [&::-webkit-search-cancel-button]:hidden"
            />
            {status === "loading" ? (
              <LoaderCircle aria-hidden="true" className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
            ) : (
              query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    inputRef.current?.focus();
                  }}
                  aria-label={t("search.clear")}
                  className="absolute end-1 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              )
            )}
          </div>
          {phonePanel && (
            <button
              type="button"
              onClick={closePhonePanel}
              className="h-10 shrink-0 rounded-sm px-2 text-sm font-medium text-brand-700 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700 md:hidden"
            >
              {t("search.close")}
            </button>
          )}
        </form>

        {popupVisible && (
          <div
            className={`overflow-y-auto overscroll-contain rounded-md border border-border bg-surface shadow-lg ${
              phonePanel ? "mt-2 max-h-[calc(100dvh-4.5rem)]" : ""
            } md:absolute md:inset-x-0 md:top-full md:z-50 md:mt-1 md:max-h-[min(70vh,32rem)]`}
          >
            {message && <p className="px-3 py-3 text-sm text-muted-foreground wrap-break-word">{message}</p>}
            {showList && (
              <div id={listboxId} role="listbox" aria-label={t("search.label")} className="py-1">
                {GROUPS.map((group) => {
                  const groupOptions = options.map((option, index) => ({ option, index })).filter(({ option }) => option.group === group);
                  if (groupOptions.length === 0) return null;
                  const headingId = `${baseId}-group-${group}`;
                  return (
                    <div key={group} role="group" aria-labelledby={headingId}>
                      <div id={headingId} role="presentation" className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        {t(`search.groups.${group}`)}
                      </div>
                      {groupOptions.map(({ option, index }) => (
                        <Link
                          key={option.href}
                          id={optionId(index)}
                          href={option.href}
                          role="option"
                          aria-selected={index === activeIndex}
                          tabIndex={-1}
                          onMouseMove={() => setActiveIndex(index)}
                          onClick={finish}
                          className={`flex min-h-12 items-center gap-3 px-3 py-2 text-sm ${index === activeIndex ? "bg-brand-50" : "hover:bg-surface-muted"}`}
                        >
                          {option.group === "orders" && (
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-semibold">
                                <bdi>{t("search.order", { number: option.order.number })}</bdi>
                              </span>
                              <span className="block truncate text-xs text-muted-foreground">
                                {tStatus(option.order.status)} · {format.dateTime(new Date(option.order.createdAt), { dateStyle: "medium" })} ·{" "}
                                {option.order.recipientName}
                              </span>
                            </span>
                          )}
                          {option.group === "products" && (
                            <>
                              <span className="relative size-9 shrink-0 overflow-hidden rounded-xs bg-surface-muted">
                                {option.product.imageUrl && (
                                  <Image
                                    src={option.product.imageUrl}
                                    alt=""
                                    fill
                                    sizes="36px"
                                    unoptimized={option.product.imageUrl.startsWith("/")}
                                    className="object-cover"
                                  />
                                )}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-medium">
                                  {option.product.brandName && <span className="font-bold">{option.product.brandName} / </span>}
                                  {option.product.name}
                                </span>
                                <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                                  <bdi className="truncate">{t("search.sku", { sku: option.product.sku })}</bdi>
                                  {!option.product.isActive && (
                                    <span className="shrink-0 rounded-xs bg-surface-muted px-1.5 py-0.5 font-medium text-foreground">{t("search.inactive")}</span>
                                  )}
                                </span>
                              </span>
                            </>
                          )}
                          {option.group === "customers" && (
                            <span className="min-w-0 flex-1">
                              <span className="flex min-w-0 items-center gap-2">
                                <span className="truncate font-medium">{option.customer.name ?? t("shell.unnamed")}</span>
                                {option.customer.role !== "CUSTOMER" && (
                                  <span className="shrink-0 rounded-xs bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-800">
                                    {t(`shell.role.${option.customer.role}`)}
                                  </span>
                                )}
                                {option.customer.isBlocked && (
                                  <span className="shrink-0 rounded-xs border border-danger/40 bg-surface px-1.5 py-0.5 text-xs font-medium text-danger">{t("search.blocked")}</span>
                                )}
                              </span>
                              <span className="block truncate text-xs text-muted-foreground">
                                <bdi>{[option.customer.email, option.customer.phone].filter(Boolean).join(" · ")}</bdi>
                              </span>
                            </span>
                          )}
                        </Link>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <p aria-live="polite" className="sr-only">
        {open ? announcement : ""}
      </p>
    </div>
  );
}
