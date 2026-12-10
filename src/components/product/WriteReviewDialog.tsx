"use client";

import { LoaderCircle, Star, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { submitReview, type SubmitReviewResult } from "@/actions/reviews";
import type { LocaleCode } from "@/config/site";

/** Must match REVIEW_TEXT_MIN / MAX in src/lib/review-writes.ts. */
const REVIEW_TEXT_MIN = 10;
const REVIEW_TEXT_MAX = 2000;

const FOCUSABLE = "button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]";

/**
 * The write-a-review dialog of ReviewsSection (rating stars, text, moderation notice
 * handled by the caller). Loaded on demand with next/dynamic: its code is fetched when
 * the shopper opens it (prefetched when the pointer reaches the button), not with the page.
 */
export function WriteReviewModal({
  productId,
  locale,
  onClose,
  onSent,
  onSessionExpired,
}: {
  productId: number;
  locale: LocaleCode;
  onClose: () => void;
  onSent: () => void;
  onSessionExpired: () => void;
}) {
  const t = useTranslations("reviews");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const [rating, setRating] = useState(5);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const textId = useId();
  const hintId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLFormElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const sendingRef = useRef(false);

  useEffect(() => {
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    firstRef.current?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !sendingRef.current) onCloseRef.current();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (returnTo?.isConnected) returnTo.focus();
    };
  }, []);

  /** Keeps Tab / Shift+Tab inside the dialog. */
  function trapFocus(event: ReactKeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Tab" || !dialogRef.current) return;
    const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const tooShort = text.trim().length < REVIEW_TEXT_MIN;

  function errorMessage(result: Exclude<SubmitReviewResult, { ok: true }>): string {
    switch (result.error) {
      case "already_reviewed":
        return t("alreadyReviewed");
      case "rate_limited":
        return t("rateLimited");
      case "invalid_input":
        return t("textTooShort", { min: REVIEW_TEXT_MIN });
      default:
        return tErrors("generic");
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (tooShort || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setError(null);
    try {
      const result = await submitReview({ productId, rating, text: text.trim(), locale });
      if (result.ok) {
        onSent();
        return;
      }
      if (result.error === "auth_required") {
        onSessionExpired();
        return;
      }
      setError(errorMessage(result));
    } catch {
      setError(tErrors("network"));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 px-3 py-4 sm:items-center sm:p-6"
      onPointerDown={(event) => event.target === event.currentTarget && !sendingRef.current && onClose()}
    >
      <form
        ref={dialogRef}
        onSubmit={handleSubmit}
        onKeyDown={trapFocus}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        noValidate
        className="w-full max-w-lg min-w-0 rounded-lg border border-border bg-surface p-5 shadow-lg"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="min-w-0 text-lg font-bold wrap-break-word">
            {t("write")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            aria-label={tCommon("close")}
            className="flex size-10 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">{t("yourRating")}</legend>
          <div className="mt-1 flex flex-wrap gap-1">
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                ref={value === 1 ? firstRef : undefined}
                type="button"
                onClick={() => setRating(value)}
                aria-pressed={value === rating}
                aria-label={t("stars", { count: value })}
                className="flex size-10 items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-brand-700"
              >
                <Star aria-hidden="true" className={`size-7 ${value <= rating ? "fill-yellow-400 text-yellow-400" : "text-border"}`} />
              </button>
            ))}
          </div>
        </fieldset>
        <label htmlFor={textId} className="mt-4 block text-sm font-medium">
          {t("yourReview")}
        </label>
        <textarea
          id={textId}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (error) setError(null);
          }}
          placeholder={t("textPlaceholder")}
          required
          minLength={REVIEW_TEXT_MIN}
          maxLength={REVIEW_TEXT_MAX}
          rows={5}
          aria-describedby={`${hintId} ${errorId}`}
          aria-invalid={error !== null || undefined}
          className="mt-1 w-full rounded-sm border border-border p-2 text-base font-normal focus-visible:outline-2 focus-visible:outline-brand-700 sm:text-sm"
        />
        <p id={hintId} className={tooShort ? "mt-1 text-xs text-muted-foreground" : "sr-only"}>
          {tooShort ? t("textTooShort", { min: REVIEW_TEXT_MIN }) : null}
        </p>
        <p id={errorId} role="alert" className={error ? "mt-2 text-sm text-danger wrap-break-word" : "sr-only"}>
          {error}
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            className="min-h-10 rounded-sm border border-border px-4 py-2 text-sm hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            {tCommon("cancel")}
          </button>
          <button
            type="submit"
            disabled={sending || tooShort}
            className="inline-flex min-h-10 items-center gap-2 rounded-sm bg-brand-700 px-4 py-2 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60"
          >
            {sending && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
            {t("submit")}
          </button>
        </div>
      </form>
    </div>
  );
}
