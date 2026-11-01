/**
 * Transactional email (server only).
 *
 *   getEmailSender()          → SmtpEmailSender when SMTP_HOST is set, else ConsoleEmailSender
 *                               (logs + writes the HTML to <os tmp>/ecommerec-mail/).
 *   getEmailTranslator(code)  → next-intl translator + formatter for one locale, usable
 *                               anywhere on the server (actions, route handlers, scripts).
 *
 * The order confirmation lives in ./order-confirmation (sendOrderConfirmation).
 */
import { createFormatter, createTranslator } from "next-intl";
import type { Messages } from "next-intl";
import { DEFAULT_LOCALE, type LocaleCode } from "@/config/site";
import { smtpEnabled } from "@/lib/env";
import { ConsoleEmailSender } from "./console-sender";
import { SmtpEmailSender } from "./smtp-sender";

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Sender display name: the store name in the email's language (SMTP; default STORE_NAME). */
  fromName?: string;
}

export interface EmailSender {
  readonly name: "console" | "smtp";
  /** Delivers one message; rejects when the transport fails. */
  send(message: EmailMessage): Promise<void>;
}

let sender: EmailSender | null = null;

/**
 * The process-wide email sender: nodemailer SMTP when `smtpEnabled()`
 * (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_SECURE), otherwise
 * the console sender used on localhost.
 */
export function getEmailSender(): EmailSender {
  if (!sender) sender = smtpEnabled() ? new SmtpEmailSender() : new ConsoleEmailSender();
  return sender;
}

// ---------------------------------------------------------------------------
// Translations outside the request scope
// ---------------------------------------------------------------------------

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Static imports so bundlers include every locale file. */
const MESSAGE_LOADERS: Record<LocaleCode, () => Promise<{ default: unknown }>> = {
  en: () => import("../../../messages/en.json"),
  "pt-BR": () => import("../../../messages/pt-BR.json"),
  ru: () => import("../../../messages/ru.json"),
  bn: () => import("../../../messages/bn.json"),
  es: () => import("../../../messages/es.json"),
  "zh-CN": () => import("../../../messages/zh-CN.json"),
  de: () => import("../../../messages/de.json"),
  fr: () => import("../../../messages/fr.json"),
};

/** Deep-merges `override` onto `base`; only string leaves present in `override` replace base values. */
function mergeMessages(base: JsonRecord, override: JsonRecord): JsonRecord {
  const result: JsonRecord = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const current = result[key];
    if (isRecord(value) && isRecord(current)) result[key] = mergeMessages(current, value);
    else if (typeof value === "string" && value !== "" && (current === undefined || typeof current === "string")) result[key] = value;
  }
  return result;
}

const messageCache = new Map<LocaleCode, Messages>();

/**
 * Messages for `locale`, with English filling any key that is not translated
 * yet, so an email never shows a raw key.
 */
export async function loadEmailMessages(locale: LocaleCode): Promise<Messages> {
  const cached = messageCache.get(locale);
  if (cached) return cached;
  const english = (await MESSAGE_LOADERS[DEFAULT_LOCALE]()).default as Messages;
  let messages = english;
  if (locale !== DEFAULT_LOCALE) {
    const localized = (await MESSAGE_LOADERS[locale]()).default;
    if (isRecord(localized)) messages = mergeMessages(english as unknown as JsonRecord, localized) as unknown as Messages;
  }
  messageCache.set(locale, messages);
  return messages;
}

/**
 * Typed translator (all namespaces) and Intl formatter for one locale. Equivalent
 * to `getTranslations({ locale })` / `getFormatter({ locale })`, but independent
 * of the Next request scope, so it also works after a response, in scripts and tests.
 */
export async function getEmailTranslator(locale: LocaleCode) {
  const messages = await loadEmailMessages(locale);
  const t = createTranslator({ locale, messages });
  const format = createFormatter({ locale, timeZone: "UTC" });
  return { t, format };
}
