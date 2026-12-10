import { readFileSync } from "node:fs";
import path from "node:path";
import { createTranslator } from "next-intl";
import type { LocaleCode } from "@/config/site";

/**
 * UI strings for assertions and selectors, read from messages/<locale>.json and
 * formatted by next-intl exactly like the app does (plurals per CLDR, the
 * locale's digits). Specs never hard-code visible text.
 *
 *   msg("ru", "category.products", { count: 3 })            → "3 товара"
 *   msgPattern("en", "auth.login.devCode", { code: /\d{6}/ }) → /^Development mode: your code is (\d{6})$/
 */
type Values = Record<string, string | number>;
type Translate = (key: string, values?: Values) => string;

const MESSAGES_DIR = path.join(__dirname, "..", "..", "messages");
const translators = new Map<LocaleCode, Translate>();

function translator(locale: LocaleCode): Translate {
  let translate = translators.get(locale);
  if (!translate) {
    const messages: unknown = JSON.parse(readFileSync(path.join(MESSAGES_DIR, `${locale}.json`), "utf8"));
    const created = createTranslator({
      locale,
      messages: messages as never,
      timeZone: "UTC",
      onError: (error) => {
        throw error;
      },
    });
    translate = (key, values) => (created as unknown as Translate)(key, values);
    translators.set(locale, translate);
  }
  return translate;
}

/** The formatted message `key` of `locale` (throws for an unknown key). */
export function msg(locale: LocaleCode, key: string, values?: Values): string {
  return translator(locale)(key, values);
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A RegExp for message `key` in which each RegExp value becomes a capture
 * group (in the order of `values`); other values are filled in literally.
 * `exact` (default true) anchors the whole message.
 */
export function msgPattern(locale: LocaleCode, key: string, values: Record<string, string | number | RegExp>, exact = true): RegExp {
  const groups: RegExp[] = [];
  const filled: Values = {};
  for (const [name, value] of Object.entries(values)) {
    if (value instanceof RegExp) {
      filled[name] = `${groups.length}`;
      groups.push(value);
    } else {
      filled[name] = value;
    }
  }
  const source = escapeRegExp(msg(locale, key, filled)).replace(/(\d+)/g, (_, index: string) => `(${groups[Number(index)].source})`);
  return new RegExp(exact ? `^${source}$` : source);
}

/** RegExp matching `text` literally (for accessible names that start with a value). */
export function literal(text: string): string {
  return escapeRegExp(text);
}
