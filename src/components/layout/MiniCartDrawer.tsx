"use client";

import { LoaderCircle, X } from "lucide-react";
import Image from "next/image";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { loadCartLines } from "@/actions/cart";
import { focusedElement, trapTabKey } from "@/components/auth/focus-trap";
import { useMoney } from "@/components/settings/CurrencyProvider";
import type { LocaleCode } from "@/config/site";
import { useRequireAuth } from "@/hooks/useRequireAuth";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import type { CartLineDto } from "@/lib/i18n-db";
import { useAuthModalStore } from "@/stores/auth-modal";
import { cartHasPendingChanges, cartKey, selectCartItems, useCartStore, whenCartSynced } from "@/stores/cart";
import { useUiStore } from "@/stores/ui";

const MAX_LINES = 8;

/**
 * Slide-in panel from the header cart icon: lines, total, links to cart and
 * checkout. A modal dialog: focus starts on Close, Tab / Shift+Tab stay inside,
 * Escape or a click outside closes it, and focus then returns to the control
 * that opened it (the header cart button).
 */
export function MiniCartDrawer() {
  const t = useTranslations("cartPage");
  const tCart = useTranslations("cart");
  const tEmpty = useTranslations("empty.cart");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const locale = useLocale() as LocaleCode;
  // Line prices are USD; shown (and summed) in the locale's display currency like the cart page.
  const money = useMoney();
  const open = useUiStore((state) => state.miniCartOpen);
  const close = useUiStore((state) => state.closeMiniCart);
  const items = useCartStore(useShallow(selectCartItems));
  const [lines, setLines] = useState<CartLineDto[]>([]);
  const [loading, setLoading] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  /** Where focus goes back to when the drawer closes. */
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const requireAuth = useRequireAuth();
  const router = useRouter();
  const pathname = usePathname();
  // Same rules as the cart page: guests sign in first (the dialog then opens /checkout);
  // signed-in users wait for pending cart writes because checkout reads the DB cart.
  const handleCheckoutClick = (event: MouseEvent<HTMLAnchorElement>) => {
    // This link disappears with the drawer, so the login dialog returns focus to the drawer's trigger.
    const returnFocus = returnFocusRef.current;
    close();
    if (!requireAuth({ next: "/checkout", reason: "checkout", returnFocus })) {
      event.preventDefault();
      return;
    }
    if (!cartHasPendingChanges()) return;
    event.preventDefault();
    void whenCartSynced().then(() => router.push("/checkout"));
  };
  const itemsKey = items.map((item) => `${item.productId}:${item.variantId ?? 0}`).join("|");

  useEffect(() => {
    if (!open) return;
    const trigger = useUiStore.getState().miniCartTrigger;
    returnFocusRef.current = trigger?.isConnected ? trigger : focusedElement();
    closeRef.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      trapTabKey(event, panelRef.current);
    }
    function handlePointerDown(event: PointerEvent) {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) close();
    }
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      // While the login dialog is open it owns focus (and returns it to the same trigger when it closes).
      if (target?.isConnected && !useAuthModalStore.getState().isOpen) target.focus();
    };
  }, [open, close]);

  // Navigating away (back button, a link in the drawer) closes it. Only a change of path counts:
  // the drawer is loaded on first open (LazyMiniCartDrawer), so it mounts while already open.
  const shownPathname = useRef(pathname);
  useEffect(() => {
    if (shownPathname.current === pathname) return;
    shownPathname.current = pathname;
    if (useUiStore.getState().miniCartOpen) close();
  }, [pathname, close]);

  useEffect(() => {
    if (!open) return;
    if (!itemsKey) {
      setLines([]);
      return;
    }
    let active = true;
    setLoading(true);
    loadCartLines({ locale, items: itemsKey.split("|").map((pair) => { const [p, v] = pair.split(":"); return { productId: Number(p), variantId: Number(v) || null }; }) })
      .then((result) => active && setLines(result))
      .catch(() => undefined)
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [open, itemsKey, locale]);

  if (!open) return null;

  const quantityOf = (line: CartLineDto) => items.find((item) => cartKey(item.productId, item.variantId) === cartKey(line.productId, line.variantId))?.quantity ?? 0;
  // Converted per unit first (rounded to the minor unit), as in the cart and at checkout.
  const total = lines.reduce((sum, line) => sum + (line.available ? money.fromUsd(line.price) * quantityOf(line) : 0), 0);
  const count = items.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <div className="fixed inset-0 z-50 bg-black/40">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="absolute inset-y-0 end-0 flex w-full max-w-md flex-col bg-surface shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 id={titleId} className="text-base font-bold">
            {t("miniCart")} <span className="font-normal text-muted-foreground">({format.number(count)})</span>
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={close}
            aria-label={tCommon("close")}
            className="-me-2 flex size-10 shrink-0 items-center justify-center rounded-sm hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4" aria-busy={loading}>
          {loading && lines.length === 0 ? (
            <div className="flex justify-center py-10">
              <LoaderCircle aria-hidden="true" className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : lines.length === 0 ? (
            <div className="py-10 text-center">
              <p className="font-semibold">{tEmpty("title")}</p>
              <p className="mt-1 text-sm text-muted-foreground">{tEmpty("description")}</p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {lines.slice(0, MAX_LINES).map((line) => (
                <li key={cartKey(line.productId, line.variantId)} className="flex gap-3 py-3">
                  {/* Duplicate of the name link below: kept out of the tab order and the accessibility tree. */}
                  <Link
                    href={`/p/${line.slug}`}
                    onClick={close}
                    tabIndex={-1}
                    aria-hidden="true"
                    className="relative aspect-[3/4] w-14 shrink-0 overflow-hidden rounded-sm bg-surface-muted"
                  >
                    {line.imageUrl && <Image src={line.imageUrl} alt="" fill sizes="56px" className="object-cover" />}
                  </Link>
                  <div className="min-w-0 flex-1">
                    <Link href={`/p/${line.slug}`} onClick={close} className="line-clamp-2 text-sm hover:text-brand-700">
                      {line.brandName && <span className="font-bold">{line.brandName} / </span>}
                      {line.name}
                    </Link>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {[line.color?.label, line.secondAxis?.option.label].filter(Boolean).join(" · ")}
                    </p>
                    <p className="mt-1 text-sm">
                      <span className="font-semibold text-brand-700">{money.formatUsd(line.price)}</span>
                      <span className="text-muted-foreground"> × {format.number(quantityOf(line))}</span>
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {lines.length > MAX_LINES && <p className="py-2 text-center text-xs text-muted-foreground">…</p>}
        </div>

        <div className="border-t border-border p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-muted-foreground">{tCart("total")}</span>
            <span className="text-xl font-extrabold text-brand-700">{money.format(total)}</span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Link href="/cart" onClick={close} className="flex min-h-10 items-center justify-center rounded-sm border-2 border-brand-700 px-3 py-2 text-center text-sm font-semibold text-brand-700 wrap-break-word hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
              {t("viewCart")}
            </Link>
            <Link href="/checkout" onClick={handleCheckoutClick} className="flex min-h-10 items-center justify-center rounded-sm bg-brand-700 px-3 py-2 text-center text-sm font-semibold text-brand-foreground wrap-break-word hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
              {tCart("checkout")}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
