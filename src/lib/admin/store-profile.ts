/**
 * Store name per locale for the admin Settings page (server only, ADMIN only —
 * every function refuses sellers with AdminAccessError("forbidden") as a second
 * line of defence behind requireAdminPage / requireAdminAction).
 *
 *   getStoreProfileEditor()          → the singleton's id (null before the first save) + every locale's row
 *   saveStoreProfile(user, values)   → creates the singleton when missing, applies the save rule, logs, ONE transaction
 *
 * The singleton is the FIRST StoreProfile row (lowest id) — the row loadStoreNames()
 * in src/lib/store-name.ts reads. Save rule (Phase 6): per locale, empty → no row
 * (an existing non-English row is deleted; English is required by the schema);
 * changed → written with needsReview = false; unchanged → keeps its needsReview flag.
 * The storefront name is cached under the "settings" tag: the caller revalidates
 * with revalidateStorefront({ settings: true }) after the write.
 *
 * Machine translation, "Mark reviewed" and the Translations page work on the same
 * rows through the translation registry (entity type "store").
 */
import { Prisma, type Locale } from "@prisma/client";
import { DEFAULT_LOCALE, LOCALE_CODES, type LocaleCode } from "@/config/site";
import { AdminAccessError, isAdmin, type StaffUser } from "@/lib/admin/access";
import { isEmptyDiff, translationDiff, writeAdminLog } from "@/lib/admin/audit";
import { statusesOf, type TranslationRowState, type TranslationStatus } from "@/lib/admin/translatable";
import { fromDbLocale, toDbLocale } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";
import type { StoreNameFormOutput } from "@/lib/validation/settings";

/** Id of the StoreProfile row created by the first save on an empty table (the seed's row may have another id). */
const STORE_PROFILE_ID = 1;

export interface StoreProfileLocaleState {
  exists: boolean;
  needsReview: boolean;
  values: { storeName: string };
}

export interface StoreProfileEditorData {
  /** Id of the singleton, null while no row exists (machine translation needs a saved row). */
  id: number | null;
  translations: Record<LocaleCode, StoreProfileLocaleState>;
  statuses: Record<LocaleCode, TranslationStatus>;
}

export interface SaveStoreProfileResult {
  id: number;
  /** The singleton row was created by this save. */
  created: boolean;
  /** Locales whose row was created, changed or deleted. */
  changed: LocaleCode[];
}

type Row = { id: number; locale: Locale; needsReview: boolean; storeName: string };

function assertAdmin(user: StaffUser, what: string): void {
  if (!isAdmin(user)) throw new AdminAccessError("forbidden", `seller account ${user.id} tried to ${what}`);
}

const rowSelect = { id: true, locale: true, needsReview: true, storeName: true } as const;

function editorDataOf(id: number | null, rows: readonly Row[]): StoreProfileEditorData {
  const byLocale = new Map(rows.map((row) => [fromDbLocale(row.locale), row]));
  const translations = {} as Record<LocaleCode, StoreProfileLocaleState>;
  const states: Partial<Record<LocaleCode, TranslationRowState>> = {};
  for (const code of LOCALE_CODES) {
    const row = byLocale.get(code);
    translations[code] = row
      ? { exists: true, needsReview: row.needsReview, values: { storeName: row.storeName } }
      : { exists: false, needsReview: false, values: { storeName: "" } };
    if (row) states[code] = { needsReview: row.needsReview, values: { storeName: row.storeName } };
  }
  return { id, translations, statuses: statusesOf("store", states) };
}

/** The editor state of the store name (uncached: the form must start from what is stored now). */
export async function getStoreProfileEditor(user: StaffUser): Promise<StoreProfileEditorData> {
  assertAdmin(user, "read the store profile");
  const profile = await prisma.storeProfile.findFirst({ orderBy: { id: "asc" }, select: { id: true, translations: { select: rowSelect } } });
  return editorDataOf(profile?.id ?? null, profile?.translations ?? []);
}

/**
 * Saves the store name of every locale in one transaction (see the save rule in the
 * file header) and writes one AdminLog entry (entity "storeProfile") with the per-locale
 * diff of translationDiff ({ de: { storeName } }; a created row has before.de = null, a
 * removed one after.de = null). A save without changes writes nothing.
 */
export async function saveStoreProfile(user: StaffUser, values: StoreNameFormOutput): Promise<SaveStoreProfileResult> {
  assertAdmin(user, "change the store name");
  const run = () => prisma.$transaction(async (tx) => {
    let profile = await tx.storeProfile.findFirst({ orderBy: { id: "asc" }, select: { id: true } });
    const created = profile === null;
    // An empty table gets the singleton at a fixed id, so two concurrent first saves cannot create two.
    if (!profile) profile = await tx.storeProfile.create({ data: { id: STORE_PROFILE_ID }, select: { id: true } });
    const profileId = profile.id;
    // Serialise concurrent saves of the singleton (the row lock is held until commit).
    await tx.$queryRaw`SELECT id FROM \`StoreProfile\` WHERE id = ${profileId} FOR UPDATE`;
    const rows = await tx.storeProfileTranslation.findMany({ where: { storeProfileId: profileId }, select: rowSelect });
    const saved = new Map(rows.map((row) => [fromDbLocale(row.locale), row]));

    const before: Partial<Record<LocaleCode, { storeName: string } | null>> = {};
    const after: Partial<Record<LocaleCode, { storeName: string } | null>> = {};
    const changed: LocaleCode[] = [];
    for (const code of LOCALE_CODES) {
      const next = values.translations[code].storeName;
      const row = saved.get(code);
      before[code] = row ? { storeName: row.storeName } : null;
      after[code] = before[code];
      if (next === "") {
        // The schema requires English; other locales without a name have no row.
        if (row && code !== DEFAULT_LOCALE) {
          await tx.storeProfileTranslation.delete({ where: { id: row.id } });
          after[code] = null;
          changed.push(code);
        }
        continue;
      }
      if (!row) {
        await tx.storeProfileTranslation.create({ data: { storeProfileId: profileId, locale: toDbLocale(code), needsReview: false, storeName: next } });
        after[code] = { storeName: next };
        changed.push(code);
        continue;
      }
      if (row.storeName !== next) {
        await tx.storeProfileTranslation.update({ where: { id: row.id }, data: { storeName: next, needsReview: false } });
        after[code] = { storeName: next };
        changed.push(code);
      }
    }

    if (changed.length > 0) {
      await tx.storeProfile.update({ where: { id: profileId }, data: { updatedAt: new Date() } });
    }
    const diff = translationDiff(before, after);
    if (!isEmptyDiff(diff)) {
      await writeAdminLog(tx, user, {
        action: created ? "storeProfile.create" : "storeProfile.update",
        entity: "storeProfile",
        entityId: profileId,
        before: created ? null : diff.before,
        after: diff.after,
      });
    }
    return { id: profileId, created, changed };
  });
  try {
    return await run();
  } catch (error) {
    // The other first save created the row meanwhile: save again, now as an update.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return run();
    throw error;
  }
}
