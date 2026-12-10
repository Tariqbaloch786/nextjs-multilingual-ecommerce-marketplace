import path from "node:path";
// Relative import: playwright.config.ts loads this file too.
import { isLocaleCode, LOCALE_CODES, type LocaleCode } from "../../src/config/site";

/**
 * Settings shared by playwright.config.ts and the specs.
 *
 *   E2E_LOCALES   comma-separated storefront locales (default "en,ru,bn"); one project per locale × width
 *   E2E_BASE_URL  test an already running server instead of starting `npm run dev` on port 3000
 *   E2E_CHANNEL   browser channel, e.g. "chrome" for the installed Google Chrome (default: Playwright's Chromium)
 *   E2E_WORKERS   parallel workers (default 2; the dev server compiles routes on first use)
 */
export const DEFAULT_E2E_LOCALES: readonly LocaleCode[] = ["en", "ru", "bn"];

export function e2eLocales(value = process.env.E2E_LOCALES): LocaleCode[] {
  const requested = (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (requested.length === 0) return [...DEFAULT_E2E_LOCALES];
  const unknown = requested.filter((entry) => !isLocaleCode(entry));
  if (unknown.length > 0) throw new Error(`E2E_LOCALES: unknown locale(s) ${unknown.join(", ")} (supported: ${LOCALE_CODES.join(", ")})`);
  return [...new Set(requested)] as LocaleCode[];
}

/** Viewport widths every locale runs at: a small phone and a desktop. */
export const WIDTHS = [360, 1280] as const;
export type Width = (typeof WIDTHS)[number];

export const VIEWPORTS: Record<Width, { width: number; height: number; isMobile: boolean; hasTouch: boolean }> = {
  360: { width: 360, height: 780, isMobile: true, hasTouch: true },
  1280: { width: 1280, height: 900, isMobile: false, hasTouch: false },
};

export const projectName = (locale: LocaleCode, width: Width) => `${locale}-${width}`;

/**
 * A stable number per locale × width project (independent of E2E_LOCALES), so
 * parallel projects pick different products and categories from the demo data.
 */
export function projectIndex(locale: LocaleCode, width: Width): number {
  return LOCALE_CODES.indexOf(locale) * WIDTHS.length + WIDTHS.indexOf(width);
}

/**
 * Identifies one `playwright test` run. playwright.config.ts sets it before the
 * workers start, so every worker (and the teardown) sees the same value.
 */
export function runId(): string {
  const id = process.env.E2E_RUN_ID;
  if (!id) throw new Error("E2E_RUN_ID is not set (it is set by playwright.config.ts)");
  return id;
}

/** Saved sign-ins of the demo staff accounts (git-ignored), written by auth.setup.ts. */
export const AUTH_DIR = path.join(__dirname, "..", ".auth");
export const authFile = (role: "admin" | "seller") => path.join(AUTH_DIR, `${role}.json`);

/** Accounts the shopping flow creates: e2e-<run>-<project>@example.test. */
export const E2E_EMAIL_PREFIX = "e2e-";
export const E2E_EMAIL_DOMAIN = "@example.test";
export const shopperEmail = (project: string) => `${E2E_EMAIL_PREFIX}${runId()}-${project}${E2E_EMAIL_DOMAIN}`.toLowerCase();
