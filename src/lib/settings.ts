/**
 * Store settings service (server only). Keys, defaults and the Zod schema
 * live in the client-safe src/lib/validation/settings.ts.
 *
 *   getStoreSettings()          cached read: React cache (per request) + unstable_cache tagged "settings"
 *   loadStoreSettings()         uncached DB read (scripts, tests, seed verification)
 *   updateStoreSettings(patch, { actor? })  validate (Zod) + upsert the changed keys (+ AdminLog per changed key) + revalidateTag("settings")
 *
 * Missing or invalid rows fall back to DEFAULT_STORE_SETTINGS, so the
 * storefront keeps working on an empty Setting table. Outside the Next.js
 * runtime (tsx scripts, the seed) the cache layer is skipped automatically.
 * The caller of updateStoreSettings is responsible for the ADMIN guard.
 */
import { unstable_cache, revalidateTag } from "next/cache";
import { cache } from "react";
import type { StaffUser } from "@/lib/admin/access";
import { validationFailure, type AdminFieldErrors } from "@/lib/admin/action-result";
import { writeAdminLogs, type AdminLogEntry } from "@/lib/admin/audit";
import { prisma } from "@/lib/prisma";
import {
  CACHE_BACKSTOP_SECONDS,
  DEFAULT_STORE_SETTINGS,
  SETTINGS_CACHE_TAG,
  STORE_SETTING_KEYS,
  parseSettingValue,
  serializeSettingValue,
  storeSettingsPatchSchema,
  type StoreSettingKey,
  type StoreSettings,
  type StoreSettingsPatch,
} from "@/lib/validation/settings";

export {
  DEFAULT_STORE_SETTINGS,
  SETTINGS_CACHE_TAG,
  STORE_SETTING_KEYS,
  storeSettingsPatchSchema,
  storeSettingsSchema,
  type StoreSettingKey,
  type StoreSettings,
  type StoreSettingsPatch,
} from "@/lib/validation/settings";

/** Errors Next throws when unstable_cache / revalidateTag run outside a Next.js server (tsx scripts). */
function isOutsideNextRuntime(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message.startsWith("Invariant: incrementalCache missing") || error.message.startsWith("Invariant: static generation store missing"))
  );
}

/** Reads every setting from the database (no cache). Invalid rows are logged and replaced by their default. */
export async function loadStoreSettings(): Promise<StoreSettings> {
  const rows = await prisma.setting.findMany({ where: { key: { in: [...STORE_SETTING_KEYS] } }, select: { key: true, value: true } });
  const byKey = new Map(rows.map((row) => [row.key, row.value]));
  const settings: StoreSettings = { ...DEFAULT_STORE_SETTINGS };
  const assign = <K extends StoreSettingKey>(key: K): void => {
    const raw = byKey.get(key);
    const { value, valid } = parseSettingValue(key, raw);
    if (raw !== undefined && !valid) console.warn(`[settings] invalid value for "${key}" (${raw.slice(0, 80)}); using the default`);
    settings[key] = value;
  };
  for (const key of STORE_SETTING_KEYS) assign(key);
  return settings;
}

const loadCached = unstable_cache(loadStoreSettings, ["store-settings", "v1"], { revalidate: CACHE_BACKSTOP_SECONDS, tags: [SETTINGS_CACHE_TAG] });

/**
 * Current store settings. Cached across requests until `revalidateTag("settings")`
 * (updateStoreSettings does that) and memoised per request. Usable from server
 * components, server actions, route handlers and plain scripts.
 */
export const getStoreSettings = cache(async (): Promise<StoreSettings> => {
  try {
    return await loadCached();
  } catch (error) {
    if (isOutsideNextRuntime(error)) return loadStoreSettings();
    throw error;
  }
});

/** Invalidates every cached read of the settings (no-op outside the Next.js runtime). */
export function revalidateStoreSettings(): void {
  try {
    revalidateTag(SETTINGS_CACHE_TAG);
  } catch (error) {
    if (!isOutsideNextRuntime(error)) throw error;
  }
}

export type UpdateStoreSettingsResult =
  | { ok: true; settings: StoreSettings; changed: StoreSettingKey[] }
  | { ok: false; error: "validation"; fieldErrors: AdminFieldErrors };

export interface UpdateStoreSettingsOptions {
  /**
   * The staff user making the change (the admin Settings action). When given, one
   * AdminLog entry per CHANGED key (entity "settings", entityId = the key, before /
   * after = the decoded values) is written in the same transaction.
   */
  actor?: StaffUser;
}

/**
 * Validates `patch` with storeSettingsPatchSchema (partial; unknown keys are
 * refused), upserts the given keys in one transaction (with the audit entries of
 * `options.actor`), revalidates the "settings" tag and returns the full, freshly
 * read settings plus the keys whose stored value changed. Field errors are i18n
 * keys (`admin.form.errors.*`); a refused unknown key is reported on "_root".
 */
export async function updateStoreSettings(patch: unknown, options: UpdateStoreSettingsOptions = {}): Promise<UpdateStoreSettingsResult> {
  const parsed = storeSettingsPatchSchema.safeParse(patch);
  if (!parsed.success) return { ok: false, error: "validation", fieldErrors: validationFailure(parsed.error).fieldErrors ?? {} };
  const values: StoreSettingsPatch = parsed.data;
  const keys = STORE_SETTING_KEYS.filter((key) => values[key] !== undefined);
  const changed: StoreSettingKey[] = [];
  if (keys.length > 0) {
    await prisma.$transaction(async (tx) => {
      const rows = await tx.setting.findMany({ where: { key: { in: keys } }, select: { key: true, value: true } });
      const stored = new Map(rows.map((row) => [row.key, row.value]));
      const entries: AdminLogEntry[] = [];
      for (const key of keys) {
        const value = values[key] as StoreSettings[typeof key];
        const json = serializeSettingValue(key, value);
        const raw = stored.get(key);
        if (raw === json) continue;
        await tx.setting.upsert({ where: { key }, create: { key, value: json }, update: { value: json } });
        changed.push(key);
        // The effective value before (a missing / broken row meant the default).
        entries.push({ action: "settings.update", entity: "settings", entityId: key, before: { [key]: parseSettingValue(key, raw).value }, after: { [key]: value } });
      }
      if (options.actor) await writeAdminLogs(tx, options.actor, entries);
    });
    if (changed.length > 0) revalidateStoreSettings();
  }
  return { ok: true, settings: await loadStoreSettings(), changed };
}

/**
 * Writes every default as a row (seed). Existing rows are overwritten only
 * with `overwrite: true`.
 */
export async function writeDefaultStoreSettings(options: { overwrite?: boolean } = {}): Promise<void> {
  await prisma.$transaction(
    STORE_SETTING_KEYS.map((key) => {
      const json = serializeSettingValue(key, DEFAULT_STORE_SETTINGS[key]);
      return prisma.setting.upsert({ where: { key }, create: { key, value: json }, update: options.overwrite ? { value: json } : {} });
    }),
  );
}
