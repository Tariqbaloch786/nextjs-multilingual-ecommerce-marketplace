import type { Page } from "@playwright/test";
import { getLocaleConfig, type LocaleCode } from "@/config/site";
import { editableProduct, readTranslation, writeTranslationName, type TranslationRow } from "./support/db";
import { authFile, runId } from "./support/env";
import { hydrated } from "./support/hydration";
import { literal, msg } from "./support/messages";
import { expect, test } from "./support/test";

/**
 * An admin renames a product in the project's language through the product
 * editor's translation tabs; the storefront product page shows the new name.
 * The original name is put back through the editor afterwards (and directly
 * in the database if that fails), so the run leaves the demo data as it was.
 */
test.use({ storageState: authFile("admin") });

const NAME_MAX = 191;

/** Opens the editor, types `name` into the locale's Name field and saves. */
async function saveTranslatedName(page: Page, locale: LocaleCode, productId: number, name: string): Promise<void> {
  await page.goto(`/${locale}/admin/products/${productId}`);
  const section = page.getByRole("region", { name: msg(locale, "admin.products.editor.sections.translations") });
  const tab = section.getByRole("tab", { name: new RegExp(`^${literal(getLocaleConfig(locale).nativeName)}: `) });
  await (await hydrated(tab)).click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  const field = section
    .getByRole("tabpanel")
    .getByRole("textbox", { name: new RegExp(`^${literal(msg(locale, "admin.products.editor.translations.name"))}(?:\\s|\\*|$)`) });
  await expect(field).toHaveAttribute("lang", locale);
  await field.fill(name);
  await page.getByRole("button", { name: msg(locale, "admin.common.save"), exact: true }).click();
  await expect(page.getByText(msg(locale, "admin.products.editor.saved")).first()).toBeVisible();
}

test("an admin edits a product translation and the storefront shows it", async ({ page, appLocale, slot }, testInfo) => {
  // The editor guards unsaved changes with a beforeunload prompt; never let it block a navigation.
  page.on("dialog", (dialog) => void dialog.accept());
  const original: TranslationRow = await editableProduct(appLocale, slot);
  const suffix = ` [e2e ${runId()}]`;
  const edited = `${original.name.slice(0, NAME_MAX - suffix.length)}${suffix}`;
  testInfo.annotations.push({ type: "fixture", description: `product ${original.productId} (${appLocale}): "${original.name}"` });

  let changed = false;
  try {
    await test.step("rename the product in the editor", async () => {
      changed = true;
      await saveTranslatedName(page, appLocale, original.productId, edited);
      expect(await readTranslation(original.productId, appLocale)).toEqual({ name: edited, needsReview: false });
    });

    await test.step("the product page shows the new name", async () => {
      await page.goto(`/${appLocale}/p/${original.slug}`);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(edited);
    });
  } finally {
    if (changed) {
      await test.step("restore the original name", async () => {
        try {
          await saveTranslatedName(page, appLocale, original.productId, original.name);
          await page.goto(`/${appLocale}/p/${original.slug}`);
          await expect(page.getByRole("heading", { level: 1 })).not.toContainText(suffix.trim());
        } catch (error) {
          testInfo.annotations.push({ type: "warning", description: `restoring through the editor failed, wrote the database directly: ${String(error)}` });
        }
        const now = await readTranslation(original.productId, appLocale);
        if (now?.name !== original.name || now.needsReview !== original.needsReview) await writeTranslationName(original);
        expect(await readTranslation(original.productId, appLocale)).toEqual({ name: original.name, needsReview: original.needsReview });
      });
    }
  }
});
