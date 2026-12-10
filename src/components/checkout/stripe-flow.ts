/**
 * Decision logic for paying a placed Stripe order (pure: the server actions
 * and the Payment Element are injected, so it can be unit-tested). The
 * checkout maps each outcome to UI.
 *
 * Rules:
 * - A retry never reuses a stored clientSecret: resumeStripePayment returns
 *   the order's current state and, while it can still be paid, a fresh
 *   secret (which also restarts the abandonment clock on the server).
 * - Once the browser has confirmed the card, the shopper is never asked to
 *   pay again: if the server cannot record it, the success page does
 *   (`success` with `confirm: true`).
 * - When the browser could not tell whether the payment went through
 *   (`recheck`), the server decides before a decline is shown.
 */
import type { ConfirmOrderPaymentResult, ResumeOrderPaymentResult } from "@/lib/orders";
import type { StripeStepResult } from "./StripePayment";

type ActionError = { ok: false; error: "auth_required" | "invalid_input" } | { ok: false; error: "rate_limited"; retryAfterSec: number };
export type ResumeResult = ResumeOrderPaymentResult | ActionError;
export type RecordResult = ConfirmOrderPaymentResult | ActionError;

export type StripeFlowOutcome =
  /** Open the success page; `confirm`: let it record (and poll) a payment the server has not seen as paid yet. */
  | { kind: "success"; confirm: boolean }
  /** This attempt failed and the order can still be paid: show `message` (null → the generic decline text). */
  | { kind: "declined"; message: string | null }
  /** The order can no longer be paid (cancelled, expired or gone): unlock the checkout. */
  | { kind: "closed" }
  /** Our server or the payment provider could not be reached; nothing changed, try again. */
  | { kind: "checkFailed" }
  /** The session ended: sign in again, then continue on the order page or on the success page (which records the payment). */
  | { kind: "sessionExpired"; continueAt: "order" | "success" };

export interface StripeFlowDeps {
  /** resumeStripePayment({ number }). */
  resume(number: string): Promise<ResumeResult>;
  /** Payment Element confirm with this secret (submit() has already run). */
  confirmInBrowser(clientSecret: string): Promise<StripeStepResult>;
  /** confirmStripePayment({ number }). */
  record(number: string): Promise<RecordResult>;
  wait(ms: number): Promise<void>;
}

/** Server checks after the browser confirmed the card, before leaving it to the success page. */
export const RECORD_ATTEMPTS = 2;
export const RECORD_RETRY_MS = 1000;

type ResumeStep = { kind: "confirm"; clientSecret: string } | StripeFlowOutcome;

/** Where the order stands: a fresh secret to confirm, or a final outcome. */
async function resumeStep(deps: StripeFlowDeps, number: string): Promise<ResumeStep> {
  let result: ResumeResult;
  try {
    result = await deps.resume(number);
  } catch {
    return { kind: "checkFailed" };
  }
  if (result.ok) {
    // Already paid, or processing at the bank: never ask for the card again.
    return result.status === "requires_action" ? { kind: "confirm", clientSecret: result.clientSecret } : { kind: "success", confirm: result.status === "processing" };
  }
  if (result.error === "auth_required") return { kind: "sessionExpired", continueAt: "order" };
  if (result.error === "not_found" || result.error === "not_payable") return { kind: "closed" };
  return { kind: "checkFailed" };
}

/** The browser confirmed the card: record it on the server (retried once), else let the success page do it. */
export async function recordPayment(deps: StripeFlowDeps, number: string): Promise<StripeFlowOutcome> {
  for (let attempt = 0; attempt < RECORD_ATTEMPTS; attempt++) {
    if (attempt > 0) await deps.wait(RECORD_RETRY_MS);
    let check: RecordResult;
    try {
      check = await deps.record(number);
    } catch {
      continue; // the connection dropped
    }
    if (check.ok) return { kind: "success", confirm: check.status === "processing" };
    if (check.error === "auth_required") return { kind: "sessionExpired", continueAt: "success" };
    if (check.error === "payment_failed") return { kind: "declined", message: null };
    // Not reachable or throttled: ask again, else leave it to the success page (which polls).
    if (check.error === "provider_unavailable" || check.error === "rate_limited") continue;
    // not_found / not_payable / invalid_input: the success page shows the order's real state.
    return { kind: "success", confirm: false };
  }
  return { kind: "success", confirm: true };
}

/** Confirms `clientSecret` in the browser, then records the payment on the server. */
export async function confirmAndRecord(deps: StripeFlowDeps, number: string, clientSecret: string): Promise<StripeFlowOutcome> {
  let confirmed: StripeStepResult;
  try {
    confirmed = await deps.confirmInBrowser(clientSecret);
  } catch {
    confirmed = { ok: false, message: null, recheck: true };
  }
  if (confirmed.ok) return recordPayment(deps, number);
  if (confirmed.recheck) {
    // The intent may have succeeded or been cancelled although this call failed: the server decides.
    const step = await resumeStep(deps, number);
    if (step.kind !== "confirm") return step;
    // Still payable, so this attempt really failed; the next "Pay" fetches a fresh secret again.
  }
  return { kind: "declined", message: confirmed.message };
}

/** Pays an order that is already placed (retry after a decline): current state and a fresh secret first. */
export async function payPlacedOrder(deps: StripeFlowDeps, number: string): Promise<StripeFlowOutcome> {
  const step = await resumeStep(deps, number);
  if (step.kind !== "confirm") return step;
  return confirmAndRecord(deps, number, step.clientSecret);
}
