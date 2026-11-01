import type { LocaleCode } from "@/config/site";
import type { Translator } from "@/lib/translate/types";

/**
 * Offline translator for development and tests: `"[de] " + text`. The prefix makes
 * machine output impossible to miss in the UI, and every row it writes is flagged
 * needsReview anyway. Empty strings stay empty.
 */
export class MockTranslator implements Translator {
  readonly id = "mock" as const;

  async translate(texts: readonly string[], target: LocaleCode): Promise<string[]> {
    return texts.map((text) => (text.trim() === "" ? text : `[${target}] ${text}`));
  }
}
