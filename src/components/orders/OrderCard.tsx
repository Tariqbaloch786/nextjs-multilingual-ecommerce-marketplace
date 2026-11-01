import { ChevronRight } from "lucide-react";
import Image from "next/image";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { paymentDisplayStatus } from "@/components/orders/order-display";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/orders/OrderStatusBadge";
import { Link } from "@/i18n/navigation";
import { formatMoney } from "@/lib/money";
import type { OrderSummaryDto } from "@/lib/order-types";

/**
 * One row of the orders list: number (the card's link to the details page),
 * date, status, item thumbnails, delivery method and total. The payment
 * status is shown only when it is not simply "paid" (awaiting cash payment,
 * refunded, failed, or "not charged" for a cancelled order that was never
 * paid). Server- and client-safe.
 */
export function OrderCard({ order }: { order: OrderSummaryDto }) {
  const t = useTranslations("orders");
  const tDelivery = useTranslations("deliveryMethod");
  const format = useFormatter();
  const locale = useLocale();
  const date = format.dateTime(new Date(order.createdAt), { dateStyle: "long" });
  // The order's snapshot total, in the currency it was charged in.
  const total = formatMoney(order.total, order.displayCurrency, locale);
  const payment = paymentDisplayStatus(order);

  return (
    <article className="relative rounded-md border border-border bg-surface p-4 transition-colors focus-within:border-brand-300 hover:border-brand-300">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold wrap-break-word">
            <Link
              href={`/account/orders/${order.number}`}
              className="after:absolute after:inset-0 after:rounded-md hover:text-brand-700 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-brand-700"
            >
              {t("number", { number: order.number })}
            </Link>
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{t("placedOn", { date })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <OrderStatusBadge status={order.status} />
          {payment !== "PAID" && <PaymentStatusBadge status={payment} />}
        </div>
      </div>

      {order.previewImages.length > 0 && (
        <ul aria-hidden="true" className="mt-3 flex gap-2">
          {order.previewImages.map((url, index) => (
            <li key={`${url}-${index}`} className="relative aspect-[3/4] w-12 shrink-0 overflow-hidden rounded-sm bg-surface-muted">
              <Image src={url} alt="" fill sizes="48px" className="object-cover" />
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-t border-border pt-3">
        <div className="min-w-0 space-y-0.5 text-sm">
          <p className="flex min-w-0 flex-wrap gap-x-1.5 text-muted-foreground">
            <span>{t("items", { count: order.itemsCount })}</span>
            <span aria-hidden="true">·</span>
            <span className="min-w-0 wrap-break-word">{tDelivery(order.deliveryMethod)}</span>
          </p>
          <p className="flex flex-wrap items-baseline gap-x-1.5">
            <span className="text-muted-foreground">{t("total")}</span>
            <span className="text-base font-bold text-foreground">{total}</span>
          </p>
        </div>
        {/* Visual affordance only: the order number above is the link. */}
        <span aria-hidden="true" className="inline-flex items-center gap-0.5 text-sm font-medium text-brand-700">
          {t("openDetails")}
          <ChevronRight className="size-4 rtl:rotate-180" />
        </span>
      </div>
    </article>
  );
}
