/**
 * Server-side feature flags derived from OPTIONAL environment variables.
 * Every integration has a local fallback, so the store runs on localhost with
 * no third-party keys:
 *   Google sign-in  → hidden            (GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET)
 *   Card payments   → MockPaymentProvider (STRIPE_SECRET_KEY + NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)
 *   Email           → ConsoleEmailSender  (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM)
 *   SMS codes       → ConsoleOtpSender    (SMS_PROVIDER — stub only)
 * Read these only in server code; client components receive plain booleans.
 */
export const isProduction = (): boolean => process.env.NODE_ENV === "production";
export const isDevelopment = (): boolean => process.env.NODE_ENV === "development";

export const googleAuthEnabled = (): boolean => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

export const stripeEnabled = (): boolean =>
  Boolean(process.env.STRIPE_SECRET_KEY && process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);

export const smtpEnabled = (): boolean => Boolean(process.env.SMTP_HOST);

export const smsEnabled = (): boolean => Boolean(process.env.SMS_PROVIDER);

/** Public origin for absolute links in emails and JSON-LD. */
export const siteUrl = (): string => (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
