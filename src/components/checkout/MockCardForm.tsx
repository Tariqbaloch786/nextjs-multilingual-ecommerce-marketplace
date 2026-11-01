"use client";

import { FlaskConical } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type Ref } from "react";
import {
  CARD_FIELDS,
  caretAfterDigits,
  cvcLength,
  digitsOnly,
  EMPTY_CARD,
  formatCardNumber,
  formatExpiry,
  isAmex,
  maxCardDigits,
  validateCard,
  type CardField,
  type CardValues,
} from "./card-validation";
import { FieldError, inputClass } from "./ui";

export interface MockCardHandle {
  focusFirstInvalid(): void;
}

interface Props {
  /** Reports whether the card form is complete (also `false` when the form unmounts). */
  onValidityChange: (valid: boolean) => void;
  /** A submit was attempted: show every issue. */
  showAll: boolean;
  /**
   * Card payments go to the always-succeeding test provider
   * (`getClientPaymentConfig().isMockPayment`): show the "test payments" notice.
   */
  testMode: boolean;
  disabled?: boolean;
  ref?: Ref<MockCardHandle>;
}

/**
 * TEST card form for the mock payment provider: number with grouping (Luhn
 * check), MM/YY (future date), CVC and the cardholder's name. The values live
 * only in this component's state — the inputs have no `name`, nothing is
 * sent to the server or stored, and unmounting the form discards them.
 */
export function MockCardForm({ onValidityChange, showAll, testMode, disabled = false, ref }: Props) {
  const t = useTranslations("payment.card");
  const baseId = useId();
  const [values, setValues] = useState<CardValues>(EMPTY_CARD);
  const [touched, setTouched] = useState<ReadonlySet<CardField>>(() => new Set());
  const inputs = useRef<Partial<Record<CardField, HTMLInputElement | null>>>({});
  const pendingCaret = useRef<number | null>(null);

  const errors = useMemo(() => validateCard(values), [values]);
  const valid = Object.keys(errors).length === 0;
  const digits = digitsOnly(values.number);
  const amex = isAmex(digits);

  // Keep the latest callback without re-running the effect when the parent re-renders.
  const reportRef = useRef(onValidityChange);
  useLayoutEffect(() => {
    reportRef.current = onValidityChange;
  });
  useEffect(() => {
    reportRef.current(valid);
  }, [valid]);
  useEffect(() => () => reportRef.current(false), []);

  // Restore the caret after the card number was re-grouped.
  useLayoutEffect(() => {
    const input = inputs.current.number;
    if (pendingCaret.current !== null && input && document.activeElement === input) {
      input.setSelectionRange(pendingCaret.current, pendingCaret.current);
    }
    pendingCaret.current = null;
  });

  useImperativeHandle(ref, () => ({
    focusFirstInvalid: () => {
      const first = CARD_FIELDS.find((field) => errors[field]);
      if (first) inputs.current[first]?.focus();
    },
  }));

  const touch = (field: CardField) => setTouched((set) => (set.has(field) ? set : new Set(set).add(field)));

  function changeNumber(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    let raw = input.value;
    let caret = input.selectionStart ?? raw.length;
    const inputType = (event.nativeEvent as InputEvent).inputType;
    // Backspace over a group space: delete the digit before it instead of doing nothing.
    if (inputType === "deleteContentBackward" && digitsOnly(raw) === digitsOnly(values.number) && caret > 0) {
      const before = raw.slice(0, caret);
      const index = before.search(/\d(?=\D*$)/);
      if (index >= 0) {
        raw = raw.slice(0, index) + raw.slice(index + 1);
        caret = index;
      }
    }
    const digitsBefore = digitsOnly(raw.slice(0, caret)).length;
    const formatted = formatCardNumber(raw);
    pendingCaret.current = caretAfterDigits(formatted, Math.min(digitsBefore, digitsOnly(formatted).length));
    setValues((current) => ({ ...current, number: formatted, cvc: current.cvc.slice(0, cvcLength(digitsOnly(formatted))) }));
  }

  function change(field: Exclude<CardField, "number">, value: string) {
    setValues((current) => {
      if (field === "expiry") return { ...current, expiry: formatExpiry(value) };
      if (field === "cvc") return { ...current, cvc: digitsOnly(value).slice(0, cvcLength(digitsOnly(current.number))) };
      return { ...current, name: value.slice(0, 26) };
    });
  }

  function renderField(field: CardField, label: string, extra: { placeholder?: string; help?: string; className?: string }) {
    const id = `${baseId}-${field}`;
    const errorId = `${id}-error`;
    const helpId = `${id}-help`;
    const issue = errors[field] && (showAll || touched.has(field)) ? errors[field] : undefined;
    const describedBy = [issue ? errorId : null, extra.help ? helpId : null].filter(Boolean).join(" ") || undefined;
    const numeric = field !== "name";
    return (
      <div className={`min-w-0 ${extra.className ?? ""}`}>
        <label htmlFor={id} className="mb-1 block text-sm font-medium wrap-break-word">
          {label}
        </label>
        <input
          ref={(node) => {
            inputs.current[field] = node;
          }}
          id={id}
          type="text"
          // Card numbers, dates and codes read left to right in every locale.
          dir={numeric ? "ltr" : undefined}
          inputMode={numeric ? "numeric" : "text"}
          autoComplete={field === "number" ? "cc-number" : field === "expiry" ? "cc-exp" : field === "cvc" ? "cc-csc" : "cc-name"}
          autoCorrect="off"
          autoCapitalize={field === "name" ? "characters" : "off"}
          spellCheck={false}
          maxLength={field === "number" ? maxCardDigits(digits) + 4 : field === "expiry" ? 5 : field === "cvc" ? 4 : 26}
          value={values[field]}
          placeholder={extra.placeholder}
          disabled={disabled}
          onChange={field === "number" ? changeNumber : (event) => change(field, event.target.value)}
          onBlur={() => touch(field)}
          aria-invalid={issue ? true : undefined}
          aria-required="true"
          aria-describedby={describedBy}
          className={`${inputClass(Boolean(issue))} ${numeric ? "tabular-nums" : ""}`}
        />
        {extra.help && (
          <p id={helpId} className="mt-1 text-xs wrap-break-word text-muted-foreground">
            {extra.help}
          </p>
        )}
        {issue && <FieldError id={errorId}>{t(`errors.${issue}`)}</FieldError>}
      </div>
    );
  }

  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-3 max-w-full text-sm font-semibold wrap-break-word">{t("legend")}</legend>
      {testMode && (
        <div role="note" className="mb-4 flex gap-2 rounded-sm border border-brand-300 bg-brand-50 p-3 text-brand-900">
          <FlaskConical aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-semibold wrap-break-word">{t("testNote")}</p>
            <p className="text-xs wrap-break-word">{t("testHint")}</p>
          </div>
        </div>
      )}
      <div className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-4">
        {renderField("number", t("number"), { placeholder: t("numberPlaceholder"), className: "col-span-2" })}
        {renderField("expiry", t("expiry"), { placeholder: t("expiryPlaceholder") })}
        {renderField("cvc", t("cvc"), { help: amex ? t("cvcHelpFront") : t("cvcHelpBack") })}
        {renderField("name", t("name"), { placeholder: t("namePlaceholder"), className: "col-span-2" })}
      </div>
    </fieldset>
  );
}
