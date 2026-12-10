"use server";

/**
 * Admin translation actions (staff only; Zod-parsed input; typed results).
 *
 *   loadEntityTranslations({ type, id })                          → { entity }       every locale's values
 *   getTranslationStatusesAction({ type, id })                    → { statuses }     for TranslationTabs
 *   saveTranslation({ type, id, locale, fields, markReviewed? })  → UpdateTranslationResult
 *   translateEntityAction({ type, id, mode, locales? })           → TranslateEntityResult (mode: "missing" | "needsReview" | "all" | LocaleCode[];
 *                                                                   locales restricts the mode, e.g. missing + ["de"])
 *   markReviewedAction({ type, id, locales? })                    → { updated, statuses }
 *   bulkMarkReviewed({ keys, locales? })                          → { updated }       keys: "product:12", … (≤ 100)
 *   bulkTranslate({ keys, mode, locales? })                       → TranslateManyResult (≤ 50 keys)
 *   checkSlug({ kind, locale, slug, excludeId? })                 → { slug, valid, available, suggestion }
 *
 * Access: product / productImage entities are seller-scoped, everything else is ADMIN
 * only (src/lib/admin/translations.ts enforces it). Failures:
 *   { ok: false, error: AdminActionError, fieldErrors?, reason? }
 * where `reason` refines "unknown" / "invalid_state" for the UI:
 *   "translator"   the machine-translation provider failed (nothing was written)
 *   "rate_limited" too many machine-translation requests (per user, per minute)
 *   "no_source"    there is no complete English row to translate from
 * UI: translate `error` with admin.common.errors.<error>, a `reason` with
 * admin.translations.errors.<reason>, and fieldErrors values with t(value).
 * Every write is audited in src/lib/admin/translations.ts (translation.update / .translate /
 * .review); text changes revalidate the translated entity's storefront pages
 * (revalidateTranslations). Review flags are not shown on the storefront.
 */
import { z } from "zod";
import { parseAdminInput } from "@/components/admin/form/schema";
import { LOCALE_CODES, type LocaleCode } from "@/config/site";
import { requireStaffAction, runAdminAction, type AdminActionFailure, type StaffUser } from "@/lib/admin/access";
import { revalidateTranslations } from "@/lib/admin/revalidate";
import { parseEntityKey, TRANSLATABLE_TYPES, type TranslatableRef, type TranslationStatus } from "@/lib/admin/translatable";
import {
  assertTranslationAccess,
  ensureUniqueSlug,
  getEntityTranslationStatuses,
  getEntityTranslations,
  markReviewed,
  markReviewedMany,
  translateEntity,
  translateMany,
  TranslationError,
  updateTranslation,
  type EntityTranslations,
  type TranslateEntityResult,
  type TranslateManyResult,
  type UpdateTranslationResult,
} from "@/lib/admin/translations";
import { consumeRateLimit } from "@/lib/rate-limit";
import { isValidSlug, normalizeSlugInput } from "@/lib/slugify";

export type TranslationFailureReason = "translator" | "rate_limited" | "no_source";

export type TranslationActionFailure = AdminActionFailure & { reason?: TranslationFailureReason };

/** `{ ok: true, ...T }` or a failure (see the file header). */
export type TranslationActionResult<T extends object = object> = ({ ok: true } & T) | TranslationActionFailure;

/** Machine-translation budget per staff user (in-memory, per process). */
const TRANSLATE_LIMIT = { limit: 120, windowMs: 60_000 };
const BULK_TRANSLATE_LIMIT = { limit: 10, windowMs: 60_000 };

const MAX_BULK_REVIEW = 100;
const MAX_BULK_TRANSLATE = 50;

const typeSchema = z.enum(TRANSLATABLE_TYPES);
const localeSchema = z.enum(LOCALE_CODES);
const idSchema = z.number().int().min(1).max(2_147_483_647);
const modeSchema = z.union([z.enum(["missing", "needsReview", "all"]), z.array(localeSchema).min(1).max(LOCALE_CODES.length)]);
const keysSchema = (max: number) => z.array(z.string().max(48)).min(1).max(max);
const refSchema = z.object({ type: typeSchema, id: idSchema });

