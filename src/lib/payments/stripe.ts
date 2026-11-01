/**
 * Stripe card payments (server only). Constructed only when `stripeEnabled()`
 * (STRIPE_SECRET_KEY + NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY). Flow:
 *   1. placeOrder → createPayment → PaymentIntent in the order's display
 *      currency (Order.currency, lower-case code; amount = the order total in
 *      Stripe's integer units, stripeMinorUnits; automatic_payment_methods,
 *      metadata.orderNumber + orderKey) → clientSecret to the browser;
 *   2. the browser confirms with Stripe Elements;
 *   3. confirmStripePayment → retrievePayment(paymentIntentId) → the intent's
 *      order number, amount and currency are checked against the order snapshot → PAID.
 * Abandoned intents are cancelled (cancelPayment) before their order releases its stock.
 * An admin's cancellation of a PAID card order refunds it first (refundPayment:
 * full amount, idempotency key stable per order).
 *
 * Written against the stripe@23 typings; it cannot be exercised without keys,
 * so the refund path is unit-tested with a stubbed client (see StripeApi).
 */
import Stripe from "stripe";
import { stripeMinorUnits } from "./minor-units";
import type {
  CancelPaymentResult,
  CreatePaymentInput,
  CreatePaymentResult,
  PaymentDetails,
  PaymentProvider,
  PaymentStatusResult,
  RefundPaymentInput,
  RefundPaymentResult,
} from "./types";

export { stripeFractionDigits, stripeMinorUnits } from "./minor-units";

/** The part of the Stripe client this provider uses (a stub can replace it in tests). */
export interface StripeApi {
  paymentIntents: Pick<Stripe["paymentIntents"], "create" | "retrieve" | "cancel">;
  refunds: Pick<Stripe["refunds"], "create" | "list">;
}

/** PaymentIntent states the browser can still confirm. */
const RESUMABLE = new Set(["requires_payment_method", "requires_confirmation", "requires_action"]);

function coarseStatus(status: string): PaymentStatusResult {
  switch (status) {
    case "succeeded":
      return "succeeded";
    case "canceled":
    case "requires_payment_method":
      // requires_payment_method after a confirmation attempt = the card was declined.
      return "failed";
    default:
      // processing, requires_action, requires_confirmation, requires_capture
      return "processing";
  }
}

/** Idempotency key: order number + amount + currency (+ the order row key when given). */
export function paymentIdempotencyKey(input: Pick<CreatePaymentInput, "orderNumber" | "amount" | "currency" | "orderKey">): string {
  const currency = input.currency.toLowerCase();
  const parts = ["order", input.orderNumber, String(stripeMinorUnits(input.amount, currency)), currency];
  if (input.orderKey) parts.push(input.orderKey);
  return parts.join("-");
}

const errorField = (error: unknown, field: "code" | "type"): string | null => {
  if (typeof error !== "object" || error === null) return null;
  const value = (error as Record<string, unknown>)[field];
  return typeof value === "string" ? value : null;
};

const isUnexpectedState = (error: unknown): boolean => errorField(error, "code") === "payment_intent_unexpected_state";

/**
 * Stripe answered and refused the request (bad parameters, nothing left to
 * refund, a reused idempotency key with other parameters): retrying the same
 * request cannot help. Connection, rate-limit, authentication and server
 * errors are not refusals; they are rethrown (provider unreachable).
 */
const isRefusal = (error: unknown): boolean => {
  const type = errorField(error, "type");
  return type === "StripeInvalidRequestError" || type === "StripeCardError" || type === "StripeIdempotencyError";
};

/**
 * Stripe refund states: `succeeded` / `pending` (on its way) and
 * `requires_action` (the customer has to provide details; Stripe emails them)
 * all mean the money is being returned; `failed` / `canceled` mean it is not.
 */
function refundResult(refund: Pick<Stripe.Refund, "id" | "status" | "failure_reason">): RefundPaymentResult {
  if (refund.status === "failed" || refund.status === "canceled") {
    return { status: "failed", reason: refund.failure_reason ?? refund.status };
  }
  return { status: "refunded", refundReference: refund.id };
}

export class StripePaymentProvider implements PaymentProvider {
  readonly id = "stripe" as const;
  private readonly client: StripeApi;

