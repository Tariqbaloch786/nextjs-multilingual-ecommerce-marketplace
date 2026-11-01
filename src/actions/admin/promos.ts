"use server";

/**
 * Promo code actions — ADMIN only (sellers get `forbidden` before any lookup).
 *
 *   loadPromo({ id, locale })                → { promo }        one row (category path in `locale`)
 *   savePromo({ id?, values })               → { id, created }  code unique case-insensitively, stored upper-case
 *   setPromosActive({ ids, active })         → { updated }
 *   deletePromosAction({ ids })              → { deleted } | { ok: false, error: "in_use", inUse }
 *
 * Field errors are relative to the form ("code", "usageLimit", …) and their values are
 * admin.form.errors.* / admin.promos.errors.* keys. Every write is audited in
 * src/lib/admin/promos.ts. Promo codes are only read by the dynamic cart / checkout
 * (quotePromo): writes revalidate the checkout route, nothing ISR.
 */
import { z } from "zod";
import { idField, optionalIdField, parseAdminInput } from "@/components/admin/form/schema";
import { promoFormSchema } from "@/components/admin/promos/promo-schema";
import { LOCALE_CODES } from "@/config/site";
import { requireAdminAction, runAdminAction, type AdminActionFailure } from "@/lib/admin/access";
import { revalidateStorefront } from "@/lib/admin/revalidate";
import { deletePromos, getAdminPromo, savePromo as savePromoRow, setPromosActive as setActive, type AdminPromoRow } from "@/lib/admin/promos";

type Result<T extends object> = ({ ok: true } & T) | AdminActionFailure;

const validation = (fieldErrors: Record<string, string>): AdminActionFailure => ({ ok: false, error: "validation", fieldErrors });

const MAX_BATCH = 100;
const idsSchema = z.array(idField()).min(1).max(MAX_BATCH);

const loadSchema = z.object({ id: idField(), locale: z.enum(LOCALE_CODES) });

export async function loadPromo(input: unknown): Promise<Result<{ promo: AdminPromoRow }>> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(loadSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    const promo = await getAdminPromo(user, parsed.data.locale, parsed.data.id);
    if (!promo) return { ok: false as const, error: "not_found" as const };
    return { ok: true as const, promo };
  });
}

const saveSchema = z.object({ id: optionalIdField(), values: promoFormSchema });

export async function savePromo(input: unknown): Promise<Result<{ id: number; created: boolean }>> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(saveSchema, input);
    if (!parsed.ok) {
      // Field paths come back relative to the form ("code"), not to { values }.
      const fieldErrors: Record<string, string> = {};
      for (const [path, message] of Object.entries(parsed.fieldErrors)) fieldErrors[path.startsWith("values.") ? path.slice("values.".length) : path] = message;
      return validation(fieldErrors);
    }
    const result = await savePromoRow(user, parsed.data.id, parsed.data.values);
    if (!result.ok) return validation(result.fieldErrors);
    await revalidateStorefront({ checkout: true });
    return { ok: true as const, id: result.id, created: result.created };
  });
}

const activeSchema = z.object({ ids: idsSchema, active: z.boolean() });

export async function setPromosActive(input: unknown): Promise<Result<{ updated: number }>> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(activeSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    const result = await setActive(user, parsed.data.ids, parsed.data.active);
    await revalidateStorefront({ checkout: true });
    return { ok: true as const, ...result };
  });
}

const deleteSchema = z.object({ ids: idsSchema });

export type DeletePromosActionResult = Result<{ deleted: number }> | { ok: false; error: "in_use"; inUse: number };

export async function deletePromosAction(input: unknown): Promise<DeletePromosActionResult> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(deleteSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    const result = await deletePromos(user, parsed.data.ids);
    if (result.ok) await revalidateStorefront({ checkout: true });
    return result;
  });
}
