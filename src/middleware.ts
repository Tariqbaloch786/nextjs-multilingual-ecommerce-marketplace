import NextAuth, { type NextAuthRequest } from "next-auth";
import createIntlMiddleware from "next-intl/middleware";
import { NextResponse, type NextFetchEvent, type NextMiddleware, type NextRequest } from "next/server";
import { authConfig } from "./auth.config";
import { routing } from "./i18n/routing";
import { isStaffRole } from "./lib/admin/roles";
import { buildContentSecurityPolicy, createNonce, cspModeFor, isHttpsSiteUrl } from "./lib/security/headers";

/**
 * 1. next-intl (every matched request): locale detection order
 *    NEXT_LOCALE cookie → Accept-Language header → defaultLocale ("en");
 *    requests without a locale prefix (e.g. "/") are redirected to "/{locale}".
 * 2. Auth.js (protected paths only): /{locale}/account and below,
 *    /{locale}/checkout and below, /{locale}/order/… and /{locale}/admin and
 *    below. Signed-out visitors get a 307 to
 *    /{locale}/login?next=<encodeURIComponent(path + search)>.
 * 3. Admin role gate: on /{locale}/admin… a signed-in user whose JWT role is
 *    not ADMIN or SELLER gets a 307 to /{locale} (the storefront home). The
 *    JWT role can be up to a few minutes old (src/auth.ts reloads it), so
 *    admin pages and actions re-check the role in the database
 *    (src/lib/admin/access.ts); this gate only keeps customers out early.
 *
 * Protection is decided on a normalised pathname (matchProtectedPath), not on
 * the raw one: Next.js hands the middleware the percent-encoded path, while
 * next-intl decodes it and rewrites e.g. "/en/%61ccount" to "/en/account".
 * The matcher therefore decodes (repeatedly, tolerating malformed escapes),
 * drops TAB/LF/CR, treats "\" as "/", collapses slashes, resolves "." / ".."
 * and the trailing slash, and compares the locale and route segments
 * case-insensitively. Over-matching is harmless (signed-out visitors are just
 * asked to log in). As a second layer, a path next-intl rewrites to a
 * protected route is protected too.
 *
 * Auth.js runs only on protected paths so public (cached) pages never carry a
 * session Set-Cookie. It uses the edge-safe src/auth.config.ts: the JWT is
 * decoded, no database is touched. Pages still check the session themselves
 * (`requirePageUser`, `requireStaffPage`), this is the first line of defence.
 *
 * 4. Content-Security-Policy on every page response (after 1–3, which it does
 *    not change): see withContentSecurityPolicy below.
 */
const intlMiddleware = createIntlMiddleware(routing);

const { auth } = NextAuth(authConfig);

type Locale = (typeof routing.locales)[number];

