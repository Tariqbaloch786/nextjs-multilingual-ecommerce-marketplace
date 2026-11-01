/**
 * Client-safe mirror of the admin action error codes (the server type lives
 * in src/lib/admin/access.ts as `AdminActionError`). Each code has a message
 * under `admin.common.errors.<code>`.
 */
export const ADMIN_ACTION_ERROR_CODES = ["auth_required", "forbidden", "validation", "not_found", "conflict", "in_use", "invalid_state", "unknown"] as const;
export type AdminActionErrorCode = (typeof ADMIN_ACTION_ERROR_CODES)[number];

export function isAdminActionErrorCode(value: unknown): value is AdminActionErrorCode {
  return typeof value === "string" && (ADMIN_ACTION_ERROR_CODES as readonly string[]).includes(value);
}

/** i18n key for an action error code (unknown codes → admin.common.errors.unknown). */
export function actionErrorKey(code: unknown): `admin.common.errors.${AdminActionErrorCode}` {
  return `admin.common.errors.${isAdminActionErrorCode(code) ? code : "unknown"}`;
}

/** The result shape every admin server action returns (data fields vary per action). */
export type AdminActionResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; error: AdminActionErrorCode | (string & {}); fieldErrors?: Record<string, string>; message?: string };
