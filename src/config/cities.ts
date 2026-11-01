/**
 * Static delivery-city list for the header selector (Phase 2). Names are UI
 * strings and live in messages/*.json under `city.names.<key>`; a real city
 * table with geo data comes with the delivery phase.
 */
export const CITY_KEYS = [
  "istanbul",
  "moscow",
  "berlin",
  "paris",
  "madrid",
  "sao-paulo",
  "dhaka",
  "beijing",
  "london",
  "new-york",
  "dubai",
  "tokyo",
] as const;

export type CityKey = (typeof CITY_KEYS)[number];

export const DEFAULT_CITY: CityKey = "istanbul";

/** Cookie that remembers the shopper's delivery city (one year). */
export const CITY_COOKIE = "DELIVERY_CITY";
export const CITY_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function isCityKey(value: string): value is CityKey {
  return (CITY_KEYS as readonly string[]).includes(value);
}
