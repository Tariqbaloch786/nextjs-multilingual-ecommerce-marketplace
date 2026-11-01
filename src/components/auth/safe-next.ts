import { isLocaleCode, type LocaleCode } from "@/config/site";

/**
 * Validation of the `next` destination used after signing in (from the
 * middleware's /login?next=… redirect or from login-required actions).
 * Client- and server-safe (no imports beyond the locale config).
 */

const MAX_NEXT_LENGTH = 2048;
const PROBE_ORIGIN = "https://same-origin.invalid";
// Backslashes ("/\evil.com" is "//evil.com" to browsers) and control characters (tab/newline are stripped by URL parsers).
const UNSAFE_CHARACTERS = /[\\\u0000-\u001f\u007f]/;
/** Percent-decoding rounds checked: a consumer may decode the path once (or twice) before using it. */
const DECODE_ROUNDS = 3;

/**
 * Splits "/de/checkout?x=1" into { locale: "de", path: "/checkout?x=1" }; un-prefixed paths get locale null.
 * The returned path never starts with "//" (repeated leading slashes are collapsed).
 */
export function splitLocalePrefix(path: string): { locale: LocaleCode | null; path: string } {
  const match = /^\/([^/?#]+)(.*)$/.exec(path);
  if (!match || !isLocaleCode(match[1])) return { locale: null, path };
  const rest = match[2];
  return { locale: match[1], path: rest.startsWith("/") ? rest.replace(/^\/+/, "/") : `/${rest}` };
}

/** The pathname plus each form it takes after percent-decoding (until stable), or null when it cannot be decoded. */
function decodedForms(pathname: string): string[] | null {
  const forms = [pathname];
  let current = pathname;
  for (let round = 0; round < DECODE_ROUNDS; round += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (decoded === current) break;
    forms.push(decoded);
    current = decoded;
  }
  return forms;
}

/**
 * A pathname a browser (or a consumer that decodes it) could read as another
 * origin or that is not a plain app path: not starting with "/", an empty
 * segment anywhere ("//host", "/en//host"), backslashes, control characters.
 */
const isUnsafePathname = (pathname: string): boolean =>
  !pathname.startsWith("/") || pathname.includes("//") || UNSAFE_CHARACTERS.test(pathname);

/** The login page itself (redirect loops) and API routes are never a destination. */
function isReservedPath(pathname: string): boolean {
  const path = splitLocalePrefix(pathname).path.toLowerCase();
  return path === "/login" || path.startsWith("/login/") || path === "/api" || path.startsWith("/api/");
}

/**
 * Returns the path when it is a same-origin, relative in-app destination
 * ("/checkout", "/de/account/orders?page=2"), otherwise null. Rejects
 * absolute and protocol-relative URLs ("https://…", "//…", "/\…"), control
 * characters, API routes and the login page itself (no redirect loops).
 *
 * The RETURNED value is validated, not only the input: URL parsing removes
 * dot segments, so "/.//evil.example" or "/..//evil.example" would otherwise
 * come back as "//evil.example". Its pathname must not contain "//", a
 * backslash or a control character, also after percent-decoding
 * ("/%2F%2Fevil.example", "/%5Cevil.example").
 */
export function safeNextPath(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_NEXT_LENGTH) return null;
  if (!value.startsWith("/") || value.startsWith("//") || UNSAFE_CHARACTERS.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value, PROBE_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== PROBE_ORIGIN) return null;
  const forms = decodedForms(url.pathname);
  if (forms === null || forms.some(isUnsafePathname) || forms.some(isReservedPath)) return null;
  const result = `${url.pathname}${url.search}${url.hash}`;
  return result.length <= MAX_NEXT_LENGTH ? result : null;
}
