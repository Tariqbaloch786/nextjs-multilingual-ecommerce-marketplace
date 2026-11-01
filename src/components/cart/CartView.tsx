"use client";

import { Heart, LoaderCircle, MapPin, Minus, Plus, Trash2 } from "lucide-react";
import Image from "next/image";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { loadCartLines } from "@/actions/cart";
import { useMoney } from "@/components/settings/CurrencyProvider";
import { useStoreSettings } from "@/components/settings/StoreSettingsProvider";
import type { LocaleCode } from "@/config/site";
import { usePersistHydrated } from "@/hooks/usePersistHydrated";
import { useRequireAuth } from "@/hooks/useRequireAuth";
import { Link, useRouter } from "@/i18n/navigation";
import type { CartLineDto } from "@/lib/i18n-db";
import { computeOrderTotals } from "@/lib/order-types";
import { cartHasPendingChanges, cartKey, selectCartItems, useCartStore, whenCartSynced, type CartItem } from "@/stores/cart";
import { useCityStore } from "@/stores/city";
import { useFavoritesStore } from "@/stores/favorites";

interface Row {
  key: string;
  item: CartItem;
  line: CartLineDto;
}

/**
 * Cart page: lines grouped by seller with selection, quantity steppers limited
 * by stock, remove / move to favorites, change notices (price, stock) after
 * re-validating against the database, and a sticky order summary.
 */
