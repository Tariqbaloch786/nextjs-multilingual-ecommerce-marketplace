"use client";

import { LoaderCircle } from "lucide-react";
import { getSession, signIn as startProviderSignIn, useSession } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { getAuthProviders, requestOtp, signInWithOtp, type RequestOtpResult, type SignInWithOtpResult } from "@/actions/auth";
import { sessionUserId, syncAccountData } from "@/components/auth/account-sync";
import { OTP_LENGTH, OtpCodeInput } from "@/components/auth/OtpCodeInput";
import { safeNextPath, splitLocalePrefix } from "@/components/auth/safe-next";
import { useRouter } from "@/i18n/navigation";
import { parseIdentifier } from "@/lib/identifier";
import { useToastStore } from "@/stores/toast";

/** Keys under `auth.errors` that can be shown without extra values. */
export type LoginErrorKey =
  | "invalidCode"
  | "expired"
  | "tooManyAttempts"
  | "unknown"
  | "accessDenied"
  | "accountNotLinked"
  | "configuration"
  | "blocked";

type FormError =
  | { kind: "message"; key: LoginErrorKey }
  | { kind: "network" }
  | { kind: "rateLimited" | "sendFailed"; until: number };

interface Challenge {
  /** Exactly what the user typed (the server normalises it again on verify). */
  identifier: string;
  channel: "email" | "phone";
  masked: string;
  ttlSec: number;
  expiresAt: number;
  resendAt: number;
  devCode: string | null;
}

type Busy = "sending" | "verifying" | "finishing" | "redirecting" | null;

type Props = {
  /** Where to continue after signing in (validated with safeNextPath; locale prefix optional). */
  next?: string | null;
  /** Known on the login page (server); the dialog leaves it undefined and asks the server once. */
  googleEnabled?: boolean;
  /** Error to show first, e.g. from an Auth.js `?error=` redirect. */
  initialError?: LoginErrorKey | null;
  autoFocus?: boolean;
  /**
   * Dialog mode: called once the account's cart and favorites are loaded; the
   * caller closes and navigates. Without it (login page) the form navigates
   * to `next` (or home) itself.
   */
  onSignedIn?: () => void;
  /** True from code verification until the sign-in is finished (the dialog must not close meanwhile). */
  onBusyChange?: (busy: boolean) => void;
};

/** Unicode isolate so an email / phone keeps its order inside any sentence direction. */
const isolate = (value: string) => `⁨${value}⁩`;

let providersRequest: Promise<{ google: boolean }> | null = null;
/** One providers lookup per page load (the dialog can open many times). */
function loadProviders(): Promise<{ google: boolean }> {
  providersRequest ??= getAuthProviders().catch(() => {
    providersRequest = null;
    return { google: false };
  });
  return providersRequest;
}

/**
 * Passwordless login: phone or email → one-time code → signed in. Used by the
 * login dialog and the /login page. After `signInWithOtp` succeeds it
 * refreshes the client session, waits for the guest cart / favorites merge
 * (account-sync.ts) and only then continues, so pages such as /checkout see
 * the merged cart.
 */
