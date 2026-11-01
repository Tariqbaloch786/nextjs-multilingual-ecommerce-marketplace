"use client";

import { useEffect, useRef, useState, type ChangeEvent, type Ref } from "react";

export const OTP_LENGTH = 6;

export interface OtpCodeInputProps {
  /** Id of the real input; render a visible `<label htmlFor={id}>` next to it. */
  id: string;
  /** Digits only (0–`length` characters). */
  value: string;
  onChange: (value: string) => void;
  /**
   * Called when the value reaches `length` digits by typing, pasting or SMS /
   * email autofill. Fires once per completed value (not again on re-render).
   */
  onComplete?: (code: string) => void;
  length?: number;
  disabled?: boolean;
  invalid?: boolean;
  /** Ids of the hint / error elements (`aria-describedby`). */
  describedBy?: string;
  autoFocus?: boolean;
  ref?: Ref<HTMLInputElement>;
  className?: string;
}

/** Keeps ASCII and other Unicode decimal digits (e.g. Bengali ০–৯ typed on a native keyboard) as ASCII. */
function toDigits(input: string, length: number): string {
  let digits = "";
  for (const char of input) {
    if (digits.length >= length) break;
    if (char >= "0" && char <= "9") {
      digits += char;
      continue;
    }
    // \p{Nd}: decimal digit in any script. Each script's digits are ten consecutive code points
    // (zero first), so the value is the distance to the start of the run.
    if (/\p{Nd}/u.test(char)) {
      const code = char.codePointAt(0) ?? 0;
      let zero = code;
      while (zero > code - 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
      const value = code - zero;
      if (value >= 0 && value <= 9) digits += String(value);
    }
  }
  return digits;
}

/**
 * One-time-code field drawn as separate boxes. It is a single real
 * `<input>` (transparent, stretched over the boxes) so that typing,
 * Backspace, paste, `autocomplete="one-time-code"` autofill and screen
 * readers all behave like a normal text field.
 */
export function OtpCodeInput({
  id,
  value,
  onChange,
  onComplete,
  length = OTP_LENGTH,
  disabled = false,
  invalid = false,
  describedBy,
  autoFocus = false,
  ref,
  className = "",
}: OtpCodeInputProps) {
  const [focused, setFocused] = useState(false);
  const lastCompleted = useRef<string | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (value.length < length) {
      lastCompleted.current = null;
      return;
    }
    if (lastCompleted.current === value) return;
    lastCompleted.current = value;
    onCompleteRef.current?.(value);
  }, [value, length]);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    onChange(toDigits(event.target.value, length));
  }

  // Keep the caret at the end so the highlighted box always matches where the next digit goes.
  function moveCaretToEnd(input: HTMLInputElement) {
    const end = input.value.length;
    if (input.selectionStart !== end || input.selectionEnd !== end) input.setSelectionRange(end, end);
  }

  const activeIndex = Math.min(value.length, length - 1);

  return (
    <div className={`relative w-full max-w-xs ${className}`}>
      <div aria-hidden="true" className="grid gap-1.5 sm:gap-2" style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }}>
        {Array.from({ length }, (_, index) => {
          const digit = value[index] ?? "";
          const active = focused && !disabled && index === activeIndex;
          return (
            <span
              key={index}
              dir="ltr"
              className={`flex h-12 items-center justify-center rounded-sm border-2 bg-surface text-xl font-semibold tabular-nums transition-colors ${
                invalid
                  ? "border-danger"
                  : active
                    ? "border-brand-700 ring-2 ring-brand-200"
                    : digit
                      ? "border-brand-300"
                      : "border-border"
              } ${disabled ? "opacity-60" : ""}`}
            >
              {digit}
              {active && !digit && <span className="h-5 w-px animate-pulse bg-brand-700" />}
            </span>
          );
        })}
      </div>
      <input
        ref={ref}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={length}
        // Lets autofill / paste of formatted codes ("123 456") through before toDigits() trims them.
        value={value}
        onChange={handleChange}
        onFocus={(event) => {
          setFocused(true);
          moveCaretToEnd(event.currentTarget);
        }}
        onBlur={() => setFocused(false)}
        onSelect={(event) => moveCaretToEnd(event.currentTarget)}
        onPaste={(event) => {
          // Pasting "123-456" into a field with maxLength 6 would be cut before the dash is removed.
          event.preventDefault();
          onChange(toDigits(event.clipboardData.getData("text"), length));
        }}
        disabled={disabled}
        autoFocus={autoFocus}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        enterKeyHint="done"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className="absolute inset-0 size-full cursor-text appearance-none border-0 bg-transparent text-base text-transparent caret-transparent opacity-0 outline-none selection:bg-transparent disabled:cursor-not-allowed"
      />
    </div>
  );
}