const LOCALE_PATTERN = routing.locales.map((locale) => locale.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")).join("|");
/** Groups: 1 locale, 2 account|checkout|admin + 3 optional rest, or 4 order + 5 non-empty rest. */
const PROTECTED_PATH = new RegExp(`^/(${LOCALE_PATTERN})/(?:(account|checkout|admin)(/.*)?|(order)(/.+))$`, "i");
const LOCALE_BY_LOWER_CASE = new Map<string, Locale>(routing.locales.map((locale) => [locale.toLowerCase(), locale]));
/** Enough for any realistic multiple encoding ("%25252561"); every round only shrinks the string. */
const MAX_DECODE_ROUNDS = 6;

/** decodeURIComponent, or — for malformed escapes — only the ASCII escapes (%00–%7F) decoded one by one. */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value.replace(/%([0-7][0-9a-fA-F])/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
}

/** "/en//x/./../account/" → "/en/account": slashes, dot segments and the trailing slash as a router sees them. */
function canonicalPathname(pathname: string): string {
  const segments: string[] = [];
  for (const segment of pathname.replace(/[\t\n\r]/g, "").replace(/\\/g, "/").split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  return `/${segments.join("/")}`;
}

/** First route segment of a protected path. "admin" additionally requires a staff role. */
export type ProtectedArea = "account" | "checkout" | "order" | "admin";

const PROTECTED_AREAS: readonly ProtectedArea[] = ["account", "checkout", "order", "admin"];

const isProtectedArea = (value: string): value is ProtectedArea => (PROTECTED_AREAS as readonly string[]).includes(value);

export interface ProtectedPathMatch {
  /** The route's locale in its canonical spelling ("zh-CN" for "/ZH-cn/…"). */
  locale: Locale;
  /** The normalised path with canonical locale and lower-case route segment, e.g. "/en/account/orders". */
  pathname: string;
  /** The protected area (lower-case first route segment). */
  area: ProtectedArea;
}

function toMatch(match: RegExpExecArray): ProtectedPathMatch | null {
  const locale = LOCALE_BY_LOWER_CASE.get(match[1].toLowerCase());
  const route = (match[2] ?? match[4] ?? "").toLowerCase();
  if (!locale || !isProtectedArea(route)) return null;
  return { locale, pathname: `/${locale}/${route}${match[3] ?? match[5] ?? ""}`, area: route };
}

/**
 * Whether a request path (as Next.js passes it: percent-encoded, possibly
 * odd) reaches a protected route after decoding and normalisation.
 */
export function matchProtectedPath(pathname: string): ProtectedPathMatch | null {
  let current = pathname;
  for (let round = 0; round <= MAX_DECODE_ROUNDS; round += 1) {
    const match = PROTECTED_PATH.exec(canonicalPathname(current));
    const found = match ? toMatch(match) : null;
    if (found) return found;
    const decoded = safeDecode(current);
    if (decoded === current) return null;
    current = decoded;
  }
  return null;
}

/** The pathname next-intl rewrites the request to, if it does. */
function rewrittenPathname(response: Response, base: string): string | null {
  const target = response.headers.get("x-middleware-rewrite");
  if (!target) return null;
  try {
    return new URL(target, base).pathname;
  } catch {
    return null;
  }
}

/** Protected-route match for a request: its own path first, then next-intl's rewrite target. */
function protectedMatchFor(request: NextRequest): ProtectedPathMatch | null {
  const direct = matchProtectedPath(request.nextUrl.pathname);
  if (direct) return direct;
  const rewritten = rewrittenPathname(intlMiddleware(request), request.url);
  return rewritten === null ? null : matchProtectedPath(rewritten);
}

/** Typed as a two-argument middleware so `auth()` picks its middleware overload. */
type ProtectedMiddleware = (request: NextAuthRequest, event: NextFetchEvent) => ReturnType<NextMiddleware>;

const protect: ProtectedMiddleware = (request) => {
  const user = request.auth?.user;
  if (!user?.id) {
    const match = protectedMatchFor(request);
    const locale = match?.locale ?? routing.defaultLocale;
    const next = (match?.pathname ?? request.nextUrl.pathname) + request.nextUrl.search;
    const loginUrl = new URL(`/${locale}/login?next=${encodeURIComponent(next)}`, request.nextUrl.origin);
    return NextResponse.redirect(loginUrl, 307);
  }
  if (!isStaffRole(user.role)) {
    const match = protectedMatchFor(request);
    if (match?.area === "admin") return NextResponse.redirect(new URL(`/${match.locale}`, request.nextUrl.origin), 307);
  }
  return intlMiddleware(request);
};

const authMiddleware = auth(protect);

/** Locale detection, protection and redirects (unchanged by the CSP step below). */
function route(request: NextRequest, event: NextFetchEvent): ReturnType<NextMiddleware> {
  if (matchProtectedPath(request.nextUrl.pathname)) return authMiddleware(request, event);
  const response = intlMiddleware(request);
  const rewritten = rewrittenPathname(response, request.url);
  if (rewritten !== null && matchProtectedPath(rewritten)) return authMiddleware(request, event);
  return response;
}

const IS_DEV = process.env.NODE_ENV === "development";
const IS_HTTPS = isHttpsSiteUrl(process.env.NEXT_PUBLIC_SITE_URL);
const LOCALE_LIST: readonly string[] = routing.locales;

/**
 * Next.js forwards request headers to the render only through this protocol
 * (what `NextResponse.next({ request: { headers } })` writes): the list of
 * header names in x-middleware-override-headers, each value in
 * x-middleware-request-<name>. next-intl's next/rewrite responses already
 * carry the full list; it is rebuilt from the request when missing.
 */
function forwardRequestHeaders(response: Response, request: NextRequest, extra: Record<string, string>): void {
  const existing = response.headers.get("x-middleware-override-headers");
  const names = existing ? existing.split(",").map((name) => name.trim()).filter(Boolean) : [];
  if (!existing) {
    request.headers.forEach((value, name) => {
      response.headers.set(`x-middleware-request-${name}`, value);
      names.push(name);
    });
  }
  for (const [name, value] of Object.entries(extra)) {
    response.headers.set(`x-middleware-request-${name}`, value);
    if (!names.includes(name)) names.push(name);
  }
  response.headers.set("x-middleware-override-headers", names.join(","));
}

/**
 * Content-Security-Policy (src/lib/security/headers.ts): on routes rendered
 * per request a fresh nonce, forwarded to the render as the request's own
 * Content-Security-Policy header — Next.js reads the nonce from it and adds it
 * to every script it emits — and set on the response; cached routes get the
 * nonce-free policy. Redirects carry no document and get no policy.
 */
function withContentSecurityPolicy(request: NextRequest, response: Response): Response {
  if (response.status >= 300 && response.status < 400 && response.headers.has("location")) return response;
  const renderedPath = rewrittenPathname(response, request.url) ?? request.nextUrl.pathname;
  if (cspModeFor(renderedPath, LOCALE_LIST) === "nonce") {
    const nonce = createNonce();
    const policy = buildContentSecurityPolicy({ mode: "nonce", nonce, dev: IS_DEV, https: IS_HTTPS });
    forwardRequestHeaders(response, request, { "content-security-policy": policy, "x-nonce": nonce });
    response.headers.set("Content-Security-Policy", policy);
  } else {
    response.headers.set("Content-Security-Policy", buildContentSecurityPolicy({ mode: "static", dev: IS_DEV, https: IS_HTTPS }));
  }
  return response;
}

export default async function middleware(request: NextRequest, event: NextFetchEvent) {
  const response = await route(request, event);
  return response instanceof Response ? withContentSecurityPolicy(request, response) : response;
}

export const config = {
  // Skip API routes (incl. /api/auth), Next internals and any path containing a dot (static files).
  matcher: ["/((?!api|trpc|_next|_vercel|.*\\..*).*)"],
};
