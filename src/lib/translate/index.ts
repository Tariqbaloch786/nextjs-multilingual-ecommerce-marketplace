/**
 * Machine translation for admin content (server only).
 *
 *   const translator = getTranslator();
 *   const [name, description] = await translator.translate([en.name, en.description], "de", { protect: [brandName] });
 *
 * Provider: GoogleTranslator when GOOGLE_TRANSLATE_API_KEY is set, otherwise
 * MockTranslator ("[de] " + text) so everything works offline. The source is always
 * English. Callers store results with needsReview = true (see src/lib/admin/translations.ts).
 */
import { GoogleTranslator } from "@/lib/translate/google";
import { MockTranslator } from "@/lib/translate/mock";
import type { Translator } from "@/lib/translate/types";

export { GoogleTranslator } from "@/lib/translate/google";
export { MockTranslator } from "@/lib/translate/mock";
export { TranslatorError, type TranslateOptions, type Translator, type TranslatorErrorCode } from "@/lib/translate/types";

let cached: { key: string; translator: Translator } | null = null;

/** The configured translator (cached per API key, so tests can switch the env var). */
export function getTranslator(): Translator {
  const key = process.env.GOOGLE_TRANSLATE_API_KEY?.trim() ?? "";
  if (cached && cached.key === key) return cached.translator;
  const translator: Translator = key ? new GoogleTranslator({ apiKey: key }) : new MockTranslator();
  cached = { key, translator };
  return translator;
}

/** Which provider getTranslator() uses ("mock" → the admin UI shows a placeholder notice). */
export function translatorProvider(): Translator["id"] {
  return getTranslator().id;
}
