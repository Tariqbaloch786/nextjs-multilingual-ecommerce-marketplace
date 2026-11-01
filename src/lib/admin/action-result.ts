/**
 * Result shapes shared by every admin server action (client-safe: no server imports).
 *
 *   export async function saveBrand(input: unknown): Promise<AdminActionResult<{ id: number }>> {
 *     return runAdminAction(async () => {
 *       const user = await requireAdminAction();           // src/lib/admin/access.ts
 *       const parsed = brandSchema.safeParse(input);
 *       if (!parsed.success) return validationFailure(parsed.error);
 *       …
 *       return { ok: true, id };
 *     });
 *   }
 *
 * Client components translate `error` with `admin.common.errors.<error>`
 * (see `useAdminToast()` in src/components/admin/shell/admin-toast.ts; the UI
 * kit's mirror `admin.common.errors.<error>` has the same codes)
 * and `fieldErrors` values with `t(value)`: they are i18n KEYS from the Zod
 * schema messages (e.g. "admin.form.errors.required"), never English text.
 */
import type { ZodError } from "zod";

/** Every error code an admin action may return, in a stable order. */
export const ADMIN_ACTION_ERRORS = [
  "auth_required",
  "forbidden",
  "validation",
  "not_found",
  "conflict",
  "in_use",
  "invalid_state",
  "unknown",
] as const;

/**
 * - `auth_required`: signed out, session expired, or the account is blocked
 * - `forbidden`: signed in but the role / seller scope does not allow it
 * - `validation`: the input failed the Zod schema (see `fieldErrors`)
 * - `not_found`: the row does not exist (or is outside the caller's scope for list-style lookups)
 * - `conflict`: a unique value is taken (slug, code, sku …) or the row changed meanwhile
 * - `in_use`: the row is referenced and cannot be deleted
 * - `invalid_state`: the action is not allowed in the row's current state (e.g. status transition)
 * - `unknown`: anything else (logged on the server)
 */
export type AdminActionError = (typeof ADMIN_ACTION_ERRORS)[number];

/** Field path (dot-joined Zod path, e.g. "translations.de.name") → i18n key of its first issue. */
export type AdminFieldErrors = Record<string, string>;

/** Path used for issues on the input as a whole (Zod path `[]`, e.g. refinements on the object). */
export const ROOT_FIELD_ERROR = "_root";

export interface AdminActionFailure<E extends AdminActionError = AdminActionError> {
  ok: false;
  error: E;
  /** Only with `error: "validation"`. */
  fieldErrors?: AdminFieldErrors;
}

/** `{ ok: true, ...T } | { ok: false, error, fieldErrors? }`. */
export type AdminActionResult<T extends object = object> = ({ ok: true } & T) | AdminActionFailure;

export function isAdminActionError(value: unknown): value is AdminActionError {
  return typeof value === "string" && (ADMIN_ACTION_ERRORS as readonly string[]).includes(value);
}

/**
 * `{ ok: false, error: "validation", fieldErrors }` from a failed `safeParse`.
 * Keeps the first issue per path; messages are passed through unchanged, so
 * schemas must use i18n keys as messages (`z.string().min(1, "admin.form.errors.required")`).
 */
export function validationFailure(error: ZodError): AdminActionFailure<"validation"> {
  const fieldErrors: AdminFieldErrors = {};
  for (const issue of error.issues) {
    const path = issue.path.length > 0 ? issue.path.map((part) => String(part)).join(".") : ROOT_FIELD_ERROR;
    if (!(path in fieldErrors)) fieldErrors[path] = issue.message;
  }
  return { ok: false, error: "validation", fieldErrors };
}
