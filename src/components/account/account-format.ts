/**
 * Small display helpers for the account area. Client- and server-safe
 * (no React, no server imports).
 */

/** "Alex Morgan" → "AM", "李明" → "李"; null when there is no usable name. */
export function initialsOf(name: string | null | undefined, locale: string): string | null {
  const words = (name ?? "").trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return null;
  const letters = words
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? "")
    .join("");
  return letters ? letters.toLocaleUpperCase(locale) : null;
}
