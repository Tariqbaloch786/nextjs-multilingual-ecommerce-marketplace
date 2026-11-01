"use client";

import { BadgeCheck, CircleAlert, LoaderCircle, ShieldAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { updateProfileAction } from "@/actions/account";
import { confirmContactChange, requestContactChange } from "@/actions/contact-change";
import { useRefreshSession, useSecondsLeft } from "@/components/account/hooks";
import { OTP_LENGTH, OtpCodeInput } from "@/components/auth/OtpCodeInput";
import type { ProfileDto } from "@/lib/account";
import { CONTACT_INPUT_MAX, keepsSignInIdentifier, normalizeContact, type ContactKind } from "@/lib/validation/profile";
import { useToastStore } from "@/stores/toast";

type Step =
  | { name: "view" }
  | { name: "edit" }
  | { name: "code"; target: string; masked: string; validMinutes: number; resendAt: number; devCode: string | null }
  | { name: "confirmRemove" };

/**
 * A problem shown under the new-value field, the code field or the row.
 * `message: null` + `retryAt` renders a live "try again in …" countdown;
 * `retryAt` also blocks sending until then.
 */
type Problem = { at: "input" | "code" | "row"; message: string | null; retryAt: number | null };

type Props = {
  kind: ContactKind;
  profile: ProfileDto;
  onProfileChange: (profile: ProfileDto) => void;
  /**
   * Whether phone codes reach their owner (server: phoneSignInAvailable()).
   * When false, phone numbers cannot be added, changed or verified, and the
   * email cannot be removed in favour of the phone number.
   */
  phoneSignIn: boolean;
};

const primaryButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-sm bg-brand-700 px-4 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 aria-disabled:cursor-not-allowed aria-disabled:opacity-60";
const secondaryButton =
  "inline-flex min-h-10 items-center justify-center rounded-sm border border-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 aria-disabled:cursor-not-allowed aria-disabled:opacity-60";
const linkButton =
  "inline-flex min-h-10 items-center rounded-sm px-1 text-sm font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-700 aria-disabled:cursor-not-allowed aria-disabled:opacity-60";

function ErrorText({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1 flex items-start gap-1 text-sm text-danger">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 wrap-break-word">{children}</span>
    </p>
  );
}

/**
 * Email or phone row of the profile with a verified change flow:
 * "Change" → new value → "Send code" (requestContactChange) → 6-digit code →
 * confirm (confirmContactChange). The value is saved only after the code sent
 * to it was confirmed. Also "Verify" for an unverified current value and
 * "Remove" while the account keeps another way to sign in
 * (keepsSignInIdentifier, the same rule updateProfileAction applies).
 * Focus moves into each step and back to the row's button; results are
 * announced through a polite live region and a toast.
 */
export function ContactRow({ kind, profile, onProfileChange, phoneSignIn }: Props) {
  const t = useTranslations("account.contact");
  const locale = useLocale();
  const refreshSession = useRefreshSession();
  const showToast = useToastStore((state) => state.show);
  const baseId = useId();
  const labelId = `${baseId}-label`;
  const inputId = `${baseId}-input`;
  const helpId = `${baseId}-help`;
  const inputErrorId = `${baseId}-input-error`;
  const sentId = `${baseId}-sent`;
  const codeId = `${baseId}-code`;
  const codeHelpId = `${baseId}-code-help`;
  const codeErrorId = `${baseId}-code-error`;
  const removeTextId = `${baseId}-remove`;
  const unavailableId = `${baseId}-unavailable`;

  const value = kind === "email" ? profile.email : profile.phone;
  const verified = kind === "email" ? profile.emailVerified : profile.phoneVerified;
  const canRemove = value !== null && keepsSignInIdentifier(profile, kind === "email" ? { email: true } : { phone: true }, phoneSignIn);
  // Codes for phone numbers would never arrive, so do not offer to send one.
  const canChange = kind === "email" || phoneSignIn;

  const [step, setStep] = useState<Step>({ name: "view" });
  const [draft, setDraft] = useState("");
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState<"send" | "confirm" | "remove" | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const rowRef = useRef<HTMLDivElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const removeYesRef = useRef<HTMLButtonElement>(null);
  const previousStep = useRef<Step["name"]>("view");
  // Synchronous guard: auto-submit, Enter and clicks can fire before React re-renders.
  const busyRef = useRef(false);
  const announceTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const before = previousStep.current;
    previousStep.current = step.name;
    if (step.name === before) return;
    if (step.name === "edit") inputRef.current?.focus();
    else if (step.name === "code") codeRef.current?.focus();
    else if (step.name === "confirmRemove") removeYesRef.current?.focus();
    // Without an add / change button (phone codes not delivered) fall back to "Remove", then to the row itself.
    else (actionRef.current ?? removeRef.current ?? rowRef.current)?.focus();
  }, [step.name]);

  useEffect(() => () => window.clearTimeout(announceTimer.current), []);

  const retryLeft = useSecondsLeft(problem?.retryAt ?? null);
  const resendLeft = useSecondsLeft(step.name === "code" ? step.resendAt : null);
  const blocked = retryLeft > 0;

  function waitText(seconds: number): string {
    return seconds > 90
      ? t("errors.rateLimitedMinutes", { minutes: Math.ceil(seconds / 60) })
      : t("errors.rateLimitedSeconds", { seconds });
  }

  const problemText = problem === null ? null : (problem.message ?? (retryLeft > 0 ? waitText(retryLeft) : null));
  const inputProblem = problem?.at === "input" ? problemText : null;
  const codeProblem = problem?.at === "code" ? problemText : null;
  const rowProblem = problem?.at === "row" ? problemText : null;

  /** Announces a message once (clearing first so a repeated message is read again). */
  function announce(message: string) {
    setAnnouncement("");
    window.clearTimeout(announceTimer.current);
    announceTimer.current = window.setTimeout(() => setAnnouncement(message), 60);
  }

  function report(next: Problem) {
    setProblem(next);
    const seconds = next.retryAt ? Math.max(1, Math.ceil((next.retryAt - Date.now()) / 1000)) : 0;
    announce(next.message ?? waitText(seconds));
  }

  function openEdit(prefill: string) {
    setDraft(prefill);
    setProblem(null);
    setStep({ name: "edit" });
  }

  function cancel() {
    if (busyRef.current) return;
    setProblem(null);
    setCode("");
    setDraft("");
    setStep({ name: "view" });
  }

  function handleEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  }

  async function sendCode(raw: string, from: "input" | "code") {
    if (busyRef.current || blocked) return;
    const target = normalizeContact(kind, raw);
    if (!target) {
      report({ at: "input", message: t(`${kind}.invalid`), retryAt: null });
      if (from === "code") setStep({ name: "edit" });
      else inputRef.current?.focus();
      return;
    }
    busyRef.current = true;
    setBusy("send");
    try {
      const result = await requestContactChange({ kind, value: raw, locale });
      if (result.ok) {
        setCode("");
        setProblem(null);
        setStep({
          name: "code",
          target,
          masked: result.maskedIdentifier,
          validMinutes: Math.max(1, Math.round(result.expiresInSec / 60)),
          resendAt: Date.now() + result.resendInSec * 1000,
          devCode: result.devCode ?? null,
        });
        // No live announcement: focus moves to the code field, whose description says where the code went.
        if (result.devCode) showToast(t("devCode", { code: result.devCode }));
        if (from === "code") codeRef.current?.focus();
        return;
      }
      const retryAt = result.retryAfterSec ? Date.now() + result.retryAfterSec * 1000 : null;
      switch (result.error) {
        case "invalid":
        case "unchanged":
        case "taken":
          report({ at: "input", message: t(`${kind}.${result.error}`), retryAt: null });
          if (from === "code") setStep({ name: "edit" });
          else inputRef.current?.focus();
          break;
        case "unavailable":
          // Only for phone numbers (no SMS in production); the page normally hides the button already.
          setStep({ name: "view" });
          report({ at: "row", message: t("phone.unavailable"), retryAt: null });
          break;
        case "rate_limited":
          report({ at: from, message: retryAt ? null : t("errors.generic"), retryAt });
          break;
        case "send_failed":
          report({ at: from, message: t("errors.sendFailed"), retryAt });
          break;
        case "auth_required":
          report({ at: from, message: t("errors.authRequired"), retryAt: null });
          break;
      }
    } catch (error) {
      console.error("[account] contact change request failed", error);
      report({ at: from, message: t("errors.generic"), retryAt: null });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function confirm(digits: string) {
    if (step.name !== "code" || busyRef.current) return;
    if (digits.length !== OTP_LENGTH) {
      report({ at: "code", message: t("errors.codeIncomplete"), retryAt: null });
      codeRef.current?.focus();
      return;
    }
    busyRef.current = true;
    setBusy("confirm");
    setProblem(null);
    try {
      const result = await confirmContactChange({ kind, value: step.target, code: digits });
      if (result.ok) {
        onProfileChange(result.profile);
        setCode("");
        setDraft("");
        setStep({ name: "view" });
        const message = t(`${kind}.updated`);
        announce(message);
        showToast(message);
        await refreshSession();
        return;
      }
      switch (result.error) {
        case "invalid_code":
          // Start over with empty boxes (the code input keeps its caret at the end).
          setCode("");
          report({ at: "code", message: t("errors.invalidCode"), retryAt: null });
          codeRef.current?.focus();
          break;
        case "expired":
          setCode("");
          report({ at: "code", message: t("errors.expired"), retryAt: null });
          break;
        case "too_many_attempts":
          setCode("");
          report({ at: "code", message: t("errors.tooManyAttempts"), retryAt: null });
          break;
        case "invalid":
        case "unchanged":
        case "taken":
          setStep({ name: "edit" });
          report({ at: "input", message: t(`${kind}.${result.error}`), retryAt: null });
          break;
        case "unavailable":
          setCode("");
          setStep({ name: "view" });
          report({ at: "row", message: t("phone.unavailable"), retryAt: null });
          break;
        case "auth_required":
          report({ at: "code", message: t("errors.authRequired"), retryAt: null });
          break;
      }
    } catch (error) {
      console.error("[account] contact change confirmation failed", error);
      report({ at: "code", message: t("errors.generic"), retryAt: null });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function remove() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy("remove");
    try {
      const result = await updateProfileAction(kind === "email" ? { email: null } : { phone: null });
      if (result.ok) {
        onProfileChange(result.profile);
        setProblem(null);
        setStep({ name: "view" });
        const message = t(`${kind}.removed`);
        announce(message);
        showToast(message);
        await refreshSession();
        return;
      }
      let message = t("errors.generic");
      if (result.error === "identifier_required") message = t("errors.identifierRequired");
      else if (result.error === "auth_required" || result.error === "not_found") message = t("errors.authRequired");
      setStep({ name: "view" });
      report({ at: "row", message, retryAt: null });
    } catch (error) {
      console.error("[account] contact removal failed", error);
      setStep({ name: "view" });
      report({ at: "row", message: t("errors.generic"), retryAt: null });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  let primaryLabel = t(`${kind}.add`);
  if (value !== null) primaryLabel = verified ? t(`${kind}.change`) : t(`${kind}.verify`);

  return (
    <div
      ref={rowRef}
      role="group"
      aria-labelledby={labelId}
      aria-describedby={canChange ? undefined : unavailableId}
      // Focus target when the remove step closes and the row has no button left (no add / change offered).
      tabIndex={canChange ? undefined : -1}
      className="border-t border-border px-4 py-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 md:px-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-48">
          <p id={labelId} className="text-sm text-muted-foreground">
            {t(`${kind}.label`)}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            {value !== null ? (
              <span dir={kind === "phone" ? "ltr" : undefined} className="min-w-0 text-base font-medium break-all">
                {value}
              </span>
            ) : (
              <span className="text-base text-muted-foreground">{t("notAdded")}</span>
            )}
            {value !== null &&
              (verified ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-800">
                  <BadgeCheck aria-hidden="true" className="size-3.5" />
                  {t("verified")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900">
                  <ShieldAlert aria-hidden="true" className="size-3.5" />
                  {t("notVerified")}
                </span>
              ))}
          </div>
        </div>
        {step.name === "view" && (canChange || canRemove) && (
          <div className="flex flex-wrap gap-2">
            {canChange && (
              <button ref={actionRef} type="button" onClick={() => openEdit(value !== null && !verified ? value : "")} className={secondaryButton}>
                {primaryLabel}
              </button>
            )}
            {canChange && value !== null && !verified && (
              <button type="button" onClick={() => openEdit("")} className={secondaryButton}>
                {t(`${kind}.change`)}
              </button>
            )}
            {canRemove && (
              <button
                ref={removeRef}
                type="button"
                onClick={() => {
                  setProblem(null);
                  setStep({ name: "confirmRemove" });
                }}
                className={`${secondaryButton} hover:text-danger`}
              >
                {t(`${kind}.remove`)}
              </button>
            )}
          </div>
        )}
      </div>

      {!canChange && (
        <p id={unavailableId} className="mt-2 max-w-prose text-xs text-muted-foreground wrap-break-word">
          {t("phone.unavailable")}
        </p>
      )}

      {step.name === "view" && rowProblem && <ErrorText id={`${baseId}-row-error`}>{rowProblem}</ErrorText>}

      {step.name === "confirmRemove" && (
        <div onKeyDown={handleEscape} className="mt-3 rounded-sm border border-red-200 bg-red-50 p-3 sm:p-4">
          <p id={removeTextId} className="text-sm text-foreground wrap-break-word">
            {t(`${kind}.removeConfirm`)}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              ref={removeYesRef}
              type="button"
              onClick={remove}
              aria-disabled={busy !== null || undefined}
              aria-describedby={removeTextId}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-sm bg-danger px-4 text-sm font-semibold text-danger-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 aria-disabled:opacity-60"
            >
              {busy === "remove" && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
              {busy === "remove" ? t("removing") : t("removeConfirmYes")}
            </button>
            <button type="button" onClick={cancel} aria-disabled={busy !== null || undefined} className={secondaryButton}>
              {t("cancel")}
            </button>
          </div>
        </div>
      )}

      {step.name === "edit" && (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void sendCode(draft, "input");
          }}
          onKeyDown={handleEscape}
          aria-busy={busy === "send" || undefined}
          className="mt-3 rounded-sm bg-surface-muted p-3 sm:p-4"
        >
          <label htmlFor={inputId} className="mb-1 block text-sm font-medium text-foreground">
            {t(`${kind}.newLabel`)}
          </label>
          <input
            ref={inputRef}
            id={inputId}
            name={kind}
            type={kind === "email" ? "email" : "tel"}
            inputMode={kind === "email" ? "email" : "tel"}
            autoComplete={kind === "email" ? "email" : "tel"}
            // Phone numbers read left to right in every locale.
            dir={kind === "phone" ? "ltr" : undefined}
            autoCapitalize="off"
            spellCheck={false}
            maxLength={CONTACT_INPUT_MAX}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              if (problem?.at === "input" && problem.message !== null) setProblem(null);
            }}
            readOnly={busy === "send"}
            placeholder={t(`${kind}.placeholder`)}
            aria-invalid={inputProblem ? true : undefined}
            aria-describedby={[kind === "phone" ? helpId : null, inputProblem ? inputErrorId : null].filter(Boolean).join(" ") || undefined}
            className={`block h-11 w-full min-w-0 rounded-sm border bg-surface px-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-brand-700 sm:max-w-md sm:text-sm ${
              inputProblem ? "border-danger" : "border-border hover:border-brand-300"
            }`}
          />
          {kind === "phone" && (
            <p id={helpId} className="mt-1 text-xs text-muted-foreground">
              {t("phone.help")}
            </p>
          )}
          {inputProblem && <ErrorText id={inputErrorId}>{inputProblem}</ErrorText>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="submit" aria-disabled={busy !== null || blocked || undefined} className={primaryButton}>
              {busy === "send" && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
              {busy === "send" ? t("sending") : t("sendCode")}
            </button>
            <button type="button" onClick={cancel} aria-disabled={busy !== null || undefined} className={secondaryButton}>
              {t("cancel")}
            </button>
          </div>
        </form>
      )}

      {step.name === "code" && (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void confirm(code);
          }}
          onKeyDown={handleEscape}
          aria-busy={busy !== null || undefined}
          className="mt-3 rounded-sm bg-surface-muted p-3 sm:p-4"
        >
          <p id={sentId} className="text-sm text-foreground wrap-break-word">
            {t("codeSent", { target: step.masked })}
          </p>
          <button
            type="button"
            onClick={() => {
              if (!busyRef.current) openEdit(draft);
            }}
            aria-disabled={busy !== null || undefined}
            className={linkButton}
          >
            {t(`${kind}.useDifferent`)}
          </button>
          <label htmlFor={codeId} className="mt-2 mb-1 block text-sm font-medium text-foreground">
            {t("codeLabel")}
          </label>
          {/* Stays enabled while checking (busyRef guards), so focus is never lost. */}
          <OtpCodeInput
            ref={codeRef}
            id={codeId}
            value={code}
            onChange={(digits) => {
              setCode(digits);
              if (problem?.at === "code" && problem.message !== null && digits.length > 0) setProblem(null);
            }}
            onComplete={(digits) => void confirm(digits)}
            invalid={Boolean(codeProblem)}
            describedBy={[sentId, codeHelpId, codeProblem ? codeErrorId : null].filter(Boolean).join(" ")}
          />
          <p id={codeHelpId} className="mt-1 text-xs text-muted-foreground">
            {t("codeHelp", { minutes: step.validMinutes })}
          </p>
          {step.devCode && (
            <p className="mt-1 text-xs font-medium text-amber-900" data-testid="dev-otp-code">
              {t("devCode", { code: step.devCode })}
            </p>
          )}
          {codeProblem && <ErrorText id={codeErrorId}>{codeProblem}</ErrorText>}
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <button type="submit" aria-disabled={busy !== null || undefined} className={primaryButton}>
              {busy === "confirm" && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
              {busy === "confirm" ? t("confirming") : t("confirm")}
            </button>
            {resendLeft > 0 ? (
              <span className="text-sm text-muted-foreground">{t("resendIn", { seconds: resendLeft })}</span>
            ) : (
              <button
                type="button"
                onClick={() => void sendCode(step.target, "code")}
                aria-disabled={busy !== null || blocked || undefined}
                className={linkButton}
              >
                {busy === "send" ? t("sending") : t("resend")}
              </button>
            )}
            <button type="button" onClick={cancel} aria-disabled={busy !== null || undefined} className={secondaryButton}>
              {t("cancel")}
            </button>
          </div>
        </form>
      )}

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