export function LoginForm({ next = null, googleEnabled, initialError = null, autoFocus = false, onSignedIn, onBusyChange }: Props) {
  const t = useTranslations("auth");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const router = useRouter();
  const { update } = useSession();
  const showToast = useToastStore((state) => state.show);

  const [step, setStep] = useState<"identifier" | "code">("identifier");
  const [identifier, setIdentifier] = useState("");
  const [identifierInvalid, setIdentifierInvalid] = useState(false);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState("");
  /** The current code can no longer be used (expired / too many attempts): only "send a new code" helps. */
  const [codeLocked, setCodeLocked] = useState(false);
  const [error, setError] = useState<FormError | null>(initialError ? { kind: "message", key: initialError } : null);
  const [busy, setBusy] = useState<Busy>(null);
  const [google, setGoogle] = useState(googleEnabled ?? false);
  const [now, setNow] = useState(() => Date.now());

  const identifierRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef<Busy>(null);
  const focusTarget = useRef<"identifier" | "code" | null>(autoFocus ? "identifier" : null);
  const baseId = useId();
  const ids = {
    identifier: `${baseId}-identifier`,
    identifierHint: `${baseId}-identifier-hint`,
    identifierError: `${baseId}-identifier-error`,
    code: `${baseId}-code`,
    codeHint: `${baseId}-code-hint`,
    formError: `${baseId}-error`,
  };

  const setBusyState = (value: Busy) => {
    busyRef.current = value;
    setBusy(value);
  };

  useEffect(() => {
    if (googleEnabled !== undefined) return;
    let active = true;
    void loadProviders().then((providers) => active && setGoogle(providers.google));
    return () => {
      active = false;
    };
  }, [googleEnabled]);

  // Move focus after step changes (and on mount when autoFocus is set).
  useEffect(() => {
    const target = focusTarget.current;
    if (!target) return;
    focusTarget.current = null;
    (target === "code" ? codeRef : identifierRef).current?.focus();
  });

  // One clock for every countdown (resend, expiry, rate limit); it stops when nothing is pending.
  const deadlines = [challenge?.resendAt, challenge?.expiresAt, error && "until" in error ? error.until : undefined];
  const ticking = deadlines.some((deadline) => deadline !== undefined && deadline > now);
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  const secondsUntil = (deadline: number | undefined) => (deadline === undefined ? 0 : Math.max(0, Math.ceil((deadline - now) / 1000)));
  const resendSeconds = secondsUntil(challenge?.resendAt);
  const codeExpired = challenge !== null && now >= challenge.expiresAt;
  const waitSeconds = error && "until" in error ? secondsUntil(error.until) : 0;
  const blockedByLimit = error?.kind === "rateLimited" && waitSeconds > 0;

  function errorText(value: FormError | null): string | null {
    if (!value) return null;
    switch (value.kind) {
      case "message":
        return t(`errors.${value.key}`);
      case "network":
        return tErrors("network");
      case "sendFailed":
        return waitSeconds > 0 ? t("errors.sendFailed", { seconds: waitSeconds }) : null;
      case "rateLimited":
        if (waitSeconds <= 0) return null;
        return waitSeconds >= 120
          ? t("errors.rateLimitedMinutes", { minutes: Math.ceil(waitSeconds / 60) })
          : t("errors.rateLimitedSeconds", { seconds: waitSeconds });
    }
  }

  async function sendCode(value: string): Promise<void> {
    setBusyState("sending");
    setError(null);
    let result: RequestOtpResult;
    try {
      result = await requestOtp({ identifier: value, locale });
    } catch {
      setBusyState(null);
      setError({ kind: "network" });
      return;
    }
    setBusyState(null);
    const at = Date.now();
    setNow(at);
    if (!result.ok) {
      if (result.error === "invalid_identifier") {
        setStep("identifier");
        setIdentifierInvalid(true);
        focusTarget.current = "identifier";
        return;
      }
      const until = at + (result.retryAfterSec ?? 60) * 1000;
      setError({ kind: result.error === "rate_limited" ? "rateLimited" : "sendFailed", until });
      // On the code step the resend link waits for the same delay.
      setChallenge((current) => (current ? { ...current, resendAt: Math.max(current.resendAt, until) } : current));
      return;
    }
    setChallenge({
      identifier: value,
      channel: result.channel,
      masked: result.maskedIdentifier,
      ttlSec: result.expiresInSec,
      expiresAt: at + result.expiresInSec * 1000,
      resendAt: at + result.resendInSec * 1000,
      devCode: result.devCode ?? null,
    });
    setCode("");
    setCodeLocked(false);
    setStep("code");
    focusTarget.current = "code";
    if (result.devCode) showToast(t("login.devCode", { code: result.devCode }));
  }

  function handleIdentifierSubmit(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current || blockedByLimit) return;
    const value = identifier.trim();
    if (!parseIdentifier(value)) {
      setIdentifierInvalid(true);
      identifierRef.current?.focus();
      return;
    }
    void sendCode(value);
  }

  function handleResend() {
    if (busyRef.current || !challenge || resendSeconds > 0) return;
    void sendCode(challenge.identifier);
  }

  function backToIdentifier() {
    if (busyRef.current) return;
    setStep("identifier");
    setCode("");
    setError(null);
    focusTarget.current = "identifier";
  }

  /** Session → merged account data → continue. Never throws. */
  async function finishSignIn(): Promise<void> {
    setBusyState("finishing");
    let session = await update().catch(() => null);
    // update() is a no-op while the provider is still loading its first session; ask directly then.
    if (sessionUserId(session?.user?.id) === null) session = await getSession().catch(() => null);
    const userId = sessionUserId(session?.user?.id);
    // Failures are reported by <AuthSync /> (same shared promise); continue either way.
    if (userId !== null) await syncAccountData(userId);
    const name = session?.user?.name?.trim();
    showToast(name ? t("login.welcomeNamed", { name }) : t("login.welcome"));
    if (onSignedIn) {
      onSignedIn();
      return;
    }
    const target = splitLocalePrefix(safeNextPath(next) ?? "/");
    router.replace(target.path, { locale: target.locale ?? locale });
  }

  async function verify(value: string): Promise<void> {
    if (busyRef.current || !challenge || codeLocked || value.length !== OTP_LENGTH) return;
    if (Date.now() >= challenge.expiresAt) {
      setNow(Date.now());
      setError({ kind: "message", key: "expired" });
      setCodeLocked(true);
      return;
    }
    setBusyState("verifying");
    setError(null);
    onBusyChange?.(true);
    let result: SignInWithOtpResult;
    try {
      result = await signInWithOtp({ identifier: challenge.identifier, code: value, locale });
    } catch {
      setBusyState(null);
      onBusyChange?.(false);
      setError({ kind: "network" });
      return;
    }
    if (result.ok) {
      await finishSignIn();
      return;
    }
    setBusyState(null);
    onBusyChange?.(false);
    switch (result.error) {
      case "invalid_code":
        setError({ kind: "message", key: "invalidCode" });
        setCode("");
        focusTarget.current = "code";
        break;
      case "expired":
        setError({ kind: "message", key: "expired" });
        setCodeLocked(true);
        break;
      case "too_many_attempts":
        setError({ kind: "message", key: "tooManyAttempts" });
        setCodeLocked(true);
        break;
      case "blocked":
        // The code was right; a new one would not help.
        setError({ kind: "message", key: "blocked" });
        setCodeLocked(true);
        break;
      case "invalid_identifier":
        setStep("identifier");
        setIdentifierInvalid(true);
        focusTarget.current = "identifier";
        break;
      default:
        setError({ kind: "message", key: "unknown" });
    }
  }

  async function handleGoogle() {
    if (busyRef.current) return;
    setBusyState("redirecting");
    setError(null);
    const safe = safeNextPath(next);
    let redirectTo = `${window.location.pathname}${window.location.search}`;
    if (safe) {
      const target = splitLocalePrefix(safe);
      redirectTo = target.locale ? safe : `/${locale}${target.path === "/" ? "" : target.path}`;
    }
    try {
      await startProviderSignIn("google", { redirectTo });
    } catch {
      setBusyState(null);
      setError({ kind: "message", key: "unknown" });
    }
  }

  const message = errorText(error);
  const codeInvalid = error?.kind === "message" && (error.key === "invalidCode" || error.key === "expired" || error.key === "tooManyAttempts");
  const primaryButton =
    "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-brand-700 px-4 py-2.5 text-center text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60";
  const linkButton =
    "inline-flex min-h-10 items-center rounded-sm px-1 text-sm font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60";
  const spinner = <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin" />;

  // Always rendered so assistive technology announces new errors.
  const errorRegion = (
    <p id={ids.formError} role="alert" className={message ? "rounded-sm border border-danger/40 bg-surface px-3 py-2 text-sm text-danger wrap-break-word" : "sr-only"}>
      {message}
    </p>
  );

  return (
    <div className="min-w-0 space-y-4" aria-busy={busy !== null}>
      {step === "identifier" ? (
        <form onSubmit={handleIdentifierSubmit} noValidate className="space-y-3">
          <div>
            <label htmlFor={ids.identifier} className="block text-sm font-medium">
              {t("login.identifierLabel")}
            </label>
            <input
              ref={identifierRef}
              id={ids.identifier}
              name="identifier"
              type="text"
              value={identifier}
              onChange={(event) => {
                setIdentifier(event.target.value);
                if (identifierInvalid) setIdentifierInvalid(false);
                if (error?.kind === "rateLimited" || error?.kind === "sendFailed" || error?.kind === "message") setError(null);
              }}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="send"
              maxLength={200}
              placeholder={t("login.identifierPlaceholder")}
              // readOnly, not disabled, while busy: a disabled field would drop keyboard focus.
              readOnly={busy !== null}
              aria-invalid={identifierInvalid || undefined}
              aria-describedby={`${ids.identifierHint}${identifierInvalid ? ` ${ids.identifierError}` : ""} ${ids.formError}`}
              className={`mt-1 h-11 w-full min-w-0 rounded-sm border bg-surface px-3 text-base placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-brand-700 disabled:opacity-60 ${
                identifierInvalid ? "border-danger" : "border-border"
              }`}
            />
            <p id={ids.identifierHint} className="mt-1 text-xs text-muted-foreground">
              {t("login.identifierHint")}
            </p>
            {identifierInvalid && (
              <p id={ids.identifierError} className="mt-1 text-sm text-danger">
                {t("errors.invalidIdentifier")}
              </p>
            )}
          </div>
          {errorRegion}
          <button type="submit" disabled={busy !== null || blockedByLimit} className={primaryButton}>
            {busy === "sending" && spinner}
            {busy === "sending" ? t("login.sendingCode") : t("login.getCode")}
          </button>
        </form>
      ) : (
        challenge && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void verify(code);
            }}
            noValidate
            className="space-y-3"
          >
            <div className="text-sm">
              <p className="text-base font-semibold">{t("login.codeTitle")}</p>
              <p className="mt-1 wrap-break-word">
                {t(challenge.channel === "email" ? "login.codeSentEmail" : "login.codeSentPhone", {
                  destination: isolate(challenge.masked),
                })}
              </p>
              <button type="button" onClick={backToIdentifier} disabled={busy !== null} className={`${linkButton} -ms-1`}>
                {challenge.channel === "email" ? t("login.changeEmail") : t("login.changePhone")}
              </button>
            </div>
            <div>
              <label htmlFor={ids.code} className="block text-sm font-medium">
                {t("login.codeLabel")}
              </label>
              <OtpCodeInput
                ref={codeRef}
                id={ids.code}
                value={code}
                onChange={(value) => {
                  setCode(value);
                  if (error?.kind === "message" && error.key === "invalidCode") setError(null);
                }}
                onComplete={(value) => void verify(value)}
                // Stays enabled while checking (busyRef guards re-submits) so focus is not lost.
                disabled={codeLocked}
                invalid={codeInvalid}
                describedBy={`${ids.codeHint} ${ids.formError}`}
                className="mt-2"
              />
              <p id={ids.codeHint} className="mt-2 text-xs text-muted-foreground">
                {codeExpired ? t("errors.expired") : t("login.codeValidFor", { minutes: Math.max(1, Math.round(challenge.ttlSec / 60)) })}
              </p>
            </div>
            {challenge.devCode && (
              <div className="rounded-sm border border-dashed border-brand-300 bg-brand-50 px-3 py-2 text-xs text-brand-900">
                <p className="font-semibold" data-testid="dev-otp-code" data-code={challenge.devCode}>
                  {t("login.devCode", { code: challenge.devCode })}
                </p>
                <p className="mt-0.5">{t("login.devCodeHint")}</p>
              </div>
            )}
            {errorRegion}
            <button type="submit" disabled={busy !== null || codeLocked || codeExpired || code.length !== OTP_LENGTH} className={primaryButton}>
              {(busy === "verifying" || busy === "finishing") && spinner}
              {busy === "verifying" ? t("login.verifying") : busy === "finishing" ? t("login.finishing") : t("login.submitCode")}
            </button>
            <div className="text-center">
              {resendSeconds > 0 ? (
                <p className="text-sm text-muted-foreground">{t("login.resendIn", { seconds: resendSeconds })}</p>
              ) : (
                <button type="button" onClick={handleResend} disabled={busy !== null} className={linkButton}>
                  {busy === "sending" ? t("login.resending") : t("login.resend")}
                </button>
              )}
            </div>
          </form>
        )
      )}

      {step === "identifier" && google && (
        <>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span aria-hidden="true" className="h-px flex-1 bg-border" />
            <span>{tCommon("or")}</span>
            <span aria-hidden="true" className="h-px flex-1 bg-border" />
          </div>
          <button
            type="button"
            onClick={() => void handleGoogle()}
            disabled={busy !== null}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-border bg-surface px-4 py-2.5 text-sm font-semibold hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy === "redirecting" && spinner}
            {busy === "redirecting" ? t("login.redirecting") : t("login.continueWithGoogle")}
          </button>
        </>
      )}

      <p className="text-xs leading-relaxed text-muted-foreground">{t("agreeTerms")}</p>
    </div>
  );
}