  /** `client`: a ready Stripe client (tests pass a stub); otherwise one is built from the secret key. */
  constructor(secretKey: string, client?: StripeApi) {
    this.client = client ?? new Stripe(secretKey, { maxNetworkRetries: 2, timeout: 20_000 });
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    try {
      const intent = await this.client.paymentIntents.create(
        {
          amount: stripeMinorUnits(input.amount, input.currency),
          currency: input.currency.toLowerCase(),
          automatic_payment_methods: { enabled: true },
          metadata: { orderNumber: input.orderNumber, ...(input.orderKey ? { orderKey: input.orderKey } : {}) },
          description: `Order ${input.orderNumber}`,
          ...(input.email ? { receipt_email: input.email } : {}),
        },
        // Retrying the same order never creates a second PaymentIntent; a different amount,
        // currency or order row never replays an old one.
        { idempotencyKey: paymentIdempotencyKey(input) },
      );
      if (intent.status === "succeeded") return { status: "succeeded", reference: intent.id };
      if (intent.status === "canceled" || !intent.client_secret) return { status: "failed", reference: intent.id };
      return { status: "requires_action", reference: intent.id, clientSecret: intent.client_secret };
    } catch (error) {
      console.error(`[payments] stripe: creating the PaymentIntent for ${input.orderNumber} failed`, error);
      return { status: "failed", reference: null };
    }
  }

  async getStatus(reference: string): Promise<PaymentStatusResult> {
    const intent = await this.client.paymentIntents.retrieve(reference);
    return coarseStatus(intent.status);
  }

  async retrievePayment(reference: string): Promise<PaymentDetails> {
    const intent = await this.client.paymentIntents.retrieve(reference);
    const metadata = intent.metadata ?? {};
    return {
      reference: intent.id,
      status: coarseStatus(intent.status),
      rawStatus: intent.status,
      resumable: RESUMABLE.has(intent.status) && Boolean(intent.client_secret),
      clientSecret: intent.client_secret ?? null,
      amountMinor: intent.amount,
      currency: intent.currency.toLowerCase(),
      orderNumber: typeof metadata.orderNumber === "string" ? metadata.orderNumber : null,
      orderKey: typeof metadata.orderKey === "string" ? metadata.orderKey : null,
    };
  }

  async cancelPayment(reference: string): Promise<CancelPaymentResult> {
    try {
      await this.client.paymentIntents.cancel(reference);
      return "canceled";
    } catch (error) {
      if (!isUnexpectedState(error)) throw error;
      // Already canceled, succeeded or processing: look at what it is now.
      const intent = await this.client.paymentIntents.retrieve(reference);
      return intent.status === "canceled" ? "canceled" : "not_cancelable";
    }
  }

  /**
   * Refunds `amount` of the PaymentIntent `reference` (amount in Stripe's units
   * for the payment's currency; the caller passes the order total and
   * Order.currency, which the intent was created with). The idempotency key
   * makes a retry within Stripe's 24-hour window return the same refund; a
   * retry after that finds the intent already refunded and returns the existing
   * refund instead of failing.
   */
  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentResult> {
    const amount = stripeMinorUnits(input.amount, input.currency);
    if (!Number.isSafeInteger(amount) || amount <= 0) return { status: "failed", reason: "invalid_amount" };
    try {
      const refund = await this.client.refunds.create(
        { payment_intent: input.reference, amount, metadata: { refundKey: input.idempotencyKey } },
        { idempotencyKey: input.idempotencyKey },
      );
      return refundResult(refund);
    } catch (error) {
      const code = errorField(error, "code");
      if (code === "charge_already_refunded") {
        const existing = await this.client.refunds.list({ payment_intent: input.reference, limit: 10 });
        const done = existing.data.find((refund) => refund.status !== "failed" && refund.status !== "canceled");
        if (done) return { status: "refunded", refundReference: done.id };
      }
      if (isRefusal(error)) {
        console.error(`[payments] stripe: refund of ${input.reference} refused (${code ?? errorField(error, "type") ?? "unknown"})`, error);
        return { status: "failed", reason: code ?? "refused" };
      }
      throw error;
    }
  }
}
