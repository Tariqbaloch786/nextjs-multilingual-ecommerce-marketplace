import { describe, expect, it, vi } from "vitest";
import { LOCALE_CODES, type LocaleCode } from "@/config/site";
import {
  isValidSlug,
  normalizeSlugInput,
  SLUG_MAX_LENGTH,
  SLUG_PATTERN,
  slugify,
  slugifySync,
  truncateSlug,
  withSlugSuffix,
} from "@/lib/slugify";

/** Names → slugs per locale, in the style of the demo data's hand-written slugs. */
const EXAMPLES: Record<LocaleCode, [string, string][]> = {
  en: [
    ["Women's Running Shoes", "womens-running-shoes"],
    ["Tops & T-shirts", "tops-t-shirts"],
    ["USB-C Hub 7-in-1", "usb-c-hub-7-in-1"],
    ["Crème brûlée maker", "creme-brulee-maker"],
    ["  --Hello,   World!--  ", "hello-world"],
  ],
  "pt-BR": [
    ["Camisetas e Polos", "camisetas-polos"],
    ["Calçados para Corrida", "calcados-corrida"],
    ["Fones de Ouvido Sem Fio", "fones-de-ouvido-sem-fio"],
    ["E-book e Leitores", "e-book-leitores"],
  ],
  ru: [
    ["Тёмно-синий", "tyomno-siniy"],
    ["Платье", "platye"],
    ["Ботильоны", "botilyony"],
    ["Щётка для обуви", "shchyotka-dlya-obuvi"],
    ["Хлопковая худи", "khlopkovaya-khudi"],
    ["Объектив", "obyektiv"],
    ["Съёмный аккумулятор", "syomnyy-akkumulyator"],
    ["Джинсы и брюки", "dzhinsy-i-bryuki"],
  ],
  bn: [
    ["নীল", "nil"],
    ["চামড়া", "chamra"],
    ["হলুদ", "holud"],
    ["অন্তর্বাস", "ontorbas"],
    ["ইলেকট্রনিক্স", "ilektroniks"],
    ["ব্যাগ", "byag"],
    ["জুতা", "juta"],
    ["স্মার্টফোন", "smartfon"],
    ["ল্যাপটপ ২০২৬", "lyaptop-2026"],
  ],
  es: [
    ["Camisetas y Polos", "camisetas-polos"],
    ["Zapatillas de niño", "zapatillas-de-nino"],
    ["Auriculares inalámbricos", "auriculares-inalambricos"],
    ["Año nuevo", "ano-nuevo"],
  ],
  "zh-CN": [
    ["智能手机 蓝色", "zhineng-shouji-lanse"],
    ["显示器", "xianshiqi"],
    ["运动鞋", "yundong-xie"],
    ["男鞋", "nanxie"],
    ["笔记本电脑", "bijiben-diannao"],
    ["女装与配饰", "nvzhuang-peishi"],
    ["绿色", "lvse"],
    ["T恤", "t-xu"],
  ],
  de: [
    ["Gürtel & Mäntel", "guertel-maentel"],
    ["Straße", "strasse"],
    ["Größe Öl Übergröße", "groesse-oel-uebergroesse"],
    ["Kopfhörer", "kopfhoerer"],
  ],
  fr: [
    ["Protection d'écran", "protection-ecran"],
    ["Chaussures et Bottes", "chaussures-bottes"],
    ["L'été en forêt", "ete-en-foret"],
    ["Cœur œuvre", "coeur-oeuvre"],
    ["Qu'il pleuve", "il-pleuve"],
  ],
};

