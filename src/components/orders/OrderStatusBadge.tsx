import { useTranslations } from "next-intl";
import type { PaymentDisplayStatus } from "@/components/orders/order-display";
import type { OrderStatusCode } from "@/lib/order-types";

/**
 * Pill badges for order and payment statuses. Server- and client-safe (no
 * directive, no server imports). Each status has its own colour, and the
 * translated label always carries the meaning (colour is never the only cue).
 * Long labels wrap inside the pill instead of overflowing.
 */

const ORDER_STYLES: Record<OrderStatusCode, { badge: string; dot: string }> = {
  NEW: { badge: "bg-sky-100 text-sky-900", dot: "bg-sky-600" },
  PAID: { badge: "bg-brand-100 text-brand-900", dot: "bg-brand-600" },
  PACKED: { badge: "bg-amber-100 text-amber-900", dot: "bg-amber-500" },
  SHIPPED: { badge: "bg-cyan-100 text-cyan-900", dot: "bg-cyan-600" },
  DELIVERED: { badge: "bg-green-100 text-green-900", dot: "bg-green-600" },
  CANCELLED: { badge: "bg-red-100 text-red-900", dot: "bg-red-600" },
};

const PAYMENT_STYLES: Record<PaymentDisplayStatus, { badge: string; dot: string }> = {
  PENDING: { badge: "bg-amber-50 text-amber-900 ring-1 ring-amber-200", dot: "bg-amber-500" },
  PAID: { badge: "bg-green-50 text-green-900 ring-1 ring-green-200", dot: "bg-green-600" },
  FAILED: { badge: "bg-red-50 text-red-900 ring-1 ring-red-200", dot: "bg-red-600" },
  REFUNDED: { badge: "bg-neutral-100 text-neutral-800 ring-1 ring-neutral-200", dot: "bg-neutral-500" },
  NOT_CHARGED: { badge: "bg-surface-muted text-muted-foreground ring-1 ring-border", dot: "bg-neutral-400" },
};

const BASE =
  "inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs leading-tight font-semibold";

function Badge({ label, styles, className }: { label: string; styles: { badge: string; dot: string }; className: string }) {
  return (
    <span className={`${BASE} ${styles.badge} ${className}`}>
      <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${styles.dot}`} />
      <span className="min-w-0 wrap-break-word">{label}</span>
    </span>
  );
}

export function OrderStatusBadge({ status, className = "" }: { status: OrderStatusCode; className?: string }) {
  const t = useTranslations("orderStatus");
  return <Badge label={t(status)} styles={ORDER_STYLES[status]} className={className} />;
}

/** Pass `paymentDisplayStatus(order)` so cancelled, never-paid orders read "Not charged". */
export function PaymentStatusBadge({ status, className = "" }: { status: PaymentDisplayStatus; className?: string }) {
  const t = useTranslations("paymentStatus");
  const tOrders = useTranslations("orders.payment");
  const label = status === "NOT_CHARGED" ? tOrders("notCharged") : t(status);
  return <Badge label={label} styles={PAYMENT_STYLES[status]} className={className} />;
}
