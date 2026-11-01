"use server";

/**
 * Admin order actions (ADMIN only; a SELLER gets `forbidden` before anything is looked up).
 *
 *   changeOrderStatusAction({ number, from, to }) → one status step (src/lib/admin/orders.ts), then the
 *                                                  status email after the response (store setting statusEmails;
 *                                                  not when a Stripe payment was found paid — paidByCard); a cancellation
 *                                                  refunds a paid card order first and refreshes the storefront pages of
 *                                                  its products (stock and sold counts changed)
 *   saveOrderNoteAction({ number, note, previous }) → the staff-only internal note
 * Both write their audit entries in src/lib/admin/orders.ts (same transaction as the change).
 */
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { changeOrderStatusSchema, saveOrderNoteSchema } from "@/components/admin/orders/order-rules";
import { requireAdminAction, runAdminAction, validationFailure, type AdminActionFailure } from "@/lib/admin/access";
import { changeOrderStatus, updateOrderNote, type ChangeOrderStatusResult, type UpdateOrderNoteResult } from "@/lib/admin/orders";
import { revalidateStorefront } from "@/lib/admin/revalidate";
import { sendOrderStatusEmail } from "@/lib/email/order-status";
import { getStoreSettings } from "@/lib/settings";

export type ChangeOrderStatusActionResult =
  | (Extract<ChangeOrderStatusResult, { ok: true }> & { emailQueued: boolean })
  | Exclude<ChangeOrderStatusResult, { ok: true }>
  | AdminActionFailure;

/** Runs `task` after the response is sent (Next `after`), or right away outside a request (scripts). */
function afterResponse(task: () => Promise<unknown>): void {
  try {
    after(task);
  } catch {
    void task();
  }
}

export async function changeOrderStatusAction(input: unknown): Promise<ChangeOrderStatusActionResult> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = changeOrderStatusSchema.safeParse(input);
    if (!parsed.success) return validationFailure(parsed.error);
    const result = await changeOrderStatus(user, parsed.data);
    if (!result.ok) return result;

    // Read the setting inside the request; the email itself goes out after the response.
    // A Stripe payment found paid already sent the order confirmation (no second "payment received" email).
    const settings = await getStoreSettings();
    const emailQueued = settings.statusEmails && !result.paidByCard;
    if (emailQueued) afterResponse(() => sendOrderStatusEmail(result.orderId, result.status, { settings }));

    revalidatePath("/[locale]/admin/orders", "layout");
    // A cancellation gave stock (and sold counts) back: refresh those products' storefront pages, listings and the home page.
    if (result.stockRestored && result.productIds.length > 0) await revalidateStorefront({ products: result.productIds });
    return { ...result, emailQueued };
  });
}

export async function saveOrderNoteAction(input: unknown): Promise<UpdateOrderNoteResult | AdminActionFailure> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = saveOrderNoteSchema.safeParse(input);
    if (!parsed.success) return validationFailure(parsed.error);
    const result = await updateOrderNote(user, parsed.data);
    if (result.ok) revalidatePath("/[locale]/admin/orders", "layout");
    return result;
  });
}
