import type { Locale } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { LOCALE_CODES } from "@/config/site";
import { fromDbLocale, pickTranslation, toDbLocale, translationFilter } from "@/lib/i18n-db";

const row = (locale: Locale, name: string) => ({ locale, name });

describe("locale codes ↔ the Locale enum", () => {
  it("maps every URL code to the enum and back", () => {
    expect(LOCALE_CODES.map(toDbLocale)).toEqual(["en", "pt_BR", "ru", "bn", "es", "zh_CN", "de", "fr"]);
    for (const code of LOCALE_CODES) expect(fromDbLocale(toDbLocale(code))).toBe(code);
  });

  it("falls back to English for an enum value without a URL code", () => {
    expect(fromDbLocale("xx_YY" as Locale)).toBe("en");
  });
});

describe("pickTranslation", () => {
  const rows = [row("en", "Dress"), row("pt_BR", "Vestido"), row("ru", "Платье"), row("zh_CN", "连衣裙")];

  it("returns the requested locale's row", () => {
    expect(pickTranslation(rows, "ru")?.name).toBe("Платье");
    expect(pickTranslation(rows, "pt-BR")?.name).toBe("Vestido");
    expect(pickTranslation(rows, "zh-CN")?.name).toBe("连衣裙");
    expect(pickTranslation(rows, "en")?.name).toBe("Dress");
  });

  it("falls back to English when the locale has no row", () => {
    for (const locale of ["bn", "es", "de", "fr"] as const) expect(pickTranslation(rows, locale)?.name).toBe("Dress");
  });

  it("uses another fallback locale on request", () => {
    expect(pickTranslation(rows, "bn", "ru")?.name).toBe("Платье");
    expect(pickTranslation([row("de", "Kleid")], "fr", "de")?.name).toBe("Kleid");
  });

  it("returns undefined when neither the locale nor the fallback has a row", () => {
    expect(pickTranslation([row("ru", "Платье")], "de")).toBeUndefined();
    expect(pickTranslation([], "en")).toBeUndefined();
  });

  it("does not depend on the row order", () => {
    const reversed = [...rows].reverse();
    expect(pickTranslation(reversed, "ru")?.name).toBe("Платье");
    expect(pickTranslation(reversed, "de")?.name).toBe("Dress");
  });

  it("keeps the extra fields of the row", () => {
    const picked = pickTranslation([{ locale: "bn" as Locale, name: "পোশাক", slug: "poshak", needsReview: true }], "bn");
    expect(picked).toEqual({ locale: "bn", name: "পোশাক", slug: "poshak", needsReview: true });
  });
});

describe("translationFilter", () => {
  it("loads the requested and the fallback rows only", () => {
    expect(translationFilter("ru")).toEqual({ locale: { in: ["ru", "en"] } });
    expect(translationFilter("zh-CN", "pt-BR")).toEqual({ locale: { in: ["zh_CN", "pt_BR"] } });
    expect(translationFilter("en")).toEqual({ locale: { in: ["en"] } });
  });
});
