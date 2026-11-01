import type { Messages } from "next-intl";

/**
 * Namespaces that never reach the browser from the root layout:
 * - `admin`: only the admin layout (src/app/[locale]/admin/layout.tsx) adds it,
 *   so storefront pages do not ship the admin strings;
 * - `email`: rendered on the server only (src/lib/email, OTP emails).
 */
export const SERVER_ONLY_NAMESPACES = ["admin", "email"] as const;

type ServerOnlyNamespace = (typeof SERVER_ONLY_NAMESPACES)[number];

/** The message tree without the server-only namespaces (works whether or not they exist yet). */
export type ClientMessages = Omit<Messages, ServerOnlyNamespace & keyof Messages>;

/** Messages for the root `NextIntlClientProvider`: every namespace except `admin` and `email`. */
export function clientMessages(messages: Messages): ClientMessages {
  const result: Record<string, unknown> = {};
  for (const [namespace, value] of Object.entries(messages)) {
    if (!(SERVER_ONLY_NAMESPACES as readonly string[]).includes(namespace)) result[namespace] = value;
  }
  return result as ClientMessages;
}

/**
 * Messages for the admin layout's nested provider: the client namespaces plus
 * `admin` (a nested provider replaces the parent's messages, it does not merge).
 */
export function adminClientMessages(messages: Messages): ClientMessages & Pick<Messages, "admin" & keyof Messages> {
  const admin = (messages as Record<string, unknown>).admin;
  return { ...clientMessages(messages), ...(admin === undefined ? {} : { admin }) } as ClientMessages &
    Pick<Messages, "admin" & keyof Messages>;
}