function failureOf(error: TranslationError): TranslationActionFailure {
  switch (error.code) {
    case "validation":
      return { ok: false, error: "validation", fieldErrors: error.fieldErrors };
    case "conflict":
      return { ok: false, error: "conflict", fieldErrors: error.fieldErrors };
    case "invalid_state":
      return { ok: false, error: "invalid_state", reason: "no_source" };
    case "translator_failed":
      return { ok: false, error: "unknown", reason: "translator" };
  }
}

/** Staff guard + access-error mapping + TranslationError mapping. */
async function run<T extends object>(fn: (user: StaffUser) => Promise<TranslationActionResult<T>>): Promise<TranslationActionResult<T>> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    try {
      return await fn(user);
    } catch (error) {
      if (error instanceof TranslationError) {
        if (error.code === "translator_failed") console.error(`[admin/translations] ${error.message}`);
        return failureOf(error);
      }
      throw error;
    }
  });
}

function refsOf(keys: readonly string[]): TranslatableRef[] | null {
  const refs: TranslatableRef[] = [];
  for (const key of keys) {
    const ref = parseEntityKey(key);
    if (!ref) return null;
    refs.push(ref);
  }
  return refs;
}

const invalidKeys: TranslationActionFailure = { ok: false, error: "validation", fieldErrors: { keys: "admin.form.errors.invalid" } };
const rateLimited: TranslationActionFailure = { ok: false, error: "invalid_state", reason: "rate_limited" };

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** Every locale's values and status of one entity (for the inline editor). */
export async function loadEntityTranslations(input: unknown): Promise<TranslationActionResult<{ entity: EntityTranslations }>> {
  return run<{ entity: EntityTranslations }>(async (user) => {
    const parsed = parseAdminInput(refSchema, input);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    const entity = await getEntityTranslations(user, parsed.data.type, parsed.data.id);
    return { ok: true, entity };
  });
}

