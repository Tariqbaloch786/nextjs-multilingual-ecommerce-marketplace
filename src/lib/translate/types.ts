/**
 * Machine translation contract (server only — implementations may hold API keys).
 * The source language is always English (DEFAULT_LOCALE); `target` is never "en".
 */
import type { LocaleCode } from "@/config/site";

export interface TranslateOptions {
  /**
   * Terms that must come back verbatim (store name, brand names). Providers that can
   * protect spans do so; others leave them to luck.
   */
  protect?: readonly string[];
}

export interface Translator {
  /** Provider id, shown in the admin UI ("mock" means placeholder output). */
  readonly id: "mock" | "google";
  /**
   * Translates English `texts` into `target`, returning one string per input in the same
   * order. Empty / whitespace-only inputs come back unchanged (and are not sent anywhere).
   * Throws TranslatorError when the provider fails.
   */
  translate(texts: readonly string[], target: LocaleCode, options?: TranslateOptions): Promise<string[]>;
}

export type TranslatorErrorCode = "unavailable" | "rejected" | "invalid_response";

export class TranslatorError extends Error {
  readonly code: TranslatorErrorCode;

  constructor(code: TranslatorErrorCode, message?: string) {
    super(message ?? code);
    this.name = "TranslatorError";
    this.code = code;
  }
}
