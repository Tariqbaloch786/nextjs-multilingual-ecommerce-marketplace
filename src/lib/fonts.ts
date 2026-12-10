import { Inter } from "next/font/google";

/**
 * Inter is the only web font (Latin and Cyrillic). It is loaded once at module
 * scope (required by next/font) and exposed as a CSS variable on <html>. The body
 * gets a per-locale font class that maps to the stacks defined in globals.css
 * (--font-sans / --font-bengali / --font-chinese).
 *
 * Bengali and Chinese use system font stacks (Noto Sans Bengali / Nirmala UI /
 * Kohinoor Bangla / Vrinda; PingFang SC / Microsoft YaHei / Noto Sans CJK SC):
 * their web fonts were 100+ KB downloads before the first paint (Bengali) and
 * ~100 unicode-range faces of render-blocking CSS on every page (Chinese).
 *
 * Adding a script: add its stack as `--font-<name>` in globals.css (system fonts
 * first, Inter in front for Latin characters), add the class to `FontClass` and
 * map the locale in `fontClassFor`. A web font via next/font ships its CSS to every
 * page of every locale — measure before adding one.
 *
 * Note: `subsets` only selects which files get a <link rel="preload">; every
 * unicode-range slice of Inter (Cyrillic included) is still available on demand.
 * Only Latin is preloaded: it is on every page, while a Cyrillic preload would be
 * an extra high-priority download before the main image on the 7 other locales.
 */

export const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

/** All font CSS-variable classes, applied to <html>. */
export const fontVariables = inter.variable;

export type FontClass = "font-sans" | "font-bengali" | "font-chinese";

/** Tailwind font-family utility for the given locale (applied to <body>). */
export function fontClassFor(locale: string): FontClass {
  switch (locale) {
    case "bn":
      return "font-bengali";
    case "zh-CN":
      return "font-chinese";
    default:
      return "font-sans";
  }
}
