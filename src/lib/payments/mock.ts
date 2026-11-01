import type {
  CreatePaymentInput,
  CreatePaymentResult,
  PaymentProvider,
  PaymentStatusResult,
  RefundPaymentInput,
  RefundPaymentResult,
} from "./types";

const PREFIX = "mock_";
const REFUND_PREFIX = "mock_refund_";

/**
 * Local stand-in for a card processor (used when Stripe keys are absent):
 * every payment succeeds immediately with reference "mock_<orderNumber>". The
 * amount and currency (the order total in its display currency) are not sent
 * anywhere; the order row is the record of what was "charged".
 * Refunds of a mock payment always succeed with "mock_refund_<orderNumber>"
 * (the same reference for every retry, like an idempotent provider refund).
 */
export class MockPaymentProvider implements PaymentProvider {
  readonly id = "mock" as const;

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    if (!Number.isFinite(input.amount) || input.amount < 0) return { status: "failed", reference: null };
    return { status: "succeeded", reference: `${PREFIX}${input.orderNumber}` };
  }

  async getStatus(reference: string): Promise<PaymentStatusResult> {
    return reference.startsWith(PREFIX) ? "succeeded" : "failed";
  }

  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentResult> {
    if (!input.reference.startsWith(PREFIX) || input.reference.startsWith(REFUND_PREFIX)) return { status: "failed", reason: "unknown_payment" };
    if (!Number.isFinite(input.amount) || input.amount < 0) return { status: "failed", reason: "invalid_amount" };
    return { status: "refunded", refundReference: `${REFUND_PREFIX}${input.reference.slice(PREFIX.length)}` };
  }
}