/** Locale → status of one entity (TranslationTabs dots). */
export async function getTranslationStatusesAction(
  input: unknown,
): Promise<TranslationActionResult<{ statuses: Record<LocaleCode, TranslationStatus> }>> {
  return run<{ statuses: Record<LocaleCode, TranslationStatus> }>(async (user) => {
    const parsed = parseAdminInput(refSchema, input);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    await assertTranslationAccess(user, parsed.data.type, [parsed.data.id]);
    return { ok: true, statuses: await getEntityTranslationStatuses(parsed.data.type, parsed.data.id) };
  });
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

const saveSchema = refSchema.extend({
  locale: localeSchema,
  fields: z.record(z.string().max(64), z.string().max(20_000).nullable()).refine((fields) => Object.keys(fields).length <= 16),
  markReviewed: z.boolean().optional(),
});

/** Inline edit of one locale (see updateTranslation for the rules). */
export async function saveTranslation(input: unknown): Promise<TranslationActionResult<UpdateTranslationResult>> {
  return run<UpdateTranslationResult>(async (user) => {
    const parsed = parseAdminInput(saveSchema, input);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    const { type, id, locale, fields, markReviewed: reviewed } = parsed.data;
    const result = await updateTranslation(user, type, id, locale, fields, { markReviewed: reviewed });
    await revalidateTranslations([{ type, id }]);
    return { ok: true, ...result };
  });
}

const localesSchema = z.array(localeSchema).max(LOCALE_CODES.length).optional();
const translateSchema = refSchema.extend({ mode: modeSchema, locales: localesSchema });

/** Machine-translates one entity from English (rows saved with needsReview = true). */
export async function translateEntityAction(input: unknown): Promise<TranslationActionResult<TranslateEntityResult>> {
  return run<TranslateEntityResult>(async (user) => {
    const parsed = parseAdminInput(translateSchema, input);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    if (!(await consumeRateLimit(`admin-translate:${user.id}`, TRANSLATE_LIMIT)).allowed) return rateLimited;
    const result = await translateEntity(user, parsed.data.type, parsed.data.id, parsed.data.mode, { locales: parsed.data.locales });
    if (result.translated.length > 0) await revalidateTranslations([{ type: parsed.data.type, id: parsed.data.id }]);
    return { ok: true, ...result };
  });
}

const reviewSchema = refSchema.extend({ locales: localesSchema });

/** needsReview = false for the entity's rows (all locales, or `locales`). */
export async function markReviewedAction(
  input: unknown,
): Promise<TranslationActionResult<{ updated: number; statuses: Record<LocaleCode, TranslationStatus> }>> {
  return run<{ updated: number; statuses: Record<LocaleCode, TranslationStatus> }>(async (user) => {
    const parsed = parseAdminInput(reviewSchema, input);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    const result = await markReviewed(user, parsed.data.type, parsed.data.id, parsed.data.locales);
    return { ok: true, ...result };
  });
}

const bulkReviewSchema = z.object({
  keys: keysSchema(MAX_BULK_REVIEW),
  locales: localesSchema,
});

/** Bulk "Mark reviewed" for list rows ("product:12", …). One forbidden key refuses the batch. */
export async function bulkMarkReviewed(input: unknown): Promise<TranslationActionResult<{ updated: number }>> {
  return run<{ updated: number }>(async (user) => {
    const parsed = parseAdminInput(bulkReviewSchema, input);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    const refs = refsOf(parsed.data.keys);
    if (!refs) return invalidKeys;
    const result = await markReviewedMany(user, refs, parsed.data.locales);
    return { ok: true, ...result };
  });
}

const bulkTranslateSchema = z.object({ keys: keysSchema(MAX_BULK_TRANSLATE), mode: modeSchema, locales: localesSchema });

/** Bulk "Translate missing" (or another mode) for list rows. One forbidden key refuses the batch. */
export async function bulkTranslate(input: unknown): Promise<TranslationActionResult<TranslateManyResult>> {
  return run<TranslateManyResult>(async (user) => {
    const parsed = parseAdminInput(bulkTranslateSchema, input);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    const refs = refsOf(parsed.data.keys);
    if (!refs) return invalidKeys;
    if (!(await consumeRateLimit(`admin-translate-bulk:${user.id}`, BULK_TRANSLATE_LIMIT)).allowed) return rateLimited;
    const result = await translateMany(user, refs, parsed.data.mode, { locales: parsed.data.locales });
    if (result.rows > 0) await revalidateTranslations(refs);
    return { ok: true, ...result };
  });
}

// ---------------------------------------------------------------------------
// Slugs
// ---------------------------------------------------------------------------

const checkSlugSchema = z.object({
  kind: z.enum(["product", "category"]),
  locale: localeSchema,
  /** A slug or any text (it is normalised with the locale's slugify rules). */
  slug: z.string().max(500),
  /** The product / category being edited (its own rows are not collisions). */
  excludeId: idSchema.nullable().optional(),
});

/**
 * Normalises `slug` for `locale` and checks it against the other products / categories:
 * `slug` = normalised value, `valid` = well-formed, `available` = free, `suggestion` =
 * the first free variant ("dress-2"). Products: staff with access to `excludeId`;
 * categories: ADMIN only.
 */
export async function checkSlug(
  input: unknown,
): Promise<TranslationActionResult<{ slug: string; valid: boolean; available: boolean; suggestion: string }>> {
  return run<{ slug: string; valid: boolean; available: boolean; suggestion: string }>(async (user) => {
    const parsed = parseAdminInput(checkSlugSchema, input);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    const { kind, locale, slug, excludeId } = parsed.data;
    if (excludeId) await assertTranslationAccess(user, kind, [excludeId]);
    else await assertTranslationAccess(user, kind, []);
    const normalized = await normalizeSlugInput(slug, locale);
    if (!isValidSlug(normalized)) return { ok: true, slug: normalized, valid: false, available: false, suggestion: "" };
    const suggestion = await ensureUniqueSlug(kind, locale, normalized, excludeId ?? null);
    return { ok: true, slug: normalized, valid: true, available: suggestion === normalized, suggestion };
  });
}
