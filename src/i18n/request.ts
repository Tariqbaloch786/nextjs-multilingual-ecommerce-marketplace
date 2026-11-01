import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { DEFAULT_CURRENCY } from "@/config/site";
import { routing } from "./routing";

export default getRequestConfig(async ({ requestLocale }) => {
  // Typically corresponds to the `[locale]` segment matched by the middleware.
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested)
    ? requested
    : routing.defaultLocale;

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
    // Per-user time zone will come from account settings in a later phase.
    timeZone: "UTC",
    formats: {
      number: {
        currency: { style: "currency", currency: DEFAULT_CURRENCY },
      },
    },
  };
});
