import { existsSync, mkdirSync } from "node:fs";
import { expect, test as setup, type APIRequestContext } from "@playwright/test";
import { DEMO_ACCOUNTS, DEV_OTP_BYPASS_CODE } from "@/config/demo-accounts";
import { signInWithCode } from "./support/auth";
import { AUTH_DIR, authFile } from "./support/env";
import { msg } from "./support/messages";

/**
 * Signs the demo admin and seller in once and saves their sessions to
 * e2e/.auth/<role>.json for admin.spec.ts and seller.spec.ts. A saved session
 * that the server still accepts (GET /api/auth/session) is reused, so repeated
 * runs do not request new codes: the demo accounts may get one code per minute
 * and five per hour. In development the demo accounts accept the code 000000.
 */
const STAFF = [
  { file: "admin", role: "ADMIN" },
  { file: "seller", role: "SELLER" },
] as const;

async function sessionOf(request: APIRequestContext): Promise<{ email: string | null; role: string } | null> {
  const response = await request.get("/api/auth/session");
  if (!response.ok()) return null;
  const session = (await response.json()) as { user?: { email?: string | null; role?: string } } | null;
  return session?.user?.role ? { email: session.user.email ?? null, role: session.user.role } : null;
}

for (const staff of STAFF) {
  const account = DEMO_ACCOUNTS.find((entry) => entry.role === staff.role);
  if (!account) throw new Error(`no demo account with role ${staff.role}`);

  setup(`sign in the demo ${staff.file}`, async ({ page, playwright, baseURL }) => {
    mkdirSync(AUTH_DIR, { recursive: true });
    const file = authFile(staff.file);

    if (existsSync(file)) {
      const saved = await playwright.request.newContext({ baseURL, storageState: file });
      try {
        const session = await sessionOf(saved);
        if (session?.email === account.email && session.role === staff.role) {
          // Keep the cookie the server may just have refreshed.
          await saved.storageState({ path: file });
          return;
        }
      } finally {
        await saved.dispose();
      }
    }

    await page.goto(`/en/login?next=${encodeURIComponent("/en/admin")}`);
    await expect(page.getByRole("heading", { level: 1, name: msg("en", "auth.login.title") })).toBeVisible();
    await signInWithCode(page.getByRole("main"), "en", account.email, DEV_OTP_BYPASS_CODE);
    await expect(page).toHaveURL(/\/en\/admin(?:[/?#]|$)/, { timeout: 120_000 });

    const session = await sessionOf(page.request);
    expect(session).toEqual({ email: account.email, role: staff.role });
    await page.context().storageState({ path: file });
  });
}
