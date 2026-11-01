/**
 * Price filter in the display currency (client-safe, pure).
 *
 * The listing URL keeps `price=min-max` in USD (stable when the shopper switches
 * language; the SQL filters Product.salePrice, which is USD). The filter UI shows
 * and accepts amounts in the locale's display currency on a grid of `step`
 * units: about one US dollar per step, rounded to a "nice" number (1, 2, 5 × 10^k),
 * so a ruble or taka slider moves in 100s instead of single units.
 *
 *   const scale = priceScale(facets.price, currency)     // display bounds rounded OUTWARD to the step
 *   const shown = usdToDisplay(params.price.min, currency, scale)
 *   const urlMin = displayToUsd(typed, currency, "min")   // ≤ 2 decimals, exact on the display grid
 *
 * For USD (rate 1) the step is 1 and integer bounds stay as they are, so the
 * USD filter behaves exactly as before.
 */
import { fromUsd, type DisplayCurrency } from "@/lib/money";

export interface PriceScale {
  /** Slider granularity in display units (≥ 1). */
  step: number;
  /** Lowest display value: the converted USD minimum rounded down to the step. */
  min: number;
  /** Highest display value: the converted USD maximum rounded up to the step. */
  max: number;
}

type Rate = Pick<DisplayCurrency, "rate">;

const NICE_MANTISSAS = [1, 2, 5] as const;
/** Absorbs binary noise such as 4625.000000000001 / 100 before floor / ceil. */
const EPSILON = 1e-9;

/** The nice number (1, 2, 5 × 10^k, at least 1) closest to one US dollar in the display currency. */
export function priceStep(currency: Rate): number {
  const rate = currency.rate;
  if (!Number.isFinite(rate) || rate <= 1) return 1;
  const exponent = Math.floor(Math.log10(rate));
  let best = 1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let power = exponent; power <= exponent + 1; power += 1) {
    for (const mantissa of NICE_MANTISSAS) {
      const candidate = mantissa * 10 ** power;
      const distance = Math.abs(Math.log(candidate / rate));
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
  }
  return Math.max(1, best);
}

/** `value` rounded to a multiple of `step` ("floor" / "ceil" / "round"). */
export function snapToStep(value: number, step: number, mode: "floor" | "ceil" | "round"): number {
  const ratio = value / step;
  const units = mode === "floor" ? Math.floor(ratio + EPSILON) : mode === "ceil" ? Math.ceil(ratio - EPSILON) : Math.round(ratio);
  // Multiply back by an integer: whole steps give whole display amounts (no 4599.999…).
  return Math.round(units * step * 1e6) / 1e6;
}

/** Display-currency bounds of a USD price facet, rounded outward to the step. */
export function priceScale(boundsUsd: { min: number; max: number }, currency: DisplayCurrency): PriceScale {
  const step = priceStep(currency);
  const min = Math.max(0, snapToStep(fromUsd(boundsUsd.min, currency), step, "floor"));
  const max = snapToStep(fromUsd(boundsUsd.max, currency), step, "ceil");
  return { step, min, max: Math.max(max, min) };
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/**
 * A USD bound from the URL as shown in the filter: converted, snapped to the
 * nearest step and kept inside the scale. Values the filter wrote itself come
 * back exactly; a URL written in another currency shows its nearest grid value.
 */
export function usdToDisplay(amountUsd: number, currency: DisplayCurrency, scale: PriceScale): number {
  const converted = fromUsd(amountUsd, currency);
  return clamp(snapToStep(converted, scale.step, "round"), scale.min, scale.max);
}

/**
 * A display-currency bound as the USD URL value (whole cents, at most 2
 * decimals), chosen so the filter keeps exactly the products whose DISPLAYED
 * price (fromUsd: price × rate rounded half away from zero to the minor unit)
 * lies inside the shown range:
 *   "min" → the smallest cent p with fromUsd(p) ≥ amount  (p × rate ≥ amount − half a minor unit)
 *   "max" → the largest cent p with fromUsd(p) ≤ amount   (p × rate < amount + half a minor unit)
 * For USD and whole amounts this is the amount itself.
 */
export function displayToUsd(amount: number, currency: Pick<DisplayCurrency, "rate" | "fractionDigits">, edge: "min" | "max"): number {
  const half = 0.5 * 10 ** -currency.fractionDigits;
  // Cents scale; the 1e-7 tolerance absorbs binary noise around exact boundaries.
  if (edge === "min") {
    const cents = ((amount - half) / currency.rate) * 100;
    return Math.max(0, Math.ceil(cents - 1e-7)) / 100;
  }
  const cents = ((amount + half) / currency.rate) * 100;
  return Math.max(0, Math.ceil(cents - 1e-7) - 1) / 100;
}

/**
 * The typed / slid range (display units) → the URL value, or null when it is
 * the whole scale. The range is snapped OUTWARD to the step and clamped first,
 * so nothing the shopper asked for is left out.
 */
export function rangeToUsd(
  low: number,
  high: number,
  currency: Pick<DisplayCurrency, "rate" | "fractionDigits">,
  scale: PriceScale,
): { display: { min: number; max: number }; usd: { min: number | null; max: number | null } | null } {
  const safeLow = Number.isFinite(low) ? low : scale.min;
  const safeHigh = Number.isFinite(high) ? high : scale.max;
  const lo = clamp(snapToStep(Math.min(safeLow, safeHigh), scale.step, "floor"), scale.min, scale.max);
  const hi = clamp(snapToStep(Math.max(safeLow, safeHigh), scale.step, "ceil"), scale.min, scale.max);
  const display = { min: lo, max: hi };
  if (lo <= scale.min && hi >= scale.max) return { display, usd: null };
  return {
    display,
    usd: {
      min: lo > scale.min ? displayToUsd(lo, currency, "min") : null,
      max: hi < scale.max ? displayToUsd(hi, currency, "max") : null,
    },
  };
}
