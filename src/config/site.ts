/**
 * Site-wide configuration.
 *
 * STORE_NAME is the directory name (verbatim) and is the single place the UI
 * reads a store name from. Locale rows drive URL segments, <html lang/dir>,
 * the language switcher and (later) per-locale currency. To enable an RTL
 * locale later, add a row with `dir: "rtl"`; no component changes are needed
 * because every component uses logical CSS properties.
 */

export const STORE_NAME = "Ecommerec website";

/** Per-locale currency becomes configurable in admin Settings in a later phase. */
export const DEFAULT_CURRENCY = "USD";

/**
 * Default delivery pricing (in DEFAULT_CURRENCY): the admin Settings page (Setting table,
 * getStoreSettings in src/lib/settings.ts) overrides both; these are its defaults and fallbacks.
 */
export const FREE_DELIVERY_THRESHOLD = 50;
export const DELIVERY_FEE = 4.99;

export type TextDirection = "ltr" | "rtl";

/** Exact codes that appear in URLs. Order matters for the language switcher. */
export const LOCALE_CODES = [
  "en",
  "pt-BR",
  "ru",
  "bn",
  "es",
  "zh-CN",
  "de",
  "fr",
] as const;

export type LocaleCode = (typeof LOCALE_CODES)[number];

export interface LocaleConfig {
  code: LocaleCode;
  nativeName: string;
  dir: TextDirection;
  currency: string;
  /** Public path of the flag asset, e.g. "/flags/us.svg" (4:3 ratio). */
  flag: string;
}

export const DEFAULT_LOCALE: LocaleCode = "en";

const LOCALE_BY_CODE: Record<LocaleCode, LocaleConfig> = {
  en: {
    code: "en",
    nativeName: "English",
    dir: "ltr",
    currency: DEFAULT_CURRENCY,
    flag: "/flags/us.svg",
  },
  "pt-BR": {
    code: "pt-BR",
    nativeName: "Português (Brasil)",
    dir: "ltr",
    currency: DEFAULT_CURRENCY,
    flag: "/flags/br.svg",
  },
  ru: {
    code: "ru",
    nativeName: "Русский",
    dir: "ltr",
    currency: DEFAULT_CURRENCY,
    flag: "/flags/ru.svg",
  },
  bn: {
    code: "bn",
    nativeName: "বাংলা",
    dir: "ltr",
    currency: DEFAULT_CURRENCY,
    flag: "/flags/bd.svg",
  },
  es: {
    code: "es",
    nativeName: "Español",
    dir: "ltr",
    currency: DEFAULT_CURRENCY,
    flag: "/flags/es.svg",
  },
  "zh-CN": {
    code: "zh-CN",
    nativeName: "简体中文",
    dir: "ltr",
    currency: DEFAULT_CURRENCY,
    flag: "/flags/cn.svg",
  },
  // German and French use Inter (Latin); fontClassFor falls through to font-sans.
  de: {
    code: "de",
    nativeName: "Deutsch",
    dir: "ltr",
    currency: DEFAULT_CURRENCY,
    flag: "/flags/de.svg",
  },
  fr: {
    code: "fr",
    nativeName: "Français",
    dir: "ltr",
    currency: DEFAULT_CURRENCY,
    flag: "/flags/fr.svg",
  },
};

/** All supported locales, in switcher order. */
export const LOCALES: readonly LocaleConfig[] = LOCALE_CODES.map(
  (code) => LOCALE_BY_CODE[code],
);

export function isLocaleCode(code: string): code is LocaleCode {
  return (LOCALE_CODES as readonly string[]).includes(code);
}

/** Returns the config for `code`, falling back to the default locale. */
export function getLocaleConfig(code: string): LocaleConfig {
  return isLocaleCode(code)
    ? LOCALE_BY_CODE[code]
    : LOCALE_BY_CODE[DEFAULT_LOCALE];
}
