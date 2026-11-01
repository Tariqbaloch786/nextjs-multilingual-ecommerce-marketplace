import { useTranslations } from "next-intl";
import type { OrderStatusCode, PaymentStatusCode } from "@/lib/order-types";

const ORDER_STATUS_CLASS: Record<OrderStatusCode, string> = {
  NEW: "bg-brand-50 text-brand-800 ring-brand-200",
  PAID: "bg-green-50 text-green-800 ring-green-200",
  PACKED: "bg-amber-50 text-amber-900 ring-amber-200",
  SHIPPED: "bg-sky-50 text-sky-900 ring-sky-200",
  DELIVERED: "bg-emerald-100 text-emerald-900 ring-emerald-300",
  CANCELLED: "bg-neutral-100 text-neutral-700 ring-neutral-300",
};

const PAYMENT_STATUS_CLASS: Record<PaymentStatusCode, string> = {
  PENDING: "bg-amber-50 text-amber-900 ring-amber-200",
  PAID: "bg-green-50 text-green-800 ring-green-200",
  FAILED: "bg-red-50 text-red-800 ring-red-200",
  REFUNDED: "bg-neutral-100 text-neutral-700 ring-neutral-300",
};

const pillClass = "inline-flex max-w-full items-center rounded-full px-2.5 py-0.5 text-xs font-semibold wrap-break-word ring-1 ring-inset";

/** Order status pill (server or client). */
export function OrderStatusPill({ status }: { status: OrderStatusCode }) {
  const t = useTranslations("orderStatus");
  return <span className={`${pillClass} ${ORDER_STATUS_CLASS[status]}`}>{t(status)}</span>;
}

/** Payment status pill (server or client). */
export function PaymentStatusPill({ status }: { status: PaymentStatusCode }) {
  const t = useTranslations("paymentStatus");
  return <span className={`${pillClass} ${PAYMENT_STATUS_CLASS[status]}`}>{t(status)}</span>;
}
