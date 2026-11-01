"use client";

import { LoaderCircle, TicketPercent, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";
import { FieldError, inputClass } from "./ui";

const MAX_PROMO_LENGTH = 40;

interface Props {
  /** The applied code with what it gives (translated by the parent), or null. */
  applied: { code: string; benefit: string } | null;
  /** Apply or remove is running. */
  pending: boolean;
  /** Translated server error for the last attempt. */
  error: string | null;
  onApply: (code: string) => void;
  onRemove: () => void;
  /** Clears the server error when the shopper edits the code. */
  onEdit: () => void;
  disabled?: boolean;
}

/** Promo code entry (own small form: Enter applies the code, never places the order). */
export function PromoCodeField({ applied, pending, error, onApply, onRemove, onEdit, disabled = false }: Props) {
  const t = useTranslations("checkout.promo");
  const baseId = useId();
  const inputId = `${baseId}-code`;
  const errorId = `${baseId}-error`;
  const [code, setCode] = useState("");
  const [requiredError, setRequiredError] = useState(false);
  const shownError = requiredError ? t("errors.required") : error;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || disabled) return;
    const trimmed = code.trim();
    if (!trimmed) {
      setRequiredError(true);
      return;
    }
    onApply(trimmed);
  }

  if (applied) {
    return (
      <div role="status" className="flex min-w-0 items-start gap-2 rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-900">
        <TicketPercent aria-hidden="true" className="mt-px size-5 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold break-all">{t("applied", { code: applied.code })}</p>
          <p className="text-xs wrap-break-word">{applied.benefit}</p>
        </div>
        <button
          type="button"
          onClick={onRemove}
          disabled={pending || disabled}
          aria-label={t("removeLabel", { code: applied.code })}
          className="-m-1 flex size-10 shrink-0 items-center justify-center rounded-sm text-green-900 hover:bg-green-100 focus-visible:outline-2 focus-visible:outline-brand-700 disabled:opacity-50"
        >
          {pending ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <X aria-hidden="true" className="size-4" />}
        </button>
      </div>
    );
  }

  return (
    <form noValidate onSubmit={submit} className="min-w-0">
      <label htmlFor={inputId} className="mb-1 block text-sm font-medium wrap-break-word">
        {t("label")}
      </label>
      <div className="flex min-w-0 flex-wrap gap-2">
        <input
          id={inputId}
          type="text"
          value={code}
          onChange={(event) => {
            setCode(event.target.value.slice(0, MAX_PROMO_LENGTH));
            setRequiredError(false);
            onEdit();
          }}
          placeholder={t("placeholder")}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          enterKeyHint="done"
          maxLength={MAX_PROMO_LENGTH}
          disabled={disabled}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={shownError ? errorId : undefined}
          className={`${inputClass(Boolean(shownError))} min-w-40 flex-[1_1_10rem] uppercase placeholder:normal-case`}
        />
        <button
          type="submit"
          disabled={pending || disabled}
          className="inline-flex min-h-11 max-w-full flex-none items-center justify-center gap-1.5 rounded-sm border border-brand-700 px-3 text-center wrap-break-word text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60"
        >
          {pending && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
          {pending ? t("applying") : t("apply")}
        </button>
      </div>
      {shownError && <FieldError id={errorId}>{shownError}</FieldError>}
    </form>
  );
}
