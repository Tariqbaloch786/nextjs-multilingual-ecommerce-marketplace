/**
 * Payment provider selection (server only):
 *   STRIPE_SECRET_KEY + NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY → StripePaymentProvider
 *   otherwise                                             → MockPaymentProvider (always succeeds)
 *
 * The mock is the documented default when the Stripe keys are absent, also in
 * production builds (`npm start` QA runs without keys). Because every mock card
 * order is marked PAID without collecting money, using it with
 * NODE_ENV=production logs a loud warning once per process, and
 * getClientPaymentConfig() returns `isMockPayment: true` so the checkout shows
 * a visible "test payments" notice.
 */
import { isProduction, stripeEnabled } from "@/lib/env";
import { MockPaymentProvider } from "./mock";
import { StripePaymentProvider } from "./stripe";
import type { ClientPaymentConfig, PaymentProvider, PaymentProviderId } from "./types";

export type {
  CancelPaymentResult,
  ClientPaymentConfig,
  CreatePaymentInput,
  CreatePaymentResult,
  PaymentDetails,
  PaymentProvider,
  PaymentProviderId,
  PaymentStatusResult,
  RefundPaymentInput,
  RefundPaymentResult,
} from "./types";
export { stripeFractionDigits, stripeMinorUnits } from "./minor-units";

const providers: Partial<Record<PaymentProviderId, PaymentProvider>> = {};

let mockWarningShown = false;

/** Logs (once per process) that production card payments go to the always-succeeding mock. */
function warnIfMockInProduction(): void {
  if (mockWarningShown || !isProduction()) return;
  mockWarningShown = true;
  console.error(
    [
      "",
      "################################################################################",
      "[payments] WARNING: card payments are using the MOCK provider in production.",
      "[payments] Every card order is marked PAID without collecting any money.",
      "[payments] Set STRIPE_SECRET_KEY and NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY to take real payments.",
      "################################################################################",
      "",
    ].join("\n"),
  );
}

/** True when card payments go to the always-succeeding mock (no Stripe keys). */
export function isMockPayment(): boolean {
  return !stripeEnabled();
}

/** The active card payment provider (Stripe when configured, else the mock). */
export function getPaymentProvider(): PaymentProvider {
  if (stripeEnabled()) return getPaymentProviderById("stripe");
  warnIfMockInProduction();
  return getPaymentProviderById("mock");
}

/**
 * A specific provider, e.g. to re-check an order that was paid through Stripe.
 * Throws when asking for Stripe while it is not configured.
 */
export function getPaymentProviderById(id: PaymentProviderId): PaymentProvider {
  const existing = providers[id];
  if (existing) return existing;
  let provider: PaymentProvider;
  if (id === "stripe") {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey || !stripeEnabled()) throw new Error("Stripe is not configured");
    provider = new StripePaymentProvider(secretKey);
  } else {
    provider = new MockPaymentProvider();
  }
  providers[id] = provider;
  return provider;
}

/** Browser-side payment settings for the checkout page (publishable key only; `isMockPayment` is always set). */
export function getClientPaymentConfig(): ClientPaymentConfig {
  const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  if (stripeEnabled() && publishableKey) return { provider: "stripe", publishableKey, isMockPayment: false };
  warnIfMockInProduction();
  return { provider: "mock", isMockPayment: true };
}
