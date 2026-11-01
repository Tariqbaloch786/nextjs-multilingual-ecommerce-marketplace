/**
 * Client-side checks for the TEST card form (mock payment provider). The card
 * data never leaves the browser: these helpers only decide whether the form
 * looks complete. Pure functions, no React, so they can be unit-tested.
 *
 *   formatCardNumber("4242424242424242") → "4242 4242 4242 4242" (Amex: 4-6-5)
 *   luhnValid(digits)                    → checksum used by every card network
 *   formatExpiry("1228")                 → "12/28"; parseExpiry / expiryState
 *   validateCard(values, now)            → field → error key (payment.card.errors.*)
 */

export type CardField = "number" | "expiry" | "cvc" | "name";

export interface CardValues {
  number: string;
  expiry: string;
  cvc: string;
  name: string;
}

/** Keys under `payment.card.errors`. */
export type CardErrorKey = "required" | "number" | "expiry" | "expired" | "cvc3" | "cvc4" | "name";

export type CardErrors = Partial<Record<CardField, CardErrorKey>>;

export const CARD_FIELDS: readonly CardField[] = ["number", "expiry", "cvc", "name"];

export const EMPTY_CARD: CardValues = { number: "", expiry: "", cvc: "", name: "" };

export const digitsOnly = (value: string): string => value.replace(/\D/g, "");

/** American Express numbers start with 34 or 37, have 15 digits and a 4-digit code. */
export const isAmex = (digits: string): boolean => /^3[47]/.test(digits);

export const maxCardDigits = (digits: string): number => (isAmex(digits) ? 15 : 19);

export const cvcLength = (cardDigits: string): 3 | 4 => (isAmex(cardDigits) ? 4 : 3);

/** Groups the digits for display: 4-6-5 for Amex, blocks of four otherwise. */
export function formatCardNumber(input: string): string {
  const digits = digitsOnly(input).slice(0, maxCardDigits(digitsOnly(input)));
  if (isAmex(digits)) {
    return [digits.slice(0, 4), digits.slice(4, 10), digits.slice(10, 15)].filter(Boolean).join(" ");
  }
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ");
}

/**
 * Caret position in `formatted` right after its `digitCount`-th digit, so the
 * caret stays put when spaces are inserted or removed while typing.
 */
export function caretAfterDigits(formatted: string, digitCount: number): number {
  if (digitCount <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < formatted.length; index++) {
    if (/\d/.test(formatted[index])) {
      seen++;
      if (seen === digitCount) return index + 1;
    }
  }
  return formatted.length;
}

/** Luhn (mod 10) checksum. */
export function luhnValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index--) {
    let digit = digits.charCodeAt(index) - 48;
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

export function cardNumberValid(input: string): boolean {
  const digits = digitsOnly(input);
  if (isAmex(digits) && digits.length !== 15) return false;
  return digits.length >= 13 && digits.length <= 19 && luhnValid(digits);
}

/**
 * "MM/YY" while typing: a leading 2–9 becomes "0N", the slash appears once the
 * year starts (so backspace never gets stuck on it).
 */
export function formatExpiry(input: string): string {
  let digits = digitsOnly(input).slice(0, 4);
  if (/^[2-9]/.test(digits)) digits = `0${digits}`.slice(0, 4);
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
}

export function parseExpiry(value: string): { month: number; year: number } | null {
  const match = /^(\d{2})\s*\/\s*(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const month = Number(match[1]);
  if (month < 1 || month > 12) return null;
  return { month, year: 2000 + Number(match[2]) };
}

/** A card is valid through the last day of its expiry month (UTC; a day of slack is fine for a test form). */
export function expiryState(value: string, now: Date = new Date()): "valid" | "invalid" | "expired" {
  const parsed = parseExpiry(value);
  if (!parsed) return "invalid";
  const nowIndex = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const cardIndex = parsed.year * 12 + (parsed.month - 1);
  if (cardIndex < nowIndex) return "expired";
  // Cards are not issued for more than 20 years ahead.
  if (cardIndex > nowIndex + 20 * 12) return "invalid";
  return "valid";
}

/** Letters (any script), spaces, dots, apostrophes and hyphens; 2–26 characters like an embossed name. */
const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]{1,25}$/u;

/** Every field's problem (empty object = the form is complete). */
export function validateCard(values: CardValues, now: Date = new Date()): CardErrors {
  const errors: CardErrors = {};
  const digits = digitsOnly(values.number);

  if (digits.length === 0) errors.number = "required";
  else if (!cardNumberValid(digits)) errors.number = "number";

  if (values.expiry.trim() === "") errors.expiry = "required";
  else {
    const state = expiryState(values.expiry, now);
    if (state !== "valid") errors.expiry = state === "expired" ? "expired" : "expiry";
  }

  const cvc = digitsOnly(values.cvc);
  const expected = cvcLength(digits);
  if (cvc.length === 0) errors.cvc = "required";
  else if (cvc.length !== expected || cvc.length !== values.cvc.trim().length) errors.cvc = expected === 4 ? "cvc4" : "cvc3";

  const name = values.name.trim().replace(/\s+/g, " ");
  if (name.length === 0) errors.name = "required";
  else if (!NAME_RE.test(name)) errors.name = "name";

  return errors;
}

export const isCardComplete = (values: CardValues, now?: Date): boolean => Object.keys(validateCard(values, now)).length === 0;
