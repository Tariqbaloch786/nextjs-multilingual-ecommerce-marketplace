/**
 * Generated images (server only): the default Open Graph / Twitter image of a locale
 * (1200×630: store name, translated tagline, site host) and the square logo used by the
 * Organization JSON-LD. Layout and Latin / Cyrillic / CJK text are drawn by next/og
 * (satori); fonts are subsets loaded from the Google Fonts CSS2 API (`text=`) at generation
 * time.
 *
 * Satori does not shape complex scripts (Bengali vowel signs would come out in the wrong
 * place), so text in a script listed with `shaping: true` is rasterised by sharp (Pango +
 * HarfBuzz) from the same font file and placed as an image. To support a new script, add
 * its Google font to SCRIPT_FONTS.
 *
 * Offline / font failures never break generation: when a font a text needs cannot be
 * loaded, the image falls back to the English texts, then to the built-in store name and
 * the bundled Latin font.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { getTranslations } from "next-intl/server";
import sharp from "sharp";
import { DEFAULT_LOCALE, STORE_NAME, type LocaleCode } from "@/config/site";
import { getStoreName } from "@/lib/store-name";
import { LOGO_SIZE, OG_IMAGE_SIZE } from "./metadata";
import { siteUrl } from "./urls";

const BRAND = { 100: "#ede9fe", 200: "#ddd6fe", 700: "#6d28d9", 900: "#4c1d95", white: "#ffffff" } as const;

/** Latin, Cyrillic and Greek. */
const BASE_FAMILY = "Noto Sans";

interface ScriptFont {
  family: string;
  /** Characters of the script (one character at a time). */
  test: RegExp;
  /** Needs OpenType shaping (rendered by sharp / Pango instead of satori). */
  shaping: boolean;
}

const SCRIPT_FONTS: readonly ScriptFont[] = [
  { family: "Noto Sans Bengali", test: /[\u0980-\u09FF]/u, shaping: true },
  { family: "Noto Sans SC", test: /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/u, shaping: false },
];

/** Characters the font bundled with next/og (Noto Sans, latin subset) can draw without any download. */
const BUNDLED_FONT_TEXT = /^[\u0021-\u00FF\u0131\u0152\u0153\u02C6\u02DA\u02DC\u2000-\u206F\u20AC\u2122\u2212]*$/u;

/** Old Safari user agent: Google Fonts then serves TrueType (satori and Pango cannot read WOFF2). */
const TRUETYPE_USER_AGENT =
  "Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8; de-at) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1";
const FONT_TIMEOUT_MS = 8000;
const WEIGHTS = [400, 700] as const;
type Weight = (typeof WEIGHTS)[number];

type FontFiles = Partial<Record<Weight, ArrayBuffer>>;

function familyOf(char: string): string {
  return SCRIPT_FONTS.find((font) => font.test.test(char))?.family ?? BASE_FAMILY;
}

/** The distinct characters of `text` per font family. */
function charactersByFamily(text: string): Map<string, string> {
  const result = new Map<string, Set<string>>();
  for (const char of text) {
    if (/\s/u.test(char)) continue;
    const family = familyOf(char);
    const set = result.get(family) ?? new Set<string>();
    set.add(char);
    result.set(family, set);
  }
  return new Map([...result].map(([family, chars]) => [family, [...chars].sort().join("")]));
}

function isTrueType(data: ArrayBuffer): boolean {
  const signature = new Uint8Array(data.slice(0, 4));
  const tag = String.fromCharCode(...signature);
  return tag === "\u0000\u0001\u0000\u0000" || tag === "true" || tag === "OTTO";
}

/** Both weights of `family`, subset to `text` (an empty result when offline or refused). */
async function loadFontFiles(family: string, text: string): Promise<FontFiles> {
  try {
    const query = `family=${encodeURIComponent(family).replace(/%20/g, "+")}:wght@${WEIGHTS.join(";")}&text=${encodeURIComponent(text)}`;
    const cssResponse = await fetch(`https://fonts.googleapis.com/css2?${query}`, {
      headers: { "User-Agent": TRUETYPE_USER_AGENT },
      signal: AbortSignal.timeout(FONT_TIMEOUT_MS),
      cache: "force-cache",
    });
    if (!cssResponse.ok) return {};
    const css = await cssResponse.text();
    const files: FontFiles = {};
    for (const match of css.matchAll(/font-weight:\s*(\d+);[^}]*?src:\s*url\(([^)]+)\)\s*format\('(?:truetype|opentype)'\)/g)) {
      const weight = Number(match[1]);
      if (weight !== 400 && weight !== 700) continue;
      const fontResponse = await fetch(match[2], { signal: AbortSignal.timeout(FONT_TIMEOUT_MS), cache: "force-cache" });
      if (!fontResponse.ok) continue;
      const data = await fontResponse.arrayBuffer();
      if (isTrueType(data)) files[weight] = data;
    }
    return files;
  } catch (error) {
    console.warn(`[og-image] font ${family} not loaded:`, error instanceof Error ? error.message : error);
    return {};
  }
}

