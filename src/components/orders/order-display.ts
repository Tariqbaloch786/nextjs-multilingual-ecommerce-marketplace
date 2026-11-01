/**
 * Display rules for order statuses (pure, client- and server-safe).
 */
import type { OrderStatusCode, PaymentStatusCode } from "@/lib/order-types";

/** What the payment badge shows: the stored payment status, or NOT_CHARGED (see paymentDisplayStatus). */
export type PaymentDisplayStatus = PaymentStatusCode | "NOT_CHARGED";

/**
 * A cancelled order whose payment is still PENDING or FAILED was never
 * charged: cash on delivery cancelled before delivery (releaseUnpaidOrder
 * stores FAILED), or a card payment that was cancelled or never completed.
 * A red "Payment failed" would read as a failed charge, so these show a
 * neutral "Not charged". Every other order shows its stored payment status
 * (a cancelled order that had been paid is REFUNDED).
 */
export function paymentDisplayStatus(order: { status: OrderStatusCode; paymentStatus: PaymentStatusCode }): PaymentDisplayStatus {
  if (order.status === "CANCELLED" && (order.paymentStatus === "PENDING" || order.paymentStatus === "FAILED")) return "NOT_CHARGED";
  return order.paymentStatus;
}
