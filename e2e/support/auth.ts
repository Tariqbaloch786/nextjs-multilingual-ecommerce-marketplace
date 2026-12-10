import { expect, type Locator } from "@playwright/test";
import type { LocaleCode } from "@/config/site";
import { hydrated } from "./hydration";
import { msg, msgPattern } from "./messages";

/**
 * Signs in through the one-time-code form inside `form` (the login dialog or
 * the /login page): identifier → "Get code" → the code → automatic submit.
 * Without `code`, the code is read from the development hint the dev server
 * shows next to the field (the suite therefore needs `next dev`, or another
 * server with NODE_ENV other than production). Returns the code used.
 */
export async function signInWithCode(form: Locator, locale: LocaleCode, identifier: string, code?: string): Promise<string> {
  const identifierField = await hydrated(form.getByLabel(msg(locale, "auth.login.identifierLabel"), { exact: true }));
  await identifierField.fill(identifier);
  await expect(identifierField).toHaveValue(identifier);
  await form.getByRole("button", { name: msg(locale, "auth.login.getCode"), exact: true }).click();

  const codeInput = form.getByLabel(msg(locale, "auth.login.codeLabel"), { exact: true });
  const error = form.getByRole("alert").filter({ hasText: /\S/ });
  await expect(codeInput.or(error).first()).toBeVisible({ timeout: 60_000 });
  if (await error.isVisible()) throw new Error(`requesting a code for ${identifier} failed: ${await error.innerText()}`);

  let value = code;
  if (!value) {
    const pattern = msgPattern(locale, "auth.login.devCode", { code: /\d{6}/ });
    const hint = form.getByText(pattern);
    await expect(hint, "the development code hint (is the server running `next dev`?)").toBeVisible();
    value = pattern.exec((await hint.innerText()).trim())?.[1];
    if (!value) throw new Error("could not read the development code");
  }
  // Six digits submit the form by themselves.
  await codeInput.fill(value);
  return value;
}