interface LoadedFonts {
  /** Satori fonts (Latin / Cyrillic / CJK); undefined = next/og's bundled font only. */
  satori: { name: string; data: ArrayBuffer; weight: Weight; style: "normal" }[] | undefined;
  /** Font file per family and weight for the shaping scripts. */
  shaping: Map<string, FontFiles>;
  /** Every family the text needs has its fonts. */
  complete: boolean;
}

async function loadFonts(text: string): Promise<LoadedFonts> {
  const needed = charactersByFamily(text);
  const loaded = await Promise.all([...needed].map(async ([family, chars]) => [family, await loadFontFiles(family, chars)] as const));
  const satori: NonNullable<LoadedFonts["satori"]> = [];
  const shaping = new Map<string, FontFiles>();
  let complete = true;
  for (const [family, files] of loaded) {
    const hasBoth = WEIGHTS.every((weight) => files[weight]);
    if (!hasBoth && !(family === BASE_FAMILY && BUNDLED_FONT_TEXT.test(needed.get(family) ?? ""))) complete = false;
    if (SCRIPT_FONTS.some((font) => font.family === family && font.shaping)) {
      shaping.set(family, files);
      continue;
    }
    for (const weight of WEIGHTS) {
      const data = files[weight];
      if (data) satori.push({ name: family, data, weight, style: "normal" });
    }
  }
  return { satori: satori.length > 0 ? satori : undefined, shaping, complete };
}

interface ImageTexts {
  storeName: string;
  tagline: string;
}

async function textsFor(locale: LocaleCode): Promise<ImageTexts> {
  const [storeName, t] = await Promise.all([getStoreName(locale), getTranslations({ locale, namespace: "meta" })]);
  return { storeName, tagline: t("tagline") };
}

/** The locale's texts and fonts; English, then the built-in name, when fonts are missing (offline). */
async function resolveContent(locale: LocaleCode, withTagline: boolean): Promise<{ texts: ImageTexts; fonts: LoadedFonts }> {
  const candidates: LocaleCode[] = locale === DEFAULT_LOCALE ? [locale] : [locale, DEFAULT_LOCALE];
  for (const candidate of candidates) {
    try {
      const texts = await textsFor(candidate);
      const fonts = await loadFonts(`${texts.storeName}${withTagline ? texts.tagline : ""}${siteHost()}`);
      if (fonts.complete) return { texts, fonts };
    } catch (error) {
      console.warn("[og-image] texts not loaded:", error instanceof Error ? error.message : error);
    }
  }
  const tagline = await textsFor(DEFAULT_LOCALE).then((texts) => texts.tagline, () => "");
  return { texts: { storeName: STORE_NAME, tagline }, fonts: { satori: undefined, shaping: new Map(), complete: false } };
}

function siteHost(): string {
  return new URL(siteUrl()).host;
}

const PANGO_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

/** Writes a font file where Pango can load it (once per content hash). */
async function fontFilePath(data: ArrayBuffer): Promise<string> {
  const bytes = Buffer.from(data);
  const dir = join(tmpdir(), "ecommerec-og-fonts");
  const path = join(dir, `${createHash("sha256").update(bytes).digest("hex").slice(0, 24)}.ttf`);
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(path, bytes, { flag: "wx" });
  } catch (error) {
    // Already written (same content): Pango may hold it open, so it is never rewritten.
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
  return path;
}

interface ShapedText {
  src: string;
  width: number;
  height: number;
}

