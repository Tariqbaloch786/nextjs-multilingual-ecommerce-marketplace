/**
 * Sign-in identifiers and phone numbers, shared by the client (instant
 * validation) and the server (normalisation before lookups). Client-safe:
 * no server imports.
 *
 * Normal forms: emails are trimmed and lower-cased; phones are "+" followed
 * by 8–15 digits (E.164 without formatting), e.g. "+4915550100004".
 *
 * ASCII only, on purpose. User.email, User.phone and OtpCode.identifier use
 * the accent-, width- and case-insensitive collation utf8mb4_unicode_ci, so
 * in SQL "admin@exämple.com" = "admin@example.com", "ａdmin@…" = "admin@…" and
 * "straße@…" = "strasse@…". If such look-alikes were accepted, an attacker
 * who owns the IDN domain "exämple.com" could receive a code for
 * "admin@exämple.com" and be signed in as admin@example.com. Therefore:
 *  - normalizeEmail returns null for ANY character outside printable ASCII
 *    (checked on the raw input, before lower-casing), and also for characters
 *    that are not allowed unquoted in an address (",", "<", ">", quotes, …).
 *    Internationalised domains must be typed in their ASCII (punycode) form,
 *    e.g. "user@xn--exmple-cua.com"; non-ASCII local parts are not supported.
 *  - normalizePhone only produces "+" and ASCII digits.
 * Server code additionally compares every row it finds by identifier
 * byte-exactly (src/lib/auth/otp.ts, src/lib/auth/adapter.ts), so legacy rows
 * that differ only by accents or width never match.
 */
const MAX_EMAIL_LENGTH = 191; // User.email / OtpCode.identifier are VARCHAR(191)
/** Printable ASCII without space (0x21–0x7E). */
const PRINTABLE_ASCII_RE = /^[\x21-\x7e]+$/;
/** RFC 5322 "atext" plus dots; quoted local parts are not supported. */
const EMAIL_LOCAL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/;
/** Host name labels (a-z, 0-9, inner hyphens), at least two labels, top-level label ≥ 2 characters. */
const EMAIL_DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9][a-z0-9-]*[a-z0-9]$/;
/** "+" optional, then a non-zero country-code digit and 7–14 more digits (8–15 digits in total). */
const PHONE_RE = /^\+?[1-9]\d{7,14}$/;

/**
 * Trimmed, lower-cased email address, or null when it is not a plain ASCII
 * address (see the file header for why non-ASCII input is rejected).
 */
export function normalizeEmail(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed.length > MAX_EMAIL_LENGTH || !PRINTABLE_ASCII_RE.test(trimmed)) return null;
  const value = trimmed.toLowerCase();
  const at = value.indexOf("@");
  if (at <= 0 || at !== value.lastIndexOf("@")) return null;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  return EMAIL_LOCAL_RE.test(local) && EMAIL_DOMAIN_RE.test(domain) ? value : null;
}

/**
 * E.164 form ("+" and 8–15 digits) of a phone number typed with or without
 * spaces, dots, dashes and parentheses. A leading international prefix "00"
 * counts as "+". Numbers in national format (a leading 0, e.g. the German
 * "0151 …") and "+0…" are rejected, so the user is asked for the
 * international format instead of silently getting a different account.
 */
export function normalizePhone(input: string): string | null {
  let compact = input.trim().replace(/[\s().-]/g, "");
  if (compact.startsWith("00")) compact = `+${compact.slice(2)}`;
  if (!PHONE_RE.test(compact)) return null;
  return compact.startsWith("+") ? compact : `+${compact}`;
}

export type Identifier = { kind: "email"; value: string } | { kind: "phone"; value: string };

/** Anything containing "@" is treated as an email, everything else as a phone number. */
export function parseIdentifier(input: string): Identifier | null {
  if (input.includes("@")) {
    const value = normalizeEmail(input);
    return value ? { kind: "email", value } : null;
  }
  const value = normalizePhone(input);
  return value ? { kind: "phone", value } : null;
}

/**
 * True when `value` already is the normal form of its kind (what
 * normalizeEmail / normalizePhone would return for it). Server code uses it
 * to refuse identifiers that bypassed normalisation.
 */
export function isNormalizedIdentifier(identifier: Identifier): boolean {
  const normal = identifier.kind === "email" ? normalizeEmail(identifier.value) : normalizePhone(identifier.value);
  return normal === identifier.value;
}

/** "a***e@example.com" / "+49******0004" for showing where a code was sent. */
export function maskIdentifier(identifier: Identifier): string {
  if (identifier.kind === "email") {
    const [local, domain] = identifier.value.split("@");
    const visible = local.length <= 2 ? local[0] : `${local[0]}***${local[local.length - 1]}`;
    return `${visible}@${domain}`;
  }
  const digits = identifier.value;
  return `${digits.slice(0, 3)}${"*".repeat(Math.max(0, digits.length - 7))}${digits.slice(-4)}`;
}
