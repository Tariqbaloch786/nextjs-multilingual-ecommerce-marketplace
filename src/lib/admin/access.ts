/**
 * Admin access control (server only). Every admin page, route handler and
 * server action starts with one of these guards, and every admin query
 * applies the seller scope helpers below. The UI hides what a role may not
 * use, but only these checks enforce it.
 *
 * Who may do what:
 *   ADMIN  → everything.
 *   SELLER → dashboard (scoped), their own products (+ variants, images,
 *            translations), orders that contain at least one of their items
 *            (only their lines are shown), reviews and questions on their
 *            products, translations of their products / product images.
 *            A SELLER whose account is not linked to a seller (User.sellerId
 *            null) passes the staff guards but every scope matches nothing.
 *   others → no access. Blocked users count as signed out (getSessionUser).
 *
 * Pages (server components):
 *   const user = await requireStaffPage(locale, "/admin/products");   // signed out → /login?next, customer → 404
 *   const user = await requireAdminPage(locale, "/admin/settings");   // also SELLER → 404
 * Each page must call its guard itself: Next.js renders the layout and the
 * page in parallel, so the admin layout's check does not protect page data.
 *
 * Server actions ("use server", Zod-parsed input, typed results):
 *   export async function archiveProduct(input: unknown): Promise<AdminActionResult> {
 *     return runAdminAction(async () => {
 *       const user = await requireStaffAction();                     // throws AdminAccessError
 *       const parsed = schema.safeParse(input);
 *       if (!parsed.success) return validationFailure(parsed.error);
 *       await assertProductAccess(user, parsed.data.id);             // not_found / forbidden
 *       …
 *       return { ok: true };
 *     });
 *   }
 *
 * Scoped queries: combine the scope with other conditions through `AND` so a
 * filter on the same field never overwrites it:
 *   prisma.product.findMany({ where: { AND: [productScope(user), { isActive: true }] } })
 *   prisma.review.updateMany({ where: { AND: [{ id }, reviewScope(user)] }, data })  // count 0 → not_found
 *
 * The role and blocked flag are always re-read from the database (the JWT's
 * role is only used by the middleware), so a demoted or blocked user with an
 * old session is refused immediately.
 */
import type { Prisma } from "@prisma/client";
import { notFound } from "next/navigation";
import type { LocaleCode } from "@/config/site";
import { redirect } from "@/i18n/navigation";
import type { AdminActionFailure } from "@/lib/admin/action-result";
import { isStaffRole, type StaffRole } from "@/lib/admin/roles";
import { AuthRequiredError, getSessionUser, type SessionUser } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";

export { STAFF_ROLES, isStaffRole, type StaffRole } from "@/lib/admin/roles";
export {
  ADMIN_ACTION_ERRORS,
  ROOT_FIELD_ERROR,
  isAdminActionError,
  validationFailure,
  type AdminActionError,
  type AdminActionFailure,
  type AdminActionResult,
  type AdminFieldErrors,
} from "@/lib/admin/action-result";

/** A signed-in, not blocked ADMIN or SELLER, as loaded from the database for this request. */
export interface StaffUser {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: StaffRole;
  /** The seller a SELLER account manages; null for admins and for sellers not linked yet. */
  sellerId: number | null;
  preferredLocale: LocaleCode | null;
}

/** Codes an AdminAccessError carries (a subset of AdminActionError). */
export type AdminAccessErrorCode = "auth_required" | "forbidden" | "not_found";

/**
 * Thrown by the action guards and the assert* helpers; runAdminAction turns
 * it into `{ ok: false, error: code }`. The message is for server logs only.
 */
export class AdminAccessError extends Error {
  readonly code: AdminAccessErrorCode;

  constructor(code: AdminAccessErrorCode, message?: string) {
    super(message ?? code);
    this.name = "AdminAccessError";
    this.code = code;
  }
}

export const isAdmin = (user: StaffUser): boolean => user.role === "ADMIN";

/** A SELLER account that is not linked to a seller yet: it passes the guards but sees no rows. */
export const isUnlinkedSeller = (user: StaffUser): boolean => user.role === "SELLER" && user.sellerId === null;

function toStaffUser(user: SessionUser): StaffUser | null {
  if (!isStaffRole(user.role)) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    // Only sellers are scoped; an admin with a sellerId (data leftover) still sees everything.
    sellerId: user.role === "SELLER" ? user.sellerId : null,
    preferredLocale: user.preferredLocale,
  };
}

/**
 * The signed-in staff user (role re-checked in the database; blocked and
 * deleted users are null), or null for visitors and customers. Uses the
 * per-request cache of getSessionUser.
 */
export async function getStaffUser(): Promise<StaffUser | null> {
  const user = await getSessionUser();
  return user ? toStaffUser(user) : null;
}

/**
 * Guard for admin pages and layouts. Signed out (or blocked) → redirect to
 * /{locale}/login?next=<path>; signed in without a staff role → notFound().
 * `path` is the page path without the locale prefix, e.g. "/admin/orders/2026-000001"
 * (add the query string when the page should come back to it after login).
 */
export async function requireStaffPage(locale: LocaleCode, path: string): Promise<StaffUser> {
  const user = await getSessionUser();
  if (!user) return redirect({ href: `/login?next=${encodeURIComponent(path)}`, locale });
  const staff = toStaffUser(user);
  if (!staff) notFound();
  return staff;
}

