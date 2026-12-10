/**
 * Security headers (pure, dependency-free: imported by next.config.ts at
 * build time and by src/middleware.ts on the edge).
 *
 * Every response (next.config.ts `headers()`): X-Frame-Options DENY,
 * X-Content-Type-Options nosniff, Referrer-Policy, Permissions-Policy,
 * Cross-Origin-Opener-Policy and — when NEXT_PUBLIC_SITE_URL is https —
 * Strict-Transport-Security.
 *
 * Content-Security-Policy on pages (src/middleware.ts), in two variants:
 *  - "nonce": routes rendered per request (NONCE_ROUTES: admin, account,
 *    checkout, order success, login, category / brand / seller listings,
 *    search). The middleware creates a nonce per
 *    request and forwards the policy as a REQUEST header; Next.js reads the
 *    nonce from it and puts it on its own scripts. Scripts: 'nonce-…' +
 *    'strict-dynamic' (scripts those load, e.g. Stripe.js, are trusted).
 *  - "static": cached HTML (home, product pages, placeholders, cart and
 *    favorites, 404s) cannot carry a per-request nonce, so scripts are
 *    limited to this origin + Stripe, with 'unsafe-inline' for Next.js's
 *    inline bootstrap scripts.
 * Everything else is shared: images from this origin, data:/blob: (upload
 * previews), the demo catalog host (picsum.photos, which redirects to
 * fastly.picsum.photos) and Stripe; fonts from this origin (next/font
 * self-hosts Google Fonts); Stripe's API and frames; no plugins, no framing,
 * forms only to this origin. Development adds 'unsafe-eval' (React Refresh)
 * and ws: (hot reload).
 *
 * To allow another host (CDN, analytics, map tiles), add it to the matching
 * list below; nothing else needs to change.
 */

export type CspMode = "nonce" | "static";

/** Third-party hosts per directive (keep in sync with the integrations). */
const STRIPE_SCRIPTS = ["https://js.stripe.com", "https://*.js.stripe.com"];
const STRIPE_FRAMES = ["https://js.stripe.com", "https://*.js.stripe.com", "https://hooks.stripe.com"];
const STRIPE_CONNECT = ["https://api.stripe.com"];
const STRIPE_IMAGES = ["https://*.stripe.com"];
/** Seeded catalog and review images (next/image optimises most; unoptimized admin thumbnails load them directly). */
const CATALOG_IMAGES = ["https://picsum.photos", "https://fastly.picsum.photos"];

export interface CspOptions {
  mode: CspMode;
  /** Required for "nonce" mode: base64, fresh per request. */
  nonce?: string;
  /** `next dev`: allow eval (React Refresh) and websockets (hot reload). */
  dev?: boolean;
  /** The site is served over https: upgrade stray http subresources. */
  https?: boolean;
}

/** The Content-Security-Policy header value. */
export function buildContentSecurityPolicy({ mode, nonce, dev = false, https = false }: CspOptions): string {
  if (mode === "nonce" && !nonce) throw new Error("buildContentSecurityPolicy: nonce mode needs a nonce");
  const scriptSrc =
    mode === "nonce"
      ? ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...STRIPE_SCRIPTS]
      : ["'self'", "'unsafe-inline'", ...STRIPE_SCRIPTS];
  if (dev) scriptSrc.push("'unsafe-eval'");

  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", scriptSrc],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "data:", "blob:", ...CATALOG_IMAGES, ...STRIPE_IMAGES]],
    ["font-src", ["'self'"]],
    ["connect-src", ["'self'", ...STRIPE_CONNECT, ...(dev ? ["ws:", "wss:"] : [])]],
    ["frame-src", STRIPE_FRAMES],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
  ];
  const policy = directives.map(([name, values]) => `${name} ${values.join(" ")}`);
  if (https) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

/** A fresh nonce (128 random bits, base64). Works on the edge and in Node (Web Crypto). */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Routes (path after the locale prefix) that are rendered per request and get
 * the nonce policy. Everything else gets the static policy — the safe
 * default: a nonce policy on cached HTML would block its scripts, while the
 * static policy works everywhere. The patterns are exact on purpose: a path
 * that matches no page (e.g. "/c" or "/account/x") falls through to the
 * cached catch-all 404 and must get the static policy. Keep this list in step
 * with the pages' rendering mode (`next build` marks dynamic routes ƒ).
 */
export const NONCE_ROUTES: readonly RegExp[] = [
  /^\/admin(?:\/.*)?$/, // the admin layout is force-dynamic, its own catch-all 404 included
  /^\/account(?:\/(?:orders(?:\/[^/]+)?|addresses|favorites|reviews))?$/,
  /^\/checkout$/,
  /^\/order\/[^/]+\/success$/,
  /^\/login$/,
  /^\/(?:c|brand|seller)\/[^/]+$/,
  /^\/search$/,
];

/**
 * Policy variant for the path a request renders ("/en/c/shoes"; after
 * next-intl's rewrite, if any). Route segments are matched case-sensitively,
 * like the App Router does; an unknown locale prefix gets the static policy.
 */
export function cspModeFor(pathname: string, locales: readonly string[]): CspMode {
  const match = /^\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!match || !locales.includes(match[1])) return "static";
  const rest = (match[2] ?? "").replace(/\/+$/, "");
  return NONCE_ROUTES.some((route) => route.test(rest)) ? "nonce" : "static";
}

/** Permissions-Policy: no sensor / device APIs; Payment Request only for this origin and Stripe's frames. */
export const PERMISSIONS_POLICY = [
  "accelerometer=()",
  "camera=()",
  "geolocation=()",
  "gyroscope=()",
  "magnetometer=()",
  "microphone=()",
  'payment=(self "https://js.stripe.com")',
  "usb=()",
].join(", ");

/** Two years, the usual preload-list minimum; subdomains included. */
export const HSTS_VALUE = "max-age=63072000; includeSubDomains";

/** Whether a site URL (NEXT_PUBLIC_SITE_URL) is served over https. */
export function isHttpsSiteUrl(siteUrl: string | undefined): boolean {
  return typeof siteUrl === "string" && /^https:\/\//i.test(siteUrl.trim());
}

/** Headers for every response (next.config.ts). */
export function baseSecurityHeaders(siteUrl: string | undefined): { key: string; value: string }[] {
  const headers = [
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
    // Popups (Stripe 3-D Secure, wallets) keep their opener; other windows cannot script this one.
    { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  ];
  if (isHttpsSiteUrl(siteUrl)) headers.push({ key: "Strict-Transport-Security", value: HSTS_VALUE });
  return headers;
}

/**
 * Policy for files served from /uploads (admin uploads): never a document
 * that runs anything, even if a file were not the image it claims to be.
 */
export const UPLOADS_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
