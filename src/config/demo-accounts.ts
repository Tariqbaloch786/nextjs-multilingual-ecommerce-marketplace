/**
 * Seeded accounts for local development (prisma/seed.ts creates them).
 *
 * When NODE_ENV is "development", DEV_OTP_BYPASS_CODE signs any of these
 * identifiers in without a real one-time code (src/lib/auth/otp.ts). The
 * bypass never applies to other accounts or to production builds.
 */
export const DEV_OTP_BYPASS_CODE = "000000";

export const DEMO_ACCOUNTS = [
  { email: "admin@example.com", phone: "+15550100001", name: "Admin", role: "ADMIN", preferredLocale: "en" },
  { email: "seller@example.com", phone: "+15550100002", name: "Demo Seller", role: "SELLER", preferredLocale: "en" },
  { email: "customer@example.com", phone: "+15550100003", name: "Alex Morgan", role: "CUSTOMER", preferredLocale: "en" },
  { email: "kunde@example.com", phone: "+4915550100004", name: "Lena Fischer", role: "CUSTOMER", preferredLocale: "de" },
] as const;

export type DemoAccount = (typeof DEMO_ACCOUNTS)[number];

/** Normalised identifiers (lower-case emails, +digits phones) that accept the dev bypass code. */
export const DEMO_IDENTIFIERS: ReadonlySet<string> = new Set(DEMO_ACCOUNTS.flatMap((account) => [account.email, account.phone]));
