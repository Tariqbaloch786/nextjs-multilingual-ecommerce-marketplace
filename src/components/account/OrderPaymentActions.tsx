"use client";

import { CircleAlert, CircleX, CreditCard, LoaderCircle, Lock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { confirmStripePayment, resumeStripePayment } from "@/actions/checkout";
import { cancelPendingOrder } from "@/actions/orders";
import { StripePayment, type StripePaymentHandle } from "@/components/checkout/StripePayment";
import type { LocaleCode } from "@/config/site";
import { getPathname, useRouter } from "@/i18n/navigation";
import { formatMoney, type DisplayCurrency } from "@/lib/money";
import { useToastStore } from "@/stores/toast";

/** What the page passes when the order can be paid now (an unpaid Stripe card order while Stripe is configured). */
export interface ResumePaymentConfig {
  publishableKey: string;
  /** Order total in Stripe's minor units; it equals the PaymentIntent amount. */
  amountMinor: number;
  /** Order total and its snapshot currency (the currency it was placed and charged in) for the "Pay {amount}" label. */
  total: number;
  currency: DisplayCurrency;
}

type Props = {
  number: string;
  /** orderPaymentActions(...).canCancel */
  canCancel: boolean;
  /** Null hides "Complete payment" (not a Stripe order, already paid, or Stripe is not configured). */
  resume: ResumePaymentConfig | null;
  /** Id of a focusable element outside this component (the Payment heading) that takes focus when the buttons go away. */
  focusAfterId: string;
};

type Mode = "idle" | "confirmCancel" | "pay";
type Outcome = "cancelled" | "notCancellable" | "paid" | "processing" | "notPayable";

const primaryButton =
  "inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-sm bg-brand-700 px-4 py-2 text-center text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 aria-disabled:cursor-wait aria-disabled:opacity-70";
const secondaryButton =
  "inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-sm border border-border bg-surface px-4 py-2 text-center text-sm font-medium text-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 aria-disabled:cursor-not-allowed aria-disabled:opacity-60";

// StripePayment reports completeness; "Pay" lets elements.submit() show the field errors instead.
const ignoreComplete = () => undefined;

function ErrorText({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="mt-2 flex items-start gap-1 text-sm text-danger">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 wrap-break-word">{children}</span>
    </p>
  );
}

/**
 * Actions for an order that is not paid yet, on the account order page:
 *  - "Cancel order" (inline confirmation) → cancelPendingOrder; stock and the
 *    promo use are released, the cart is not touched;
 *  - "Complete payment" for an unpaid Stripe card order → Stripe Payment
 *    Element (B2's StripePayment), then elements.submit() →
 *    resumeStripePayment (fresh clientSecret) → stripe.confirmPayment
 *    (3-D Secure in place; redirect-based methods come back to this page,
 *    where PaymentReturnHandler confirms them) → confirmStripePayment.
 * Every final outcome refreshes the server-rendered page (status, timeline,
 * badge) and moves focus to `focusAfterId`, because these buttons disappear.
 */
export function OrderPaymentActions({ number, canCancel, resume, focusAfterId }: Props) {
  const t = useTranslations("orders.actions");
  const tStripe = useTranslations("payment.stripe");
  const tSummary = useTranslations("checkout.summary");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const tData = useTranslations("accountData.errors");
  const locale = useLocale() as LocaleCode;
  const router = useRouter();
  const showToast = useToastStore((state) => state.show);
  const baseId = useId();
  const payTitleId = `${baseId}-pay-title`;
  const cancelTextId = `${baseId}-cancel-text`;
  const errorId = `${baseId}-error`;

  const [mode, setMode] = useState<Mode>("idle");
  const [busy, setBusy] = useState<"cancel" | "pay" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState<{ message: string; live: boolean } | null>(null);

  // Synchronous guard: a double click fires before React re-renders.
  const busyRef = useRef(false);
  const stripeRef = useRef<StripePaymentHandle>(null);
  const payOpenRef = useRef<HTMLButtonElement>(null);
  const cancelOpenRef = useRef<HTMLButtonElement>(null);
  const cancelYesRef = useRef<HTMLButtonElement>(null);
  const payTitleRef = useRef<HTMLHeadingElement>(null);
  const previousMode = useRef<Mode>("idle");

  // Focus moves into a step when it opens and back to the button that opened it when it closes.
  useEffect(() => {
    const before = previousMode.current;
    previousMode.current = mode;
    if (before === mode) return;
    if (mode === "pay") payTitleRef.current?.focus();
    else if (mode === "confirmCancel") cancelYesRef.current?.focus();
    else if (before === "pay") payOpenRef.current?.focus();
    else cancelOpenRef.current?.focus();
  }, [mode]);

  function open(next: Mode) {
    if (busyRef.current) return;
    setError(null);
    setMode(next);
  }

  function handleEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape" && !busyRef.current) {
      event.preventDefault();
      open("idle");
    }
  }

  /** A final answer: the order changed (or cannot change), so show the result and reload the page data. */
  function finish(outcome: Outcome) {
    const messages: Record<Outcome, string> = {
      cancelled: t("cancelled"),
      notCancellable: t("notCancellable"),
      paid: t("paid"),
      processing: tStripe("processing"),
      notPayable: t("notPayable"),
    };
    const message = messages[outcome];
    // "Processing" stays on the page (the order is still unpaid); the others are also toasted.
    const live = outcome === "processing";
    setFinished({ message, live });
    if (!live) showToast(message);
    document.getElementById(focusAfterId)?.focus();
    router.refresh();
  }

  async function cancelOrder() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy("cancel");
    setError(null);
    try {
      const result = await cancelPendingOrder({ number });
      if (result.ok) {
        finish("cancelled");
        return;
      }
      if (result.error === "not_cancellable") finish("notCancellable");
      else if (result.error === "auth_required") setError(tData("authRequired"));
      // not_found, invalid_input, provider_unavailable (Stripe could not be reached): try again.
      else setError(tErrors("generic"));
    } catch (requestError) {
      console.error("[account] cancelling the order failed", requestError);
      setError(tErrors("generic"));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function pay() {
    if (busyRef.current || !resume) return;
    const handle = stripeRef.current;
    if (!handle) {
      setError(tStripe("unavailable"));
      return;
    }
    busyRef.current = true;
    setBusy("pay");
    setError(null);
    try {
      // Validate the Payment Element first (deferred intent), then get the order's PaymentIntent.
      const submitted = await handle.submit();
      if (!submitted.ok) {
        setError(submitted.message ?? tStripe("failed"));
        return;
      }
      const resumed = await resumeStripePayment({ number });
      if (!resumed.ok) {
        if (resumed.error === "not_payable") finish("notPayable");
        else if (resumed.error === "auth_required") setError(tData("authRequired"));
        else if (resumed.error === "rate_limited") setError(tErrors("rateLimited"));
        else setError(tErrors("generic"));
        return;
      }
      if (resumed.status !== "requires_action") {
        finish(resumed.status === "paid" ? "paid" : "processing");
        return;
      }
      const returnUrl = new URL(getPathname({ href: `/account/orders/${number}`, locale }), window.location.origin).toString();
      const confirmed = await handle.confirm(resumed.clientSecret, returnUrl);
      if (!confirmed.ok) {
        setError(confirmed.message ?? tStripe("failed"));
        return;
      }
      const check = await confirmStripePayment({ number });
      if (check.ok) {
        finish(check.status);
        return;
      }
      switch (check.error) {
        case "payment_failed":
          setError(tStripe("failed"));
          // The order now reads "Payment failed"; it can still be paid with another card.
          router.refresh();
          break;
        case "auth_required":
          setError(tData("authRequired"));
          break;
        case "not_payable":
          finish("notPayable");
          break;
        case "provider_unavailable":
          // Stripe accepted the payment but could not be asked about it: "Complete payment" again
          // (or the abandoned-order sweep) records it once Stripe answers.
          finish("processing");
          break;
        case "rate_limited":
          setError(tErrors("rateLimited"));
          break;
        default:
          setError(tErrors("generic"));
      }
    } catch (requestError) {
      console.error("[account] completing the payment failed", requestError);
      setError(tErrors("generic"));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  if (finished) {
    return (
      <p role={finished.live ? "status" : undefined} className="mt-4 rounded-sm bg-surface-muted p-3 text-sm text-foreground wrap-break-word">
        {finished.message}
      </p>
    );
  }

  const amount = resume ? formatMoney(resume.total, resume.currency, locale) : "";

  return (
    <div className="mt-4 border-t border-border pt-4">
      {mode === "pay" && resume ? (
        <div role="group" aria-labelledby={payTitleId} aria-busy={busy === "pay" || undefined} onKeyDown={handleEscape}>
          <h3
            id={payTitleId}
            ref={payTitleRef}
            tabIndex={-1}
            className="mb-3 rounded-xs text-sm font-semibold wrap-break-word focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t("pay")}
          </h3>
          <StripePayment
            ref={stripeRef}
            publishableKey={resume.publishableKey}
            amountMinor={resume.amountMinor}
            currency={resume.currency.code}
            onCompleteChange={ignoreComplete}
          />
          {error && <ErrorText id={errorId}>{error}</ErrorText>}
          <div className="mt-3 grid gap-2">
            <button
              type="button"
              onClick={() => void pay()}
              // aria-disabled (not disabled) keeps focus on the button while the payment runs.
              aria-disabled={busy !== null || undefined}
              aria-describedby={error ? errorId : undefined}
              className={primaryButton}
            >
              {busy === "pay" ? (
                <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin" />
              ) : (
                <Lock aria-hidden="true" className="size-4 shrink-0" />
              )}
              <span className="min-w-0 wrap-break-word">{busy === "pay" ? tSummary("paying") : tSummary("pay", { amount })}</span>
            </button>
            <button type="button" onClick={() => open("idle")} aria-disabled={busy !== null || undefined} className={secondaryButton}>
              {tCommon("close")}
            </button>
          </div>
        </div>
      ) : mode === "confirmCancel" ? (
        <div
          role="group"
          aria-labelledby={cancelTextId}
          aria-busy={busy === "cancel" || undefined}
          onKeyDown={handleEscape}
          className="rounded-sm border border-red-200 bg-red-50 p-3"
        >
          <p id={cancelTextId} className="text-sm font-medium text-foreground wrap-break-word">
            {t("cancelConfirm")}
          </p>
          <div className="mt-3 grid gap-2">
            <button
              ref={cancelYesRef}
              type="button"
              onClick={() => void cancelOrder()}
              aria-disabled={busy !== null || undefined}
              aria-describedby={error ? `${cancelTextId} ${errorId}` : cancelTextId}
              className="inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-sm bg-danger px-4 py-2 text-center text-sm font-semibold text-danger-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 aria-disabled:cursor-wait aria-disabled:opacity-70"
            >
              {busy === "cancel" && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin" />}
              <span className="min-w-0 wrap-break-word">{busy === "cancel" ? t("cancelling") : t("cancelYes")}</span>
            </button>
            <button type="button" onClick={() => open("idle")} aria-disabled={busy !== null || undefined} className={secondaryButton}>
              {tCommon("no")}
            </button>
          </div>
          {error && <ErrorText id={errorId}>{error}</ErrorText>}
        </div>
      ) : (
        <div className="grid gap-2">
          {resume && (
            <button ref={payOpenRef} type="button" onClick={() => open("pay")} className={primaryButton}>
              <CreditCard aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 wrap-break-word">{t("pay")}</span>
            </button>
          )}
          {canCancel && (
            <button ref={cancelOpenRef} type="button" onClick={() => open("confirmCancel")} className={`${secondaryButton} hover:text-danger`}>
              <CircleX aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 wrap-break-word">{t("cancel")}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