describe("slugify", () => {
  it("has examples for every locale", () => {
    expect(Object.keys(EXAMPLES).sort()).toEqual([...LOCALE_CODES].sort());
  });

  for (const locale of LOCALE_CODES) {
    it.each(EXAMPLES[locale])(`${locale}: %s → %s`, async (text, slug) => {
      const result = await slugify(text, locale);
      expect(result).toBe(slug);
      expect(isValidSlug(result)).toBe(true);
    });
  }

  it("applies language rules only for their locale", async () => {
    // German umlauts become ae / oe / ue only in de; elsewhere the mark is dropped.
    expect(await slugify("Mädchen", "de")).toBe("maedchen");
    expect(await slugify("Mädchen", "en")).toBe("madchen");
    // ß → ss everywhere.
    expect(await slugify("Straße", "en")).toBe("strasse");
    // The conjunction is dropped in pt-BR / es / fr only.
    expect(await slugify("Camisetas e Polos", "en")).toBe("camisetas-e-polos");
    expect(await slugify("Chaussures et Bottes", "de")).toBe("chaussures-et-bottes");
    // Elided French articles go only in fr.
    expect(await slugify("d'écran", "en")).toBe("decran");
  });

  it("transliterates every script in every locale", async () => {
    expect(await slugify("Платье Vireo", "en")).toBe("platye-vireo");
    expect(await slugify("নীল shirt", "de")).toBe("nil-shirt");
    expect(await slugify("Vireo 智能手机", "fr")).toBe("vireo-zhineng-shouji");
  });

  it("returns an empty slug when nothing can be kept", async () => {
    expect(await slugify("!!! ???", "en")).toBe("");
    expect(await slugify("", "ru")).toBe("");
  });

  it(`keeps slugs within ${SLUG_MAX_LENGTH} characters, cut at a hyphen`, async () => {
    const words = await slugify("word ".repeat(40), "en");
    expect(words.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH);
    expect(words).toMatch(SLUG_PATTERN);
    expect(words.endsWith("-word")).toBe(true);
    const cyrillic = await slugify("щука ".repeat(30), "ru");
    expect(cyrillic.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH);
    expect(cyrillic).toMatch(/^(shchuka-)+shchuka$/);
    // One long word is cut hard.
    expect(await slugify("a".repeat(150), "en")).toBe("a".repeat(SLUG_MAX_LENGTH));
  });
});

describe("slug helpers", () => {
  it("truncateSlug cuts at the last hyphen when that keeps at least half", () => {
    expect(truncateSlug("abcdefgh-ij", 10)).toBe("abcdefgh");
    expect(truncateSlug("abc-defgh", 6)).toBe("abc");
    expect(truncateSlug("ab-cdefghij", 6)).toBe("ab-cde");
    expect(truncateSlug("short", 10)).toBe("short");
  });

  it("withSlugSuffix stays within the limit", () => {
    expect(withSlugSuffix("phone", 2)).toBe("phone-2");
    const long = withSlugSuffix("x".repeat(SLUG_MAX_LENGTH), 12);
    expect(long).toHaveLength(SLUG_MAX_LENGTH);
    expect(long.endsWith("-12")).toBe(true);
  });

  it("normalizeSlugInput keeps valid slugs and slugifies the rest", async () => {
    expect(await normalizeSlugInput(" ready-slug ", "ru")).toBe("ready-slug");
    expect(await normalizeSlugInput("Мой товар", "ru")).toBe("moy-tovar");
    expect(await normalizeSlugInput("Grüne Jacke", "de")).toBe("gruene-jacke");
  });

  it("isValidSlug accepts lower-case words joined by single hyphens", () => {
    expect(isValidSlug("a-b-1")).toBe(true);
    for (const slug of ["", "-a", "a-", "a--b", "A", "a_b", "é", "a".repeat(SLUG_MAX_LENGTH + 1)]) expect(isValidSlug(slug)).toBe(false);
  });
});

describe("slugifySync", () => {
  it("needs preloadSlugify() before Han text, then matches slugify", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/slugify");
    expect(fresh.slugifySync("Тёмно-синий", "ru")).toBe("tyomno-siniy");
    expect(() => fresh.slugifySync("显示器", "zh-CN")).toThrow(/preloadSlugify/);
    await fresh.preloadSlugify("zh-CN");
    expect(fresh.slugifySync("显示器", "zh-CN")).toBe("xianshiqi");
    expect(fresh.slugifySync("智能手机 蓝色", "zh-CN")).toBe(await slugify("智能手机 蓝色", "zh-CN"));
  });

  it("works without loading anything for the other scripts", () => {
    expect(slugifySync("নীল", "bn")).toBe("nil");
    expect(slugifySync("Gürtel", "de")).toBe("guertel");
  });
});
