"use client";

import { LoaderCircle } from "lucide-react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import type { Ref } from "react";

/**
 * `message` is Stripe's own (localised) text for card / validation errors, null otherwise.
 * `recheck`: the PaymentIntent's real state is unknown — it is no longer
 * confirmable (already succeeded, or cancelled) or the network failed — so the
 * caller must ask the server before telling the shopper the payment failed.
 */
export type StripeStepResult = { ok: true } | { ok: false; message: string | null; recheck: boolean };

export interface StripePaymentHandle {
  /** Validates the Payment Element and collects wallet data (`elements.submit()`); call before placing the order. */
  submit(): Promise<StripeStepResult>;
  /**
   * Confirms a PaymentIntent (3-D Secure etc. happen here): the one placeOrder
   * created, or on a retry the fresh secret from resumeStripePayment — never a
   * stored one. Call submit() first.
   */
  confirm(clientSecret: string, returnUrl: string): Promise<StripeStepResult>;
}

export interface StripePaymentProps {
  publishableKey: string;
  /** Order total in Stripe's minor units (deferred intent: Elements is created before the PaymentIntent). */
  amountMinor: number;
  currency: string;
  /** Whether the Payment Element is complete (also `false` when it unmounts). */
  onCompleteChange: (complete: boolean) => void;
  ref?: Ref<StripePaymentHandle>;
}

/** Shown while the Stripe chunk loads (StripePaymentElement then shows the same line until Stripe.js is ready). */
function StripeLoading() {
  const t = useTranslations("payment.stripe");
  return (
    <p className="mb-2 flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
      <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
      {t("loading")}
    </p>
  );
}

/**
 * Stripe Payment Element (see StripePaymentElement) behind next/dynamic: @stripe/stripe-js
 * and @stripe/react-stripe-js load only when a card payment through Stripe is shown, never
 * with the checkout or order pages themselves. Forwards `ref` (StripePaymentHandle).
 */
export const StripePayment = dynamic<StripePaymentProps>(() => import("./StripePaymentElement").then((module) => module.StripePaymentElement), {
  ssr: false,
  loading: () => <StripeLoading />,
});