export function CartView() {
  const t = useTranslations("cartPage");
  const tCart = useTranslations("cart");
  const tCard = useTranslations("card");
  const tEmpty = useTranslations("empty.cart");
  const tNav = useTranslations("nav");
  const tCity = useTranslations("city");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const locale = useLocale() as LocaleCode;
  // Prices come from the DB in USD and are shown in the locale's display currency;
  // delivery fee / free-delivery threshold from the shop layout are already in that currency.
  const money = useMoney();
  const deliveryPricing = useStoreSettings();
  const hydrated = usePersistHydrated(useCartStore);
  const items = useCartStore(useShallow(selectCartItems));
  const setQuantity = useCartStore((state) => state.setQuantity);
  const remove = useCartStore((state) => state.remove);
  const setSelected = useCartStore((state) => state.setSelected);
  const selectAll = useCartStore((state) => state.selectAll);
  const addFavorite = useFavoritesStore((state) => state.add);
  const city = useCityStore((state) => state.city);
  const openCityModal = useCityStore((state) => state.openModal);
  const [lines, setLines] = useState<CartLineDto[] | null>(null);
  // Change notices keyed by cart line: they survive the re-validation that pruning triggers.
  const [noticeByKey, setNoticeByKey] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const tErrors = useTranslations("errors");
  const requireAuth = useRequireAuth();
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const selectAllRef = useRef<HTMLInputElement>(null);
  // Guests log in first (the dialog merges this cart into the account, then opens /checkout).
  // Signed in: checkout reads the cart from the database, so let pending changes land first.
  const handleCheckoutClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!requireAuth({ next: "/checkout", reason: "checkout" })) {
      event.preventDefault();
      return;
    }
    if (!cartHasPendingChanges()) return;
    event.preventDefault();
    if (leaving) return;
    setLeaving(true);
    void whenCartSynced().then(() => {
      setLeaving(false);
      router.push("/checkout");
    });
  };
  const itemsKey = items.map((item) => cartKey(item.productId, item.variantId)).join("|");

  // Re-validate prices and stock whenever the set of lines changes.
  useEffect(() => {
    if (!hydrated) return;
    if (!itemsKey) {
      setLines([]);
      setNoticeByKey({});
      return;
    }
    let active = true;
    const requested = itemsKey.split("|").map((key) => {
      const [p, v] = key.split(":");
      return { productId: Number(p), variantId: Number(v) || null };
    });
    setLoadError(false);
    loadCartLines({ locale, items: requested })
      .then((result) => {
        if (!active) return;
        const state = useCartStore.getState();
        const next: Record<string, string> = {};
        // Lines the database no longer knows (deleted product or variant) are dropped from the cart.
        const returned = new Set(result.map((line) => cartKey(line.productId, line.variantId)));
        for (const { productId, variantId } of requested) {
          const key = cartKey(productId, variantId);
          if (!returned.has(key)) state.remove(key);
        }
        for (const line of result) {
          const key = cartKey(line.productId, line.variantId);
          const item = state.items[key];
          if (!item) continue;
          if (!line.available || line.stock === 0) {
            next[key] = t("outOfStockItem", { name: line.name });
            if (item.selected) state.setSelected(key, false);
          } else if (item.priceSeen !== null && Math.abs(item.priceSeen - line.price) > 0.005) {
            // priceSeen and line.price are USD (the comparison stays in USD); the notice shows the display currency.
            next[key] = t("priceChanged", { name: line.name, old: money.formatUsd(item.priceSeen), new: money.formatUsd(line.price) });
            state.setPriceSeen(key, line.price);
          } else if (item.priceSeen === null) {
            state.setPriceSeen(key, line.price);
          }
          if (line.stock > 0 && item.quantity > line.stock) state.setQuantity(key, line.stock);
        }
        setLines(result);
        setNoticeByKey((previous) => {
          const merged: Record<string, string> = {};
          for (const line of result) {
            const key = cartKey(line.productId, line.variantId);
            const notice = next[key] ?? previous[key];
            if (notice) merged[key] = notice;
          }
          return merged;
        });
      })
      .catch(() => active && setLoadError(true));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, itemsKey, locale, attempt]);

  const rows: Row[] = (lines ?? []).flatMap((line) => {
    const key = cartKey(line.productId, line.variantId);
    const item = items.find((candidate) => cartKey(candidate.productId, candidate.variantId) === key);
    return item ? [{ key, item, line }] : [];
  });
  const selectable = rows.filter((row) => row.line.available && row.line.stock > 0);
  const selected = selectable.filter((row) => row.item.selected);
  const allSelected = selectable.length > 0 && selected.length === selectable.length;
  const notices = Object.values(noticeByKey);

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = selected.length > 0 && !allSelected;
  }, [selected.length, allSelected]);

  const count = selected.reduce((sum, row) => sum + row.item.quantity, 0);
  // The checkout's money rule IN THE DISPLAY CURRENCY: every unit price is converted
  // (rounded to the minor unit) before the totals, exactly like placeOrder does.
  const totals = computeOrderTotals(
    selected.map((row) => ({ price: money.fromUsd(row.line.price), basePrice: money.fromUsd(row.line.basePrice), quantity: row.item.quantity })),
    null,
    money.currency.code,
    deliveryPricing,
  );
  // "Selected (n)" shows the list total; "You save" the product discounts against it.
  const subtotal = totals.listTotal;
  const saved = totals.itemsDiscount;
  const delivery = totals.deliveryFee;
  const total = totals.total;
  /** Smallest amount the display currency can show (0.01 for USD / EUR / RUB). */
  const minorUnit = 10 ** -money.currency.fractionDigits;

  if (loadError && lines === null) {
    return (
      <div role="alert" className="mx-auto max-w-md rounded-md border border-border bg-surface p-8 text-center">
        <p className="text-sm text-danger">{tErrors("generic")}</p>
        <button
          type="button"
          onClick={() => setAttempt((n) => n + 1)}
          className="mt-4 rounded-sm bg-brand-700 px-4 py-2 text-sm font-medium text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {tCommon("retry")}
        </button>
      </div>
    );
  }

  if (!hydrated || lines === null) {
    return (
      <div className="flex justify-center py-16" aria-busy="true">
        <LoaderCircle aria-hidden="true" className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="mx-auto max-w-md rounded-md border border-border bg-surface p-8 text-center">
        <p className="text-lg font-semibold">{tEmpty("title")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{tEmpty("description")}</p>
        <Link href="/search" className="mt-6 inline-flex rounded-sm bg-brand-700 px-4 py-2 text-sm font-medium text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
          {tNav("catalog")}
        </Link>
      </div>
    );
  }

  const groups = new Map<number, { name: string; rows: Row[] }>();
  for (const row of rows) {
    const group = groups.get(row.line.seller.id) ?? { name: row.line.seller.name, rows: [] };
    group.rows.push(row);
    groups.set(row.line.seller.id, group);
  }

  return (
    <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_20rem] lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        {notices.length > 0 && (
          <div role="status" className="mb-4 rounded-md border border-yellow-300 bg-yellow-50 p-3 text-sm text-yellow-900">
            <p className="font-semibold">{t("changesNotice")}</p>
            <ul className="mt-1 list-disc ps-5">
              {notices.map((notice) => (
                <li key={notice}>{notice}</li>
              ))}
            </ul>
          </div>
        )}

        <label className="flex items-center gap-2 text-sm">
          <input
            ref={selectAllRef}
            type="checkbox"
            checked={allSelected}
            onChange={(event) => selectAll(event.target.checked)}
            className="size-4 accent-brand-700"
          />
          <span>{t("selectAll")}</span>
          <span className="text-muted-foreground">· {t("items", { count: rows.reduce((sum, row) => sum + row.item.quantity, 0) })}</span>
        </label>

        {[...groups.entries()].map(([sellerId, group]) => (
          <section key={sellerId} aria-label={t("seller", { seller: group.name })} className="mt-4 rounded-md border border-border bg-surface">
            <h2 className="border-b border-border px-4 py-2 text-sm font-semibold">
              <Link href={`/seller/${sellerId}`} className="hover:text-brand-700">
                {t("seller", { seller: group.name })}
              </Link>
            </h2>
            <ul className="divide-y divide-border">
              {group.rows.map(({ key, item, line }) => {
                const unavailable = !line.available || line.stock === 0;
                const max = Math.max(1, Math.min(99, line.stock));
                const unitPrice = money.fromUsd(line.price);
                const unitBasePrice = money.fromUsd(line.basePrice);
                return (
                  <li key={key} className={`flex gap-3 p-4 ${unavailable ? "opacity-70" : ""}`}>
                    <input
                      type="checkbox"
                      checked={item.selected && !unavailable}
                      disabled={unavailable}
                      onChange={(event) => setSelected(key, event.target.checked)}
                      aria-label={t("selectItem", { name: line.name })}
                      className="mt-1 size-4 shrink-0 accent-brand-700"
                    />
                    <Link href={`/p/${line.slug}`} className="relative aspect-[3/4] w-20 shrink-0 overflow-hidden rounded-sm bg-surface-muted">
                      {line.imageUrl && <Image src={line.imageUrl} alt="" fill sizes="80px" className="object-cover" />}
                    </Link>
                    <div className="min-w-0 flex-1">
                      <Link href={`/p/${line.slug}`} className="line-clamp-2 text-sm hover:text-brand-700">
                        {line.brandName && <span className="font-bold">{line.brandName} / </span>}
                        {line.name}
                      </Link>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {[line.color?.label, line.secondAxis ? `${line.secondAxis.name}: ${line.secondAxis.option.label}` : null].filter(Boolean).join(" · ")}
                      </p>
                      <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
                        <span className="font-bold text-brand-700">{money.format(unitPrice)}</span>
                        {unitBasePrice > unitPrice + minorUnit / 2 && (
                          <span className="text-xs text-muted-foreground line-through">
                            <span className="sr-only">{tCard("priceWas")} </span>
                            {money.format(unitBasePrice)}
                          </span>
                        )}
                      </div>
                      {unavailable ? (
                        <p className="mt-1 text-xs text-danger">{tCard("outOfStock")}</p>
                      ) : (
                        line.stock <= 5 && <p className="mt-1 text-xs text-danger">{t("stockLimit", { count: line.stock })}</p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <div role="group" aria-label={tCard("quantity", { count: item.quantity })} className="flex h-8 items-center rounded-sm border border-border">
                          <button type="button" onClick={() => setQuantity(key, item.quantity - 1)} aria-label={tCard("decrease")} className="flex h-full w-8 items-center justify-center hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700">
                            <Minus aria-hidden="true" className="size-3.5" />
                          </button>
                          <span className="min-w-8 text-center text-sm" aria-live="polite">
                            {format.number(item.quantity)}
                          </span>
                          <button type="button" onClick={() => setQuantity(key, Math.min(max, item.quantity + 1))} disabled={unavailable || item.quantity >= max} aria-label={tCard("increase")} className="flex h-full w-8 items-center justify-center hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-40">
                            <Plus aria-hidden="true" className="size-3.5" />
                          </button>
                        </div>
                        <button type="button" onClick={() => { addFavorite(line.productId); remove(key); }} className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-xs text-muted-foreground hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-700">
                          <Heart aria-hidden="true" className="size-3.5" />
                          {t("moveToFavorites")}
                        </button>
                        <button type="button" onClick={() => remove(key)} className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-xs text-muted-foreground hover:text-danger focus-visible:outline-2 focus-visible:outline-brand-700">
                          <Trash2 aria-hidden="true" className="size-3.5" />
                          {tCart("removeItem")}
                        </button>
                      </div>
                    </div>
                    <div className="hidden text-end sm:block">
                      <p className="font-bold">{money.format(unitPrice * item.quantity)}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      <aside className="md:sticky md:top-24 md:self-start" aria-labelledby="cart-summary">
        <div className="rounded-md border border-border bg-surface p-4">
          <h2 id="cart-summary" className="text-base font-bold">
            {t("summary")}
          </h2>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">{t("selected", { count })}</dt>
              <dd>{money.format(subtotal)}</dd>
            </div>
            {saved > 0 && (
              <div className="flex justify-between text-success">
                <dt>{t("saved")}</dt>
                <dd>−{money.format(saved)}</dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-muted-foreground">{t("delivery")}</dt>
              <dd className={delivery === 0 ? "text-success" : undefined}>{delivery === 0 ? tCommon("free") : money.format(delivery)}</dd>
            </div>
            <div className="flex justify-between border-t border-border pt-2 text-base font-bold">
              <dt>{tCart("total")}</dt>
              <dd className="text-brand-700">{money.format(total)}</dd>
            </div>
          </dl>
          {count > 0 && totals.amountToFreeDelivery > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">{t("freeDeliveryProgress", { amount: money.format(totals.amountToFreeDelivery) })}</p>
          )}
          <button
            type="button"
            onClick={openCityModal}
            className="mt-3 inline-flex items-center gap-1 text-xs text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <MapPin aria-hidden="true" className="size-3.5" />
            {t("deliveryTo", { city: tCity(`names.${city}`) })}
          </button>
          {count > 0 ? (
            <Link href="/checkout" onClick={handleCheckoutClick} aria-busy={leaving || undefined} className="mt-4 flex items-center justify-center gap-2 rounded-md bg-brand-700 px-4 py-3 text-center text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
              {leaving && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin" />}
              {t("proceed")}
            </Link>
          ) : (
            <button type="button" disabled className="mt-4 block w-full rounded-md bg-border px-4 py-3 text-center text-sm font-semibold text-muted-foreground">
              {t("nothingSelected")}
            </button>
          )}
        </div>
      </aside>

      {/* Phones: total + checkout stay reachable above the tab bar while the list scrolls. */}
      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-3 border-t border-border bg-surface px-4 py-2 shadow-[0_-4px_12px_rgb(0_0_0/0.06)] md:hidden">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-muted-foreground">{t("selected", { count })}</p>
          <p className="text-lg leading-tight font-extrabold text-brand-700">{money.format(total)}</p>
        </div>
        {count > 0 ? (
          <Link href="/checkout" onClick={handleCheckoutClick} aria-busy={leaving || undefined} className="inline-flex max-w-[60%] items-center gap-2 rounded-md bg-brand-700 px-4 py-2.5 text-center text-sm leading-tight font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
            {leaving && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin" />}
            {t("proceed")}
          </Link>
        ) : (
          <span className="max-w-[60%] rounded-md bg-border px-3 py-2 text-center text-xs leading-tight font-semibold text-muted-foreground">{t("nothingSelected")}</span>
        )}
      </div>
      <div aria-hidden="true" className="h-16 md:hidden" />
    </div>
  );
}