/** requireStaffPage, and a SELLER gets notFound() too (admin-only sections). */
export async function requireAdminPage(locale: LocaleCode, path: string): Promise<StaffUser> {
  const staff = await requireStaffPage(locale, path);
  if (!isAdmin(staff)) notFound();
  return staff;
}

/**
 * Guard for server actions and route handlers: the staff user, or throws
 * AdminAccessError("auth_required") when signed out / blocked and
 * AdminAccessError("forbidden") for other roles.
 */
export async function requireStaffAction(): Promise<StaffUser> {
  const user = await getSessionUser();
  if (!user) throw new AdminAccessError("auth_required");
  const staff = toStaffUser(user);
  if (!staff) throw new AdminAccessError("forbidden", `user ${user.id} (${user.role}) is not staff`);
  return staff;
}

/** requireStaffAction, and a SELLER gets AdminAccessError("forbidden") too. */
export async function requireAdminAction(): Promise<StaffUser> {
  const staff = await requireStaffAction();
  if (!isAdmin(staff)) throw new AdminAccessError("forbidden", `seller account ${staff.id} called an admin-only action`);
  return staff;
}

/**
 * Runs an action body and maps access failures to typed results:
 * AdminAccessError → `{ ok: false, error: code }`, AuthRequiredError →
 * `{ ok: false, error: "auth_required" }`. Everything else (including Next.js
 * redirect / notFound signals) is re-thrown. Forbidden attempts are logged.
 */
export async function runAdminAction<T>(fn: () => Promise<T>): Promise<T | AdminActionFailure<AdminAccessErrorCode>> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof AdminAccessError) {
      if (error.code === "forbidden") console.warn(`[admin] forbidden: ${error.message}`);
      return { ok: false, error: error.code };
    }
    if (error instanceof AuthRequiredError) return { ok: false, error: "auth_required" };
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Seller scope. Admins get `{}` (no restriction). A seller is limited to rows
// of their own seller; an unlinked seller to nothing (`sellerId IN ()`).
// ---------------------------------------------------------------------------

/** Products the user may read and change. */
export function productScope(user: StaffUser): Prisma.ProductWhereInput {
  if (isAdmin(user)) return {};
  return { sellerId: user.sellerId ?? { in: [] } };
}

/**
 * Rows that belong to a product (ProductImage, ProductVariant,
 * ProductTranslation, ProductAttribute, ProductImageTranslation via `image`
 * → use `{ image: productRelationScope(user) }`): `{ product: productScope }`.
 */
export function productRelationScope(user: StaffUser): { product?: Prisma.ProductWhereInput } {
  return isAdmin(user) ? {} : { product: productScope(user) };
}

/** Orders that contain at least one item of the seller (all orders for admins). */
export function orderScope(user: StaffUser): Prisma.OrderWhereInput {
  return isAdmin(user) ? {} : { items: { some: { product: productScope(user) } } };
}

/** Order lines the user may see: only the seller's own lines (all for admins). */
export function orderItemScope(user: StaffUser): Prisma.OrderItemWhereInput {
  return isAdmin(user) ? {} : { product: productScope(user) };
}

/** Reviews on the seller's products (all for admins). */
export function reviewScope(user: StaffUser): Prisma.ReviewWhereInput {
  return isAdmin(user) ? {} : { product: productScope(user) };
}

/** Questions on the seller's products (all for admins). */
export function questionScope(user: StaffUser): Prisma.QuestionWhereInput {
  return isAdmin(user) ? {} : { product: productScope(user) };
}

const isRowId = (id: number): boolean => Number.isSafeInteger(id) && id > 0;

/**
 * Resolves when the user may change product `productId`. Throws
 * AdminAccessError("not_found") when the product does not exist and
 * AdminAccessError("forbidden") when it belongs to another seller (or the
 * seller account is not linked).
 */
export async function assertProductAccess(user: StaffUser, productId: number): Promise<void> {
  if (!isRowId(productId)) throw new AdminAccessError("not_found", `invalid product id ${productId}`);
  const product = await prisma.product.findUnique({ where: { id: productId }, select: { sellerId: true } });
  if (!product) throw new AdminAccessError("not_found", `product ${productId} does not exist`);
  if (isAdmin(user)) return;
  if (user.sellerId === null || product.sellerId !== user.sellerId) {
    throw new AdminAccessError("forbidden", `user ${user.id} (seller ${user.sellerId ?? "none"}) → product ${productId} of seller ${product.sellerId}`);
  }
}

/**
 * assertProductAccess for a batch (bulk actions): every id must exist
 * ("not_found" otherwise) and be in the user's scope ("forbidden" otherwise).
 * Duplicates are ignored; an empty list resolves.
 */
export async function assertProductsAccess(user: StaffUser, productIds: readonly number[]): Promise<void> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return;
  if (!ids.every(isRowId)) throw new AdminAccessError("not_found", "invalid product id in batch");
  const products = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, sellerId: true } });
  if (products.length !== ids.length) throw new AdminAccessError("not_found", "a product in the batch does not exist");
  if (isAdmin(user)) return;
  const foreign = products.filter((product) => user.sellerId === null || product.sellerId !== user.sellerId);
  if (foreign.length > 0) {
    throw new AdminAccessError("forbidden", `user ${user.id} (seller ${user.sellerId ?? "none"}) → products ${foreign.map((p) => p.id).join(",")}`);
  }
}
