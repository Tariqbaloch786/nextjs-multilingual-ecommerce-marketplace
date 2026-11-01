/**
 * Small client-safe helpers of the currency settings UI.
 */
import { DEFAULT_CURRENCY } from "@/config/site";
import { displayCurrency, fromUsd, isSupportedCurrencyCode, type CurrencySymbolPosition, type DisplayCurrency } from "@/lib/money";

/** USD price used by the previews (shows grouping and the minor unit in every language). */
export const SAMPLE_PRICE_USD = 1249.99;

const displayNames = new Map<string, Intl.DisplayNames | null>();

/** "Euro" for EUR in `locale` (null when the runtime has no name for it). */
export function currencyName(code: string, locale: string): string | null {
  let names = displayNames.get(locale);
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames([locale], { type: "currency" });
    } catch {
      names = null;
    }
    displayNames.set(locale, names);
  }
  if (!names) return null;
  try {
    const name = names.of(code);
    return name && name !== code ? name : null;
  } catch {
    return null;
  }
}

/** The DisplayCurrency of form values, or null while the code / rate are not valid yet. */
export function currencyOf(code: string | null | undefined, rate: number | null | undefined, symbolPosition: CurrencySymbolPosition | null | undefined): DisplayCurrency | null {
  const upper = (code ?? "").trim().toUpperCase();
  if (!isSupportedCurrencyCode(upper)) return null;
  if (upper === DEFAULT_CURRENCY) return displayCurrency(upper, 1, symbolPosition ?? "auto");
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) return null;
  return displayCurrency(upper, rate, symbolPosition ?? "auto");
}

export interface DeliveryInCurrency {
  deliveryFee: number;
  freeDeliveryThreshold: number;
  /** The fee / threshold come from an override (not converted from USD). */
  feeOverridden: boolean;
  thresholdOverridden: boolean;
}

/** Effective delivery pricing in `currency`: the override, else the USD setting converted (same rule as currencyContextFrom). */
export function deliveryIn(
  currency: DisplayCurrency,
  overrides: { deliveryFee: number | null; freeDeliveryThreshold: number | null },
  base: { deliveryFee: number; freeDeliveryThreshold: number },
): DeliveryInCurrency {
  const isBase = currency.code === DEFAULT_CURRENCY;
  const fee = isBase ? null : overrides.deliveryFee;
  const threshold = isBase ? null : overrides.freeDeliveryThreshold;
  return {
    deliveryFee: fee ?? fromUsd(base.deliveryFee, currency),
    freeDeliveryThreshold: threshold ?? fromUsd(base.freeDeliveryThreshold, currency),
    feeOverridden: fee !== null,
    thresholdOverridden: threshold !== null,
  };
}
