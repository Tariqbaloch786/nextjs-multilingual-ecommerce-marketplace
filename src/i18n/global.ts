import type { routing } from "./routing";
import type messages from "../../messages/en.json";

/**
 * Strictly typed next-intl configuration: `useLocale()` / `getLocale()`
 * return the union of supported codes, and translation keys passed to
 * `useTranslations` / `getTranslations` are checked against messages/en.json.
 */
declare module "next-intl" {
  interface AppConfig {
    Locale: (typeof routing.locales)[number];
    Messages: typeof messages;
  }
}
