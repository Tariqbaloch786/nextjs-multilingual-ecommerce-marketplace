import { Inter, Noto_Sans_Bengali, Noto_Sans_SC } from "next/font/google";

/**
 * Fonts are loaded once at module scope (required by next/font) and exposed
 * as CSS variables on <html>. The body gets a per-locale font class that maps
 * to the stacks defined in globals.css (--font-sans / --font-bengali / --font-chinese).
 *
 * Adding a font for a new script: declare it here, append its `.variable` to
 * `fontVariables`, add the class to `FontClass` + `fontClassFor`, and define
 * the matching `--font-<name>` stack in globals.css.
 *
 * Note: `subsets` only selects which files get a <link rel="preload">; every
 * unicode-range slice of the font is still available on demand.
 */

export const inter = Inter({
  subsets: ["latin", "cyrillic"],
  variable: "--font-inter",
  display: "swap",
});

export const notoSansBengali = Noto_Sans_Bengali({
  subsets: ["bengali", "latin"],
  variable: "--font-noto-bengali",
  display: "swap",
  preload: false,
});

export const notoSansSC = Noto_Sans_SC({
  subsets: ["latin"],
  variable: "--font-noto-sc",
  display: "swap",
  preload: false,
});

/** All font CSS-variable classes, applied to <html>. */
export const fontVariables = [
  inter.variable,
  notoSansBengali.variable,
  notoSansSC.variable,
].join(" ");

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
