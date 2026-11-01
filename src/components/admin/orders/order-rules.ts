/**
 * Admin order rules (client-safe: no Prisma, no Node APIs). Shared by the
 * server (src/lib/admin/orders.ts, src/actions/admin/orders.ts) and the order
 * page's status controls, so the buttons offered are exactly the changes the
 * server accepts.
 *
 * Status changes an ADMIN may make:
 *   NEW     → PAID, PACKED (cash on delivery only), CANCELLED
 *   PAID    → PACKED, CANCELLED
 *   PACKED  → SHIPPED, CANCELLED
 *   SHIPPED → DELIVERED, CANCELLED
 *   DELIVERED and CANCELLED are final.
 *
 * Side effects (statusChangeEffects):
 *   → PAID       payment PAID (+ paidAt) — the admin confirms the money arrived
 *   → DELIVERED  cash on delivery: payment PAID (+ paidAt); card orders are already paid
 *   → CANCELLED  stock of every line goes back to its variant, the promo use is
 *                given back, a PAID payment becomes REFUNDED, an unpaid one FAILED
 *                (shown as "Not charged", like a shopper's own cancellation)
 */
import { z } from "zod";
import { formError } from "@/components/admin/form/schema";
import {
  ORDER_STATUSES,
  type OrderStatusCode,
  type PaymentMethodCode,
  type PaymentStatusCode,
} from "@/lib/order-types";

/** Every status an order may move to from each status (before the cash-only rule). */
export const ADMIN_ORDER_TRANSITIONS: Readonly<Record<OrderStatusCode, readonly OrderStatusCode[]>> = {
  NEW: ["PAID", "PACKED", "CANCELLED"],
  PAID: ["PACKED", "CANCELLED"],
  PACKED: ["SHIPPED", "CANCELLED"],
  SHIPPED: ["DELIVERED", "CANCELLED"],
  DELIVERED: [],
  CANCELLED: [],
};

/** Statuses a status change can lead to (NEW is only ever the first status). */
export const TARGET_ORDER_STATUSES = ["PAID", "PACKED", "SHIPPED", "DELIVERED", "CANCELLED"] as const;
export type TargetOrderStatus = (typeof TARGET_ORDER_STATUSES)[number];

export interface OrderStateForRules {
  status: OrderStatusCode;
  paymentMethod: PaymentMethodCode;
}

/** The statuses the order can be moved to now (in workflow order, CANCELLED last). */
export function nextOrderStatuses(order: OrderStateForRules): TargetOrderStatus[] {
  return ADMIN_ORDER_TRANSITIONS[order.status].filter(
    (to): to is TargetOrderStatus => !(order.status === "NEW" && to === "PACKED" && order.paymentMethod !== "CASH_ON_DELIVERY"),
  );
}

export function canChangeOrderStatus(order: OrderStateForRules, to: OrderStatusCode): boolean {
  return (nextOrderStatuses(order) as readonly OrderStatusCode[]).includes(to);
}

export interface StatusChangeEffects {
  /** Payment status after the change. */
  paymentStatus: PaymentStatusCode;
  /** paidAt is set to the change time. */
  markPaid: boolean;
  /** The ordered quantities go back to their variants' stock. */
  restoreStock: boolean;
  /** The promo code's use is given back (usedCount − 1). */
  releasePromo: boolean;
  /** A paid order is marked REFUNDED (the money has to be returned). */
  refund: boolean;
}

/** What a status change does besides the status itself (see the module comment). */
export function statusChangeEffects(
  order: OrderStateForRules & { paymentStatus: PaymentStatusCode },
  to: TargetOrderStatus,
): StatusChangeEffects {
  const none: StatusChangeEffects = { paymentStatus: order.paymentStatus, markPaid: false, restoreStock: false, releasePromo: false, refund: false };
  switch (to) {
    case "PAID":
      return order.paymentStatus === "PAID" ? none : { ...none, paymentStatus: "PAID", markPaid: true };
    case "DELIVERED":
      return order.paymentMethod === "CASH_ON_DELIVERY" && order.paymentStatus !== "PAID" ? { ...none, paymentStatus: "PAID", markPaid: true } : none;
    case "CANCELLED": {
      const refund = order.paymentStatus === "PAID";
      const paymentStatus: PaymentStatusCode = refund ? "REFUNDED" : order.paymentStatus === "REFUNDED" ? "REFUNDED" : "FAILED";
      return { paymentStatus, markPaid: false, restoreStock: true, releasePromo: true, refund };
    }
    default:
      return none;
  }
}

// ---------------------------------------------------------------------------
// Action inputs (validated again on the server)
// ---------------------------------------------------------------------------

/** Order numbers look like "2026-000001" (src/lib/orders.ts). */
export const ORDER_NUMBER_PATTERN = /^\d{4}-\d{6,}$/;

export const orderNumberSchema = z.string().trim().regex(ORDER_NUMBER_PATTERN, formError("invalid"));

export const changeOrderStatusSchema = z.object({
  number: orderNumberSchema,
  /** The status the admin saw; anything else in the database → conflict. */
  from: z.enum(ORDER_STATUSES),
  to: z.enum(TARGET_ORDER_STATUSES),
});
export type ChangeOrderStatusInput = z.input<typeof changeOrderStatusSchema>;

/** Longest internal note (characters). */
export const INTERNAL_NOTE_MAX = 4000;

export const orderNoteFormSchema = z.object({
  note: z
    .string({ error: formError("invalid") })
    .max(INTERNAL_NOTE_MAX, formError("tooLong", { max: INTERNAL_NOTE_MAX }))
    .transform((value) => value.trim()),
});

export const saveOrderNoteSchema = orderNoteFormSchema.extend({
  number: orderNumberSchema,
  /** The note the form was loaded with (null = none); a different note in the database → conflict. */
  previous: z.string().max(70_000).nullable(),
});
export type SaveOrderNoteInput = z.input<typeof saveOrderNoteSchema>;
