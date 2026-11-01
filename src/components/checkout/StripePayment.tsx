"use client";

import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe, type Appearance, type Stripe, type StripeElementLocale, type StripeElementsOptions, type StripeError } from "@stripe/stripe-js";
import { LoaderCircle, Lock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import type { LocaleCode } from "@/config/site";
import { CheckoutNotice } from "./ui";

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

/** Locales of the Payment Element; Bengali is not offered by Stripe, so it follows the browser. */
const STRIPE_LOCALES: Record<LocaleCode, StripeElementLocale> = {
  en: "en",
  "pt-BR": "pt-BR",
  ru: "ru",
  bn: "auto",
  es: "es",
  "zh-CN": "zh",
  de: "de",
  fr: "fr",
};

// One Stripe.js instance per publishable key for the whole session.
const stripeByKey = new Map<string, Promise<Stripe | null>>();
function getStripe(publishableKey: string): Promise<Stripe | null> {
  let promise = stripeByKey.get(publishableKey);
  if (!promise) {
    promise = loadStripe(publishableKey).catch(() => null);
    stripeByKey.set(publishableKey, promise);
  }
  return promise;
}

/** Design tokens from globals.css so the iframe follows a rebrand. */
function readToken(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

const userMessage = (error: StripeError): string | null =>
  (error.type === "card_error" || error.type === "validation_error") && error.message ? error.message : null;

/** Confirm errors after which the intent may have succeeded (or been cancelled) regardless of what this call saw. */
const needsRecheck = (error: StripeError): boolean => error.code === "payment_intent_unexpected_state" || error.type === "api_connection_error";

interface Props {
  publishableKey: string;
  /** Order total in Stripe's minor units (deferred intent: Elements is created before the PaymentIntent). */
  amountMinor: number;
  currency: string;
  /** Whether the Payment Element is complete (also `false` when it unmounts). */
  onCompleteChange: (complete: boolean) => void;
  ref?: Ref<StripePaymentHandle>;
}

/**
 * Stripe Payment Element with a deferred PaymentIntent (`mode: "payment"`):
 * submit() validates it before placeOrderAction, confirm() then confirms the
 * intent placeOrder created (`redirect: "if_required"`, so cards finish in
 * place and redirect-based methods come back to the success page).
 */
export function StripePayment({ publishableKey, amountMinor, currency, onCompleteChange, ref }: Props) {
  const t = useTranslations("payment.stripe");
  const locale = useLocale() as LocaleCode;
  const stripePromise = getStripe(publishableKey);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [appearance] = useState<Appearance>(() => ({
    theme: "stripe",
    variables: {
      colorPrimary: readToken("--color-brand-700", "#6d28d9"),
      colorDanger: readToken("--color-danger", "#dc2626"),
      colorText: readToken("--color-foreground", "#171717"),
      colorBackground: readToken("--color-surface", "#ffffff"),
      borderRadius: "8px",
      fontSizeBase: "15px",
    },
  }));

  const reportRef = useRef(onCompleteChange);
  useLayoutEffect(() => {
    reportRef.current = onCompleteChange;
  });
  useEffect(() => () => reportRef.current(false), []);

  useEffect(() => {
    let active = true;
    stripePromise.then((stripe) => {
      if (active && !stripe) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [stripePromise]);

  const options = useMemo<StripeElementsOptions>(
    () => ({ mode: "payment", amount: Math.max(1, Math.round(amountMinor)), currency: currency.toLowerCase(), appearance, locale: STRIPE_LOCALES[locale] }),
    [amountMinor, currency, appearance, locale],
  );

  if (failed) return <CheckoutNotice tone="danger" role="alert" title={t("unavailable")} />;

  return (
    <div className="min-w-0">
      {!ready && (
        <p className="mb-2 flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
          <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
          {t("loading")}
        </p>
      )}
      <Elements stripe={stripePromise} options={options}>
        <StripePaymentInner
          handleRef={ref}
          onComplete={(complete) => reportRef.current(complete)}
          onReady={() => setReady(true)}
          onLoadError={() => setFailed(true)}
        />
      </Elements>
      <p className="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock aria-hidden="true" className="mt-px size-3.5 shrink-0" />
        <span className="min-w-0 wrap-break-word">{t("secure")}</span>
      </p>
    </div>
  );
}

function StripePaymentInner({
  handleRef,
  onComplete,
  onReady,
  onLoadError,
}: {
  handleRef?: Ref<StripePaymentHandle>;
  onComplete: (complete: boolean) => void;
  onReady: () => void;
  onLoadError: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();

  useImperativeHandle(
    handleRef,
    () => ({
      async submit() {
        if (!stripe || !elements) return { ok: false, message: null, recheck: false };
        try {
          const { error } = await elements.submit();
          return error ? { ok: false, message: userMessage(error), recheck: false } : { ok: true };
        } catch {
          return { ok: false, message: null, recheck: false };
        }
      },
      async confirm(clientSecret, returnUrl) {
        if (!stripe || !elements) return { ok: false, message: null, recheck: false };
        try {
          const result = await stripe.confirmPayment({ elements, clientSecret, confirmParams: { return_url: returnUrl }, redirect: "if_required" });
          return result.error ? { ok: false, message: userMessage(result.error), recheck: needsRecheck(result.error) } : { ok: true };
        } catch {
          // Stripe.js itself failed mid-confirmation: the charge may or may not have happened.
          return { ok: false, message: null, recheck: true };
        }
      },
    }),
    [stripe, elements],
  );

  return (
    <PaymentElement
      options={{ layout: "tabs" }}
      onChange={(event) => onComplete(event.complete)}
      onReady={onReady}
      onLoadError={onLoadError}
    />
  );
}