/** Text in a shaping script, rasterised by sharp (Pango); null when it has no such script or rendering fails. */
async function shapeText(
  text: string,
  fonts: LoadedFonts,
  style: { size: number; weight: Weight; color: string; maxWidth: number; align: "left" | "centre" },
): Promise<ShapedText | null> {
  const script = SCRIPT_FONTS.find((font) => font.shaping && [...text].some((char) => font.test.test(char)));
  const data = script ? fonts.shaping.get(script.family)?.[style.weight] : undefined;
  if (!script || !data) return null;
  try {
    const escaped = text.replace(/[&<>"']/g, (char) => PANGO_ESCAPES[char]);
    const { data: png, info } = await sharp({
      text: {
        text: `<span foreground="${style.color}">${escaped}</span>`,
        font: `${script.family} ${style.weight === 700 ? "Bold " : ""}${style.size}`,
        fontfile: await fontFilePath(data),
        width: style.maxWidth,
        align: style.align,
        dpi: 72,
        rgba: true,
        wrap: "word",
      },
    })
      .png()
      .toBuffer({ resolveWithObject: true });
    return { src: `data:image/png;base64,${png.toString("base64")}`, width: info.width, height: info.height };
  } catch (error) {
    console.warn("[og-image] text shaping failed:", error instanceof Error ? error.message : error);
    return null;
  }
}

/** A text line: the shaped image when the script needs it, else satori text. */
function TextBlock({ text, shaped, style }: { text: string; shaped: ShapedText | null; style: Record<string, string | number> }) {
  if (shaped) {
    // eslint-disable-next-line @next/next/no-img-element -- satori draws <img>, next/image does not exist here
    return <img src={shaped.src} width={shaped.width} height={shaped.height} alt={text} />;
  }
  return <div style={{ display: "flex", ...style }}>{text}</div>;
}

/** lucide "shopping-bag" (ISC), drawn as inline SVG for satori. */
function BagIcon({ size, color }: { size: number; color: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 10a4 4 0 0 1-8 0" />
      <path d="M3.103 6.034h17.794" />
      <path d="M3.4 5.467a2 2 0 0 0-.4 1.2V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.667a2 2 0 0 0-.4-1.2l-2-2.667A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z" />
    </svg>
  );
}

const FONT_STACK = [BASE_FAMILY, ...SCRIPT_FONTS.map((font) => font.family)].map((family) => `"${family}"`).join(", ");
const BACKGROUND = `radial-gradient(circle at 88% 12%, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0) 38%), linear-gradient(135deg, ${BRAND[700]} 0%, ${BRAND[900]} 100%)`;

function nameSize(name: string, sizes: readonly [number, number, number]): number {
  const length = [...name].length;
  return length <= 20 ? sizes[0] : length <= 36 ? sizes[1] : sizes[2];
}

/** The default Open Graph / Twitter image of a locale. */
export async function renderOgImage(locale: LocaleCode): Promise<ImageResponse> {
  const { texts, fonts } = await resolveContent(locale, true);
  const padding = 72;
  const contentWidth = OG_IMAGE_SIZE.width - padding * 2;
  const titleSize = nameSize(texts.storeName, [88, 72, 56]);
  const [title, tagline] = await Promise.all([
    shapeText(texts.storeName, fonts, { size: titleSize, weight: 700, color: BRAND.white, maxWidth: contentWidth, align: "left" }),
    shapeText(texts.tagline, fonts, { size: 42, weight: 400, color: BRAND[100], maxWidth: contentWidth, align: "left" }),
  ]);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding,
          backgroundImage: BACKGROUND,
          color: BRAND.white,
          fontFamily: FONT_STACK,
        }}
      >
        <div style={{ display: "flex", width: 96, height: 96, alignItems: "center", justifyContent: "center", borderRadius: 24, backgroundColor: BRAND.white }}>
          <BagIcon size={56} color={BRAND[700]} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 24, maxWidth: contentWidth }}>
          <TextBlock text={texts.storeName} shaped={title} style={{ fontSize: titleSize, fontWeight: 700, lineHeight: 1.1 }} />
          <TextBlock text={texts.tagline} shaped={tagline} style={{ fontSize: 42, fontWeight: 400, lineHeight: 1.3, color: BRAND[100] }} />
        </div>
        <div style={{ display: "flex", fontSize: 28, fontWeight: 400, color: BRAND[200] }}>{siteHost()}</div>
      </div>
    ),
    { ...OG_IMAGE_SIZE, fonts: fonts.satori },
  );
}

/** Square logo (Organization JSON-LD): bag icon and the locale's store name on the brand colour. */
export async function renderLogoImage(locale: LocaleCode): Promise<ImageResponse> {
  const { texts, fonts } = await resolveContent(locale, false);
  const padding = 48;
  const contentWidth = LOGO_SIZE - padding * 2;
  const size = nameSize(texts.storeName, [60, 48, 36]);
  const title = await shapeText(texts.storeName, fonts, { size, weight: 700, color: BRAND.white, maxWidth: contentWidth, align: "centre" });

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 32,
          padding,
          backgroundImage: BACKGROUND,
          color: BRAND.white,
          fontFamily: FONT_STACK,
        }}
      >
        <BagIcon size={160} color={BRAND.white} />
        <TextBlock text={texts.storeName} shaped={title} style={{ fontSize: size, fontWeight: 700, lineHeight: 1.1, textAlign: "center", justifyContent: "center" }} />
      </div>
    ),
    { width: LOGO_SIZE, height: LOGO_SIZE, fonts: fonts.satori },
  );
}
