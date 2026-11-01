"use server";

/**
 * Store settings and the store name (admin Settings page). ADMIN only.
 *
 *   saveStoreSettingsAction(values) → { ok: true, settings } | { ok: false, error, fieldErrors? }
 *   saveStoreNameAction(values)     → { ok: true, editor, changed } | { ok: false, error, fieldErrors? }
 *
 * Validation uses the same schemas as the forms (src/lib/validation/settings.ts).
 * Store settings go through updateStoreSettings (upsert + one AdminLog entry per
 * changed key, entity "settings"); the store name through saveStoreProfile (one
 * transaction with its AdminLog entry, entity "storeProfile"). After the commit the
 * storefront is revalidated (revalidateTag("settings") + the shop layout), so the
 * header, footer, titles, cart and checkout use the new values on the next request.
 */
import { parseAdminInput } from "@/components/admin/form/schema";
import type { LocaleCode } from "@/config/site";
import { requireAdminAction, runAdminAction, type AdminActionResult } from "@/lib/admin/access";
import { revalidateStorefront } from "@/lib/admin/revalidate";
import { getStoreProfileEditor, saveStoreProfile, type StoreProfileEditorData } from "@/lib/admin/store-profile";
import { updateStoreSettings } from "@/lib/settings";
import { storeNameFormSchema, storeSettingsSchema, type StoreSettings } from "@/lib/validation/settings";

export async function saveStoreSettingsAction(input: unknown): Promise<AdminActionResult<{ settings: StoreSettings }>> {
  return runAdminAction(async (): Promise<AdminActionResult<{ settings: StoreSettings }>> => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(storeSettingsSchema, input);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    const result = await updateStoreSettings(parsed.data, { actor: user });
    if (!result.ok) return { ok: false, error: "validation", fieldErrors: result.fieldErrors };
    if (result.changed.length > 0) await revalidateStorefront({ settings: true });
    return { ok: true, settings: result.settings };
  });
}

/** Store name of every locale (translation tabs); returns the fresh editor state. */
export async function saveStoreNameAction(input: unknown): Promise<AdminActionResult<{ editor: StoreProfileEditorData; changed: LocaleCode[] }>> {
  return runAdminAction(async (): Promise<AdminActionResult<{ editor: StoreProfileEditorData; changed: LocaleCode[] }>> => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(storeNameFormSchema, input);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    const result = await saveStoreProfile(user, parsed.data);
    if (result.changed.length > 0 || result.created) await revalidateStorefront({ settings: true });
    return { ok: true, editor: await getStoreProfileEditor(user), changed: result.changed };
  });
}
