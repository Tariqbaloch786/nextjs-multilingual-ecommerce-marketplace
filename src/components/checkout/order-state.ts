/**
 * Pure order-state helpers for the checkout and the order success page
 * (client-safe: no Prisma, no Node APIs).
 */
import type { OrderStatusCode, PaymentMethodCode, PaymentStatusCode } from "@/lib/order-types";

/** How many unpaid card orders the checkout lists at most. */
export const MAX_UNPAID_ORDER_NOTICES = 3;

/**
 * Query parameter Stripe appends when it redirects back to the success page;
 * the checkout sets it too when the browser confirmed a card payment the
 * server has not recorded yet, so the success page confirms it (PaymentReturnHandler).
 * Lives here, not in the "use client" handler, so server pages can import the value.
 */
export const PAYMENT_RETURN_PARAM = "redirect_status";

/**
 * The address order confirmations go to: the account's email, and only once
 * it is verified. Mirrors orderConfirmationRecipient() in
 * src/lib/email/order-confirmation.ts (the checkout's typed recipient email
 * is never a destination). Null for phone-only or unverified accounts.
 */
export function confirmationEmailFor(profile: { email: string | null; emailVerified: boolean } | null): string | null {
  return profile?.email && profile.emailVerified ? profile.email : null;
}

/**
 * Where the confirmation of this order has actually been sent, or null when
 * none went out. placeOrder emails cash-on-delivery orders at placement and
 * card orders only once they are paid (an unpaid or abandoned Stripe order
 * gets none). A refunded card order was paid first, so it was sent too.
 */
export function confirmationSentTo(
  accountEmail: string | null,
  payment: { method: PaymentMethodCode; status: PaymentStatusCode; paidAt: string | null },
): string | null {
  if (!accountEmail) return null;
  const sent = payment.method === "CASH_ON_DELIVERY" || payment.paidAt !== null || payment.status === "PAID" || payment.status === "REFUNDED";
  return sent ? accountEmail : null;
}

/**
 * A card order that was placed but never paid (status NEW, payment PENDING or
 * FAILED): e.g. a declined Stripe payment or a closed tab. The shopper can pay
 * for it or cancel it on the order page (/account/orders/{number}).
 */
export function isUnpaidCardOrder(order: { status: OrderStatusCode; paymentMethod: PaymentMethodCode; paymentStatus: PaymentStatusCode }): boolean {
  return order.status === "NEW" && order.paymentMethod === "CARD" && (order.paymentStatus === "PENDING" || order.paymentStatus === "FAILED");
}

/** Numbers of the newest unpaid card orders (input newest first), at most MAX_UNPAID_ORDER_NOTICES. */
export function unpaidCardOrderNumbers(
  orders: readonly { number: string; status: OrderStatusCode; paymentMethod: PaymentMethodCode; paymentStatus: PaymentStatusCode }[],
): string[] {
  return orders
    .filter(isUnpaidCardOrder)
    .slice(0, MAX_UNPAID_ORDER_NOTICES)
    .map((order) => order.number);
}
