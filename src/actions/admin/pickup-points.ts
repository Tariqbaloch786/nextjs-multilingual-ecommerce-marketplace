"use server";

/**
 * Pickup point actions — ADMIN only (sellers get `forbidden` before any lookup).
 *
 *   loadPickupPointEditor({ id })                → { point }  every locale's values + statuses
 *   savePickupPoint({ id?, values })             → { id, created }  (translation save rule in src/lib/admin/pickup-points.ts)
 *   setPickupPointsActive({ ids, active })       → { updated }
 *   deletePickupPointsAction({ ids })            → { deleted } | { ok: false, error: "in_use", inUse }
 *
 * Every write is audited in src/lib/admin/pickup-points.ts and revalidates the checkout
 * (the only storefront page that lists pickup points; it shows active points only).
 */
import { z } from "zod";
import { idField, optionalIdField, parseAdminInput } from "@/components/admin/form/schema";
import { pickupPointFormSchema } from "@/components/admin/pickup/pickup-schema";
import { requireAdminAction, runAdminAction, type AdminActionFailure } from "@/lib/admin/access";
import { revalidateStorefront } from "@/lib/admin/revalidate";
import {
  deletePickupPoints,
  getPickupPointEditor,
  savePickupPoint as savePickupPointRow,
  setPickupPointsActive as setActive,
  type PickupPointEditorData,
} from "@/lib/admin/pickup-points";

type Result<T extends object> = ({ ok: true } & T) | AdminActionFailure;

const validation = (fieldErrors: Record<string, string>): AdminActionFailure => ({ ok: false, error: "validation", fieldErrors });

const MAX_BATCH = 100;
const idsSchema = z.array(idField()).min(1).max(MAX_BATCH);

const loadSchema = z.object({ id: idField() });

export async function loadPickupPointEditor(input: unknown): Promise<Result<{ point: PickupPointEditorData }>> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(loadSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    const point = await getPickupPointEditor(user, parsed.data.id);
    if (!point) return { ok: false as const, error: "not_found" as const };
    return { ok: true as const, point };
  });
}

const saveSchema = z.object({ id: optionalIdField(), values: pickupPointFormSchema });

export async function savePickupPoint(input: unknown): Promise<Result<{ id: number; created: boolean }>> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(saveSchema, input);
    if (!parsed.ok) {
      // Field paths come back relative to the form ("translations.de.name"), not to { values }.
      const fieldErrors: Record<string, string> = {};
      for (const [path, message] of Object.entries(parsed.fieldErrors)) fieldErrors[path.startsWith("values.") ? path.slice("values.".length) : path] = message;
      return validation(fieldErrors);
    }
    const result = await savePickupPointRow(user, parsed.data.id, parsed.data.values);
    await revalidateStorefront({ checkout: true });
    return { ok: true as const, ...result };
  });
}

const activeSchema = z.object({ ids: idsSchema, active: z.boolean() });

export async function setPickupPointsActive(input: unknown): Promise<Result<{ updated: number }>> {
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

export type DeletePickupPointsActionResult = Result<{ deleted: number }> | { ok: false; error: "in_use"; inUse: number };

export async function deletePickupPointsAction(input: unknown): Promise<DeletePickupPointsActionResult> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(deleteSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    const result = await deletePickupPoints(user, parsed.data.ids);
    if (result.ok) await revalidateStorefront({ checkout: true });
    return result;
  });
}
