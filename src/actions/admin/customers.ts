"use server";

/**
 * Admin customer actions (ADMIN only; a SELLER gets `forbidden` before anything is looked up).
 *
 *   setCustomerBlockedAction({ id, blocked })          → block / unblock (not yourself, never the last active admin)
 *   changeCustomerRoleAction({ id, role, sellerId? })  → CUSTOMER | SELLER (needs sellerId) | ADMIN
 *
 * Refusals: `invalid_state` with `reason: "self" | "last_admin"`, `validation`
 * with `fieldErrors.sellerId` (admin.customers.errors.*), `not_found`.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { USER_ROLES } from "@/components/admin/customers/table-config";
import { formError } from "@/components/admin/form/schema";
import { requireAdminAction, runAdminAction, validationFailure, type AdminActionFailure } from "@/lib/admin/access";
import { changeCustomerRole, setCustomerBlocked, type CustomerChangeResult } from "@/lib/admin/customers";

const idSchema = z.number({ error: formError("invalid") }).int().positive().max(2_147_483_647);

const blockSchema = z.object({ id: idSchema, blocked: z.boolean() });

const roleSchema = z.object({
  id: idSchema,
  role: z.enum(USER_ROLES),
  sellerId: idSchema.nullable().optional(),
});

export type CustomerActionResult = CustomerChangeResult | AdminActionFailure;

export async function setCustomerBlockedAction(input: unknown): Promise<CustomerActionResult> {
  return runAdminAction(async () => {
    const actor = await requireAdminAction();
    const parsed = blockSchema.safeParse(input);
    if (!parsed.success) return validationFailure(parsed.error);
    const result = await setCustomerBlocked(actor, parsed.data);
    if (result.ok && result.changed) revalidatePath("/[locale]/admin/customers", "layout");
    return result;
  });
}

export async function changeCustomerRoleAction(input: unknown): Promise<CustomerActionResult> {
  return runAdminAction(async () => {
    const actor = await requireAdminAction();
    const parsed = roleSchema.safeParse(input);
    if (!parsed.success) return validationFailure(parsed.error);
    const result = await changeCustomerRole(actor, parsed.data);
    if (result.ok && result.changed) revalidatePath("/[locale]/admin/customers", "layout");
    return result;
  });
}
