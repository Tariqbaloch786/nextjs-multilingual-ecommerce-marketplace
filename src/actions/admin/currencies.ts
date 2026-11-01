"use server";

/**
 * Display currencies and the locale → currency mapping (admin Settings page). ADMIN only.
 *
 *   saveCurrencyAction({ originalCode, values })  → { ok: true, data, code, created } | failure (validation / conflict / not_found)
 *   deleteCurrencyAction({ code })                → { ok: true, data } | in_use (+ locales) | invalid_state (reason "base_currency") | not_found
 *   saveLocaleCurrenciesAction(values)            → { ok: true, data, changed } | validation (mapping.<locale>)
 *
 * `values` follow currencyFormSchema / localeCurrencyFormSchema (src/lib/validation/settings.ts,
 * the same schemas the forms use). Every write logs to AdminLog in its transaction
 * (src/lib/admin/currencies.ts) and then revalidates the storefront ("currency" tag +
 * the shop layout), so prices switch currency on the next request. `data` is the
 * fresh CurrencySettingsData for the page.
 */
import { z } from "zod";
import { parseAdminInput } from "@/components/admin/form/schema";
import type { LocaleCode } from "@/config/site";
import { requireAdminAction, runAdminAction, type AdminActionFailure, type AdminActionResult } from "@/lib/admin/access";
import { deleteCurrency, getCurrencySettings, saveCurrency, saveLocaleCurrencies, type CurrencySettingsData } from "@/lib/admin/currencies";
import { revalidateStorefront } from "@/lib/admin/revalidate";
import { currencyFormSchema, localeCurrencyFormSchema, storedCurrencyCodeField } from "@/lib/validation/settings";

const saveSchema = z.object({
  /** null = create; otherwise the code of the currency being edited (codes cannot be renamed). */
  originalCode: storedCurrencyCodeField.nullable(),
  values: currencyFormSchema,
});

export async function saveCurrencyAction(input: unknown): Promise<AdminActionResult<{ data: CurrencySettingsData; code: string; created: boolean }>> {
  return runAdminAction(async (): Promise<AdminActionResult<{ data: CurrencySettingsData; code: string; created: boolean }>> => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(saveSchema, input);
    if (!parsed.ok) {
      // The form submits `values` only: report its fields without the prefix.
      const fieldErrors = Object.fromEntries(Object.entries(parsed.fieldErrors).map(([path, message]) => [path.replace(/^values\./, ""), message]));
      return { ok: false, error: "validation", fieldErrors };
    }
    const result = await saveCurrency(user, parsed.data.originalCode, parsed.data.values);
    if (!result.ok) return { ok: false, error: result.error, fieldErrors: result.fieldErrors };
    if (result.changed) await revalidateStorefront({ currency: true });
    return { ok: true, data: await getCurrencySettings(user), code: result.code, created: result.created };
  });
}

const deleteSchema = z.object({ code: storedCurrencyCodeField });

export type DeleteCurrencyActionResult =
  | { ok: true; data: CurrencySettingsData }
  | { ok: false; error: "in_use"; locales: LocaleCode[] }
  | { ok: false; error: "invalid_state"; reason: "base_currency" }
  | AdminActionFailure;

export async function deleteCurrencyAction(input: unknown): Promise<DeleteCurrencyActionResult> {
  return runAdminAction(async (): Promise<DeleteCurrencyActionResult> => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(deleteSchema, input);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    const result = await deleteCurrency(user, parsed.data.code);
    if (!result.ok) return result;
    await revalidateStorefront({ currency: true });
    return { ok: true, data: await getCurrencySettings(user) };
  });
}

export async function saveLocaleCurrenciesAction(input: unknown): Promise<AdminActionResult<{ data: CurrencySettingsData; changed: LocaleCode[] }>> {
  return runAdminAction(async (): Promise<AdminActionResult<{ data: CurrencySettingsData; changed: LocaleCode[] }>> => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(localeCurrencyFormSchema, input);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    const result = await saveLocaleCurrencies(user, parsed.data);
    if (!result.ok) return { ok: false, error: "validation", fieldErrors: result.fieldErrors };
    if (result.changed.length > 0) await revalidateStorefront({ currency: true });
    return { ok: true, data: await getCurrencySettings(user), changed: result.changed };
  });
}
