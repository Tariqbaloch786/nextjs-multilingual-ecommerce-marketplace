import type { LocaleCode } from "@/config/site";
import { TranslatorError, type TranslateOptions, type Translator } from "@/lib/translate/types";

/**
 * Google Cloud Translation — Basic (REST v2), used when GOOGLE_TRANSLATE_API_KEY is set.
 *
 *   POST https://translation.googleapis.com/language/translate/v2
 *   { q: string[], source: "en", target, format: "text" | "html" }
 *
 * Inputs are de-duplicated, long texts are split at paragraph / line / sentence
 * boundaries into chunks of at most MAX_CHUNK_CHARS, and chunks are sent in batches of
 * at most MAX_BATCH_SEGMENTS strings / MAX_BATCH_CHARS characters (the API allows 128
 * strings and recommends about 5,000 characters per request). Plain text goes as
 * `format: "text"`; when `protect` terms are given the batch goes as HTML with those
 * terms wrapped in `<span class="notranslate">` and is decoded back to plain text.
 */
export const GOOGLE_TRANSLATE_ENDPOINT = "https://translation.googleapis.com/language/translate/v2";
export const MAX_BATCH_SEGMENTS = 100;
export const MAX_BATCH_CHARS = 5000;
export const MAX_CHUNK_CHARS = 4500;
const REQUEST_TIMEOUT_MS = 20_000;

/** App locale → Google language code (pt-BR is Google's "pt"; zh-CN stays "zh-CN"). */
export const GOOGLE_LANGUAGE: Record<LocaleCode, string> = {
  en: "en",
  "pt-BR": "pt",
  ru: "ru",
  bn: "bn",
  es: "es",
  "zh-CN": "zh-CN",
  de: "de",
  fr: "fr",
};

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface GoogleTranslatorOptions {
  apiKey: string;
  /** Injected in tests; defaults to the global fetch. */
  fetch?: FetchLike;
  endpoint?: string;
}

// ---------------------------------------------------------------------------
// Text <-> HTML for protected terms
// ---------------------------------------------------------------------------

const escapeHtml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Plain text → HTML with `protect` terms wrapped in notranslate spans and newlines as <br>. */
export function encodeForHtml(text: string, protect: readonly string[]): string {
  let html = escapeHtml(text);
  const terms = [...new Set(protect.map((term) => term.trim()).filter((term) => term.length > 0))].sort((a, b) => b.length - a.length);
  if (terms.length > 0) {
    const pattern = new RegExp(terms.map((term) => escapeRegExp(escapeHtml(term))).join("|"), "g");
    html = html.replace(pattern, (match) => `<span class="notranslate">${match}</span>`);
  }
  return html.replace(/\r?\n/g, "<br>");
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Inverse of encodeForHtml for the provider's response. */
export function decodeFromHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<span class="notranslate">/gi, "")
    .replace(/<\/span>/gi, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body: string) => {
      if (body[0] === "#") {
        const code = body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
      }
      return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
    });
}

// ---------------------------------------------------------------------------
// Chunking
// ---------------------------------------------------------------------------

/**
 * Splits `text` into pieces of at most `max` characters whose concatenation is `text`,
 * cutting after a blank line, a newline, a sentence end or a space when possible.
 */
export function chunkText(text: string, max: number = MAX_CHUNK_CHARS): string[] {
  if (text.length <= max) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    const candidates = [window.lastIndexOf("\n\n"), window.lastIndexOf("\n"), window.lastIndexOf(". "), window.lastIndexOf(" ")];
    const boundary = candidates.find((index) => index >= max / 2);
    const cut = boundary === undefined ? max : boundary + 1;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest.length > 0) chunks.push(rest);
  return chunks;
}

// ---------------------------------------------------------------------------
// Translator
// ---------------------------------------------------------------------------

interface GoogleResponse {
  data?: { translations?: { translatedText?: unknown }[] };
  error?: { message?: unknown };
}

export class GoogleTranslator implements Translator {
  readonly id = "google" as const;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  private readonly endpoint: string;

  constructor(options: GoogleTranslatorOptions) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.endpoint = options.endpoint ?? GOOGLE_TRANSLATE_ENDPOINT;
  }

  async translate(texts: readonly string[], target: LocaleCode, options: TranslateOptions = {}): Promise<string[]> {
    if (target === "en") return [...texts];
    const protect = options.protect ?? [];
    const html = protect.some((term) => term.trim().length > 0);

    // Unique non-empty texts → chunks; remember how to put each text back together.
    const unique = [...new Set(texts.filter((text) => text.trim() !== ""))];
    const chunks: string[] = [];
    const layout = new Map<string, number[]>();
    for (const text of unique) {
      const pieces = chunkText(text);
      layout.set(
        text,
        pieces.map((piece) => {
          chunks.push(html ? encodeForHtml(piece, protect) : piece);
          return chunks.length - 1;
        }),
      );
    }

    const translatedChunks = new Array<string>(chunks.length);
    let batch: number[] = [];
    let batchChars = 0;
    const flush = async () => {
      if (batch.length === 0) return;
      const results = await this.request(batch.map((index) => chunks[index]), target, html ? "html" : "text");
      batch.forEach((index, i) => {
        translatedChunks[index] = html ? decodeFromHtml(results[i]) : results[i];
      });
      batch = [];
      batchChars = 0;
    };
    for (let index = 0; index < chunks.length; index++) {
      const size = chunks[index].length;
      if (batch.length > 0 && (batch.length >= MAX_BATCH_SEGMENTS || batchChars + size > MAX_BATCH_CHARS)) await flush();
      batch.push(index);
      batchChars += size;
    }
    await flush();

    const byText = new Map<string, string>();
    for (const [text, indexes] of layout) byText.set(text, indexes.map((index) => translatedChunks[index]).join(""));
    return texts.map((text) => byText.get(text) ?? text);
  }

  private async request(q: string[], target: LocaleCode, format: "text" | "html"): Promise<string[]> {
    const body = JSON.stringify({ q, source: "en", target: GOOGLE_LANGUAGE[target], format });
    let lastError: TranslatorError | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      let response: Response;
      try {
        response = await this.fetchImpl(this.endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8", "X-Goog-Api-Key": this.apiKey },
          body,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        lastError = new TranslatorError("unavailable", `Google Translate request failed: ${String(error)}`);
        continue;
      }
      if (response.status === 429 || response.status >= 500) {
        lastError = new TranslatorError("unavailable", `Google Translate HTTP ${response.status}`);
        if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }
      let json: GoogleResponse;
      try {
        json = (await response.json()) as GoogleResponse;
      } catch {
        throw new TranslatorError("invalid_response", `Google Translate HTTP ${response.status}: body is not JSON`);
      }
      if (!response.ok) {
        const message = typeof json.error?.message === "string" ? json.error.message : "";
        throw new TranslatorError("rejected", `Google Translate HTTP ${response.status}: ${message}`);
      }
      const translations = json.data?.translations;
      if (!Array.isArray(translations) || translations.length !== q.length) {
        throw new TranslatorError("invalid_response", "Google Translate returned an unexpected number of translations");
      }
      return translations.map((entry, i) => (typeof entry.translatedText === "string" ? entry.translatedText : q[i]));
    }
    throw lastError ?? new TranslatorError("unavailable");
  }
}
