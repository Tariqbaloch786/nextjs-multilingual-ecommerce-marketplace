import { DEMO_ACCOUNTS } from "@/config/demo-accounts";
import { sellerProducts } from "./support/db";
import { authFile } from "./support/env";
import { expect, test } from "./support/test";

/**
 * The demo seller (linked to one storefront seller) may open its own products
 * in the admin editor; another seller's product answers 403 with the
 * localized "access denied" page and none of the editor.
 */
test.use({ storageState: authFile("seller") });

const SELLER_EMAIL = DEMO_ACCOUNTS.find((account) => account.role === "SELLER")?.email ?? "seller@example.com";

test("a seller cannot open another seller's product", async ({ page, appLocale, t }) => {
  const { own, foreign } = await sellerProducts(SELLER_EMAIL);
  const editorTabs = page.getByRole("tablist", { name: t("admin.translationTabs.label") });
  const deniedHeading = page.getByRole("heading", { level: 1, name: t("admin.shell.forbidden.title") });

  await test.step("another seller's product: 403", async () => {
    const response = await page.goto(`/${appLocale}/admin/products/${foreign}`);
    expect(response?.status()).toBe(403);
    await expect(deniedHeading).toBeVisible();
    await expect(page.getByText(t("admin.shell.forbidden.description"), { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: t("admin.shell.forbidden.backToProducts"), exact: true })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", appLocale);
    await expect(editorTabs).toHaveCount(0);
  });

  await test.step("an own product: the editor opens", async () => {
    const response = await page.goto(`/${appLocale}/admin/products/${own}`);
    expect(response?.status()).toBe(200);
    await expect(editorTabs).toBeVisible();
    await expect(deniedHeading).toHaveCount(0);
  });
});
