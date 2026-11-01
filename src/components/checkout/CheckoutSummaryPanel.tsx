"use client";

import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import type { CheckoutLine } from "@/lib/cart-db";
import { formatMoney, type DisplayCurrency } from "@/lib/money";
import type { CheckoutTotals } from "@/lib/order-types";

interface Props {
  id: string;
  lines: readonly CheckoutLine[];
  totals: CheckoutTotals;
  promoCode: string | null;
  /** The checkout's display currency (summary.currency): every amount above is already in it. */
  currency: DisplayCurrency;
  /** Totals are being re-read from the server. */
  updating: boolean;
  promoField: ReactNode;
  /** Submit button, hints and errors. */
  children: ReactNode;
}

const variantText = (line: CheckoutLine): string =>
  [line.color?.label, line.secondAxis ? `${line.secondAxis.name}: ${line.secondAxis.option.label}` : null].filter(Boolean).join(" · ");

/**
 * Order summary (sticky on desktop, below the sections on phones): the
 * selected items, list total, product discounts, promo discount, delivery
 * fee and the total, then the promo field and the submit area.
 */
export function CheckoutSummaryPanel({ id, lines, totals, promoCode, currency, updating, promoField, children }: Props) {
  const t = useTranslations("checkout.summary");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const money = (value: number) => formatMoney(value, currency, locale);
  const headingId = `${id}-title`;
  const listId = `${id}-items`;

  return (
    <section id={id} aria-labelledby={headingId} className="min-w-0 scroll-mt-28 rounded-md border border-border bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={headingId} className="min-w-0 text-lg font-bold wrap-break-word">
          {t("title")}
        </h2>
        <Link href="/cart" className="inline-flex min-h-10 items-center text-sm text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
          {t("editCart")}
        </Link>
      </div>

      <h3 id={listId} className="sr-only">
        {t("itemsLabel")}
      </h3>
      <ul
        aria-labelledby={listId}
        // Long lists scroll inside the sticky panel on desktop; keep that region reachable by keyboard.
        tabIndex={lines.length > 3 ? 0 : undefined}
        className="mt-3 divide-y divide-border rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 md:max-h-[40vh] md:overflow-y-auto md:pe-1"
      >
        {lines.map((line) => {
          const variant = variantText(line);
          return (
            <li key={`${line.productId}:${line.variantId ?? 0}`} className="flex gap-3 py-2.5 first:pt-0">
              <div className="relative aspect-[3/4] w-12 shrink-0 overflow-hidden rounded-sm bg-surface-muted">
                {line.imageUrl && <Image src={line.imageUrl} alt="" fill sizes="48px" className="object-cover" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-sm wrap-break-word">
                  {line.brandName && <span className="font-semibold">{line.brandName} / </span>}
                  {line.name}
                </p>
                {variant && <p className="mt-0.5 text-xs wrap-break-word text-muted-foreground">{variant}</p>}
                <div className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="text-xs text-muted-foreground">{t("quantityPrice", { quantity: line.quantity, price: money(line.price) })}</span>
                  <span className="text-sm font-semibold">{money(line.price * line.quantity)}</span>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <dl className={`mt-3 space-y-2 border-t border-border pt-3 text-sm ${updating ? "opacity-60" : ""}`} aria-busy={updating || undefined}>
        <div className="flex justify-between gap-3">
          <dt className="min-w-0 wrap-break-word text-muted-foreground">{t("items", { count: totals.itemsCount })}</dt>
          <dd className="shrink-0">{money(totals.listTotal)}</dd>
        </div>
        {totals.itemsDiscount > 0 && (
          <div className="flex justify-between gap-3 text-green-700">
            <dt className="min-w-0 wrap-break-word">{t("itemsDiscount")}</dt>
            <dd className="shrink-0">−{money(totals.itemsDiscount)}</dd>
          </div>
        )}
        {promoCode && totals.promoDiscount > 0 && (
          <div className="flex justify-between gap-3 text-green-700">
            <dt className="min-w-0 break-all">{t("promo", { code: promoCode })}</dt>
            <dd className="shrink-0">−{money(totals.promoDiscount)}</dd>
          </div>
        )}
        <div className="flex justify-between gap-3">
          <dt className="min-w-0 wrap-break-word text-muted-foreground">{t("delivery")}</dt>
          <dd className={`min-w-0 max-w-[50%] text-end wrap-break-word ${totals.freeDelivery ? "font-medium text-green-700" : ""}`}>{totals.freeDelivery ? tCommon("free") : money(totals.deliveryFee)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2 text-base font-bold">
          <dt className="min-w-0 wrap-break-word">{t("total")}</dt>
          <dd className="shrink-0 text-xl text-brand-700">{money(totals.total)}</dd>
        </div>
      </dl>
      {totals.amountToFreeDelivery > 0 && (
        <p className="mt-2 text-xs wrap-break-word text-muted-foreground">{t("freeDeliveryHint", { amount: money(totals.amountToFreeDelivery) })}</p>
      )}

      <div className="mt-4 border-t border-border pt-4">{promoField}</div>
      <div className="mt-4">{children}</div>
    </section>
  );
}
