/** Card payment providers. Cash on delivery never goes through a provider. */
export type PaymentProviderId = "mock" | "stripe";

export interface CreatePaymentInput {
  /** Order number, e.g. "2026-000123" (part of the idempotency key, stored in the provider's metadata). */
  orderNumber: string;
  /** Amount in major units of `currency` (e.g. 12.5 = $12.50): the order total in its display currency. */
  amount: number;
  /** ISO 4217 code of the order's display currency (Order.currency), any case. */
  currency: string;
  email?: string | null;
  /**
   * Optional value unique to the order ROW (placeOrder passes `<order id>.<createdAt ms>`).
   * Added to the idempotency key and the metadata so a reused order number
   * (database reset, a second environment on the same Stripe account) can
   * never replay or match another order's payment.
   */
  orderKey?: string;
}

export interface CreatePaymentResult {
  /**
   * succeeded       → the order can be marked PAID now (mock).
   * requires_action → the browser must confirm with `clientSecret` (Stripe Elements),
   *                   then the server re-checks with `getStatus(reference)`.
   * failed          → the payment could not be started.
   */
  status: "succeeded" | "requires_action" | "failed";
  /** Provider reference stored in Order.paymentRef (PaymentIntent id, "mock_<number>"). */
  reference: string | null;
  clientSecret?: string;
}

export type PaymentStatusResult = "succeeded" | "processing" | "failed";

/** Full state of a provider payment (Stripe), used to verify, resume and release orders. */
export interface PaymentDetails {
  reference: string;
  /** Coarse status, same mapping as `getStatus`. */
  status: PaymentStatusResult;
  /** Provider-specific state, e.g. Stripe's "requires_payment_method". */
  rawStatus: string;
  /** True while the browser can (still) confirm the payment with `clientSecret`. */
  resumable: boolean;
  clientSecret: string | null;
  /** Amount in the provider's integer minor units. */
  amountMinor: number;
  /** Lower-case ISO 4217 code. */
  currency: string;
  /** metadata.orderNumber, when the payment was created by this store. */
  orderNumber: string | null;
  /** metadata.orderKey (see CreatePaymentInput.orderKey), when present. */
  orderKey: string | null;
}

/** canceled = the payment can no longer succeed; not_cancelable = it already succeeded or is being processed. */
export type CancelPaymentResult = "canceled" | "not_cancelable";

export interface RefundPaymentInput {
  /** Provider reference of the succeeded payment (Order.paymentRef). */
  reference: string;
  /** Amount to refund in major units of `currency` (the order total for a full refund). */
  amount: number;
  /** ISO 4217 code of the payment (Order.currency), any case. */
  currency: string;
  /** Stable per order (e.g. "refund-<order number>-<order id>") so a retry never refunds twice. */
  idempotencyKey: string;
}

/** refunded = the money is (being) returned; failed = nothing was refunded (the order must stay PAID). */
export type RefundPaymentResult = { status: "refunded"; refundReference: string | null } | { status: "failed"; reason: string };

export interface PaymentProvider {
  readonly id: PaymentProviderId;
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;
  getStatus(reference: string): Promise<PaymentStatusResult>;
  /** Optional (Stripe): the payment's full state. Throws when the provider cannot be reached. */
  retrievePayment?(reference: string): Promise<PaymentDetails>;
  /** Optional (Stripe): cancels a payment that has not succeeded, so a late confirmation cannot charge the card. */
  cancelPayment?(reference: string): Promise<CancelPaymentResult>;
  /**
   * Refund of a succeeded payment (the admin's cancellation of a paid card order;
   * mock: always refunded). Expected refusals come back as `failed`; it throws only
   * when the provider cannot be reached. The same `idempotencyKey` never refunds twice.
   */
  refundPayment(input: RefundPaymentInput): Promise<RefundPaymentResult>;
}

/**
 * What the checkout page needs in the browser (never contains secrets).
 * `isMockPayment` is always set by getClientPaymentConfig(): true means card
 * payments go to the always-succeeding test provider, so the UI must show a
 * visible "test payments" notice.
 */
export type ClientPaymentConfig =
  | { provider: "mock"; isMockPayment?: boolean }
  | { provider: "stripe"; publishableKey: string; isMockPayment?: boolean };
