import { useLocale, useTranslations } from "next-intl";
import { formatMoney, type DisplayCurrency } from "@/lib/money";
import type { OrderTotalsDto } from "@/lib/order-types";

type Props = {
  totals: OrderTotalsDto;
  /** The order's snapshot currency (`displayCurrency` of the order DTO): the totals are already in it. */
  currency: DisplayCurrency;
  promoCode: string | null;
  className?: string;
};

/**
 * Money summary of a placed order, in the same order as the cart and
 * checkout: items at list price, product discounts, promo code, delivery,
 * total. Amounts are the order's snapshot, formatted in its currency with
 * formatMoney (never converted again). Server- and client-safe.
 */
export function OrderTotals({ totals, currency, promoCode, className = "" }: Props) {
  const t = useTranslations("orders.summary");
  const locale = useLocale();
  const money = (value: number) => formatMoney(value, currency, locale);

  return (
    <dl className={`space-y-2 text-sm ${className}`}>
      <div className="flex justify-between gap-3">
        <dt className="min-w-0 text-muted-foreground">{t("items", { count: totals.itemsCount })}</dt>
        <dd className="shrink-0">{money(totals.listTotal)}</dd>
      </div>
      {totals.itemsDiscount > 0 && (
        <div className="flex justify-between gap-3">
          <dt className="min-w-0 text-muted-foreground">{t("itemDiscounts")}</dt>
          <dd className="shrink-0 text-success">{money(-totals.itemsDiscount)}</dd>
        </div>
      )}
      {totals.promoDiscount > 0 && (
        <div className="flex justify-between gap-3">
          <dt className="min-w-0 text-muted-foreground wrap-break-word">{promoCode ? t("promo", { code: promoCode }) : t("promoNoCode")}</dt>
          <dd className="shrink-0 text-success">{money(-totals.promoDiscount)}</dd>
        </div>
      )}
      <div className="flex justify-between gap-3">
        <dt className="min-w-0 text-muted-foreground">{t("delivery")}</dt>
        <dd className={`shrink-0 ${totals.deliveryFee === 0 ? "text-success" : ""}`}>
          {totals.deliveryFee === 0 ? t("free") : money(totals.deliveryFee)}
        </dd>
      </div>
      <div className="flex justify-between gap-3 border-t border-border pt-2 text-base font-bold">
        <dt className="min-w-0">{t("total")}</dt>
        <dd className="shrink-0 text-brand-700">{money(totals.total)}</dd>
      </div>
    </dl>
  );
}
