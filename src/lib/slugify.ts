/**
 * URL slugs for catalog translations (isomorphic: server actions, client forms, scripts).
 *
 *   await slugify("Тёмно-синий", "ru")            → "tyomno-siniy"
 *   await slugify("নীল", "bn")                     → "nil"
 *   await slugify("智能手机 蓝色", "zh-CN")         → "zhineng-shouji-lanse"
 *   await slugify("Gürtel & Mäntel", "de")         → "guertel-maentel"
 *   await slugify("Protection d'écran", "fr")      → "protection-ecran"
 *
 * The rules reproduce the hand-written slugs of the seed dictionaries
 * (prisma/seed/i18n/*.json) as far as they are rule-based:
 *   - Cyrillic: GOST-like transliteration (х→kh, ц→ts, щ→shch, ё→yo, й/ы→y, ю→yu, я→ya;
 *     ь/ъ are dropped, but ь/ъ + е/и/о → ye/yi/yo: «Платье» → platye, «Ботильоны» → botilyony).
 *   - Bengali: colloquial romanisation (inherent vowel → "o", dropped word-finally and in
 *     the middle of a word between two vowels: «চামড়া» → chamra, «হলুদ» → holud).
 *   - Han: pinyin without tones (ü → v), one hyphen-separated group per word as found by
 *     Intl.Segmenter, single characters glued to their neighbour (显示器 → xianshiqi);
 *     与/和/及 ("and") are dropped. pinyin-pro is loaded lazily, only for text with Han
 *     characters, so the client bundle does not carry its dictionary otherwise.
 *   - Latin: diacritics stripped (NFKD), ß→ss, æ→ae, œ→oe, ø→o, ł→l, đ/ð→d, þ→th; German
 *     ä/ö/ü → ae/oe/ue (only for `de`); apostrophes vanish ("women's" → womens); French
 *     elided articles are dropped (d', l', qu' …); the conjunction between two words is
 *     dropped in pt-BR ("e", and "para"), es ("y") and fr ("et").
 * Every script is handled in every locale (a Russian word inside an English name is still
 * transliterated); the locale only selects the language-specific rules above.
 * The result matches SLUG_PATTERN, is at most SLUG_MAX_LENGTH characters (cut at a hyphen
 * when possible) and may be "" when the text has nothing sluggable (callers fall back).
 */
import type { LocaleCode } from "@/config/site";

export const SLUG_MAX_LENGTH = 100;

/** Lower-case ASCII words separated by single hyphens. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** True when `slug` is a well-formed slug of at most SLUG_MAX_LENGTH characters. */
export function isValidSlug(slug: string): boolean {
  return slug.length > 0 && slug.length <= SLUG_MAX_LENGTH && SLUG_PATTERN.test(slug);
}

// ---------------------------------------------------------------------------
// Han (Chinese) — pinyin-pro, loaded lazily
// ---------------------------------------------------------------------------

type PinyinModule = typeof import("pinyin-pro");

let pinyinModule: PinyinModule | null = null;
let pinyinLoading: Promise<PinyinModule> | null = null;

const HAN_TEST = /\p{Script=Han}/u;

/** Loads pinyin-pro once (shared by every caller). */
function loadPinyin(): Promise<PinyinModule> {
  if (pinyinModule) return Promise.resolve(pinyinModule);
  pinyinLoading ??= import("pinyin-pro").then((mod) => {
    pinyinModule = mod;
    return mod;
  });
  return pinyinLoading;
}

/**
 * Loads what `slugifySync` needs for `locale` (pinyin-pro for zh-CN; nothing otherwise).
 * Await it once before calling `slugifySync` on text that may contain Han characters.
 */
export async function preloadSlugify(locale: LocaleCode = "zh-CN"): Promise<void> {
  if (locale === "zh-CN") await loadPinyin();
}

/** Words that mean "and" between two Chinese words; the seed slugs leave them out. */
const HAN_STOP_WORDS = new Set(["与", "和", "及"]);

type HanToken = { kind: "han"; text: string } | { kind: "other"; text: string } | { kind: "break" };
type HanPiece = { kind: "hanRun"; words: string[] } | { kind: "other"; text: string } | { kind: "break" };

function segmentWords(text: string): { segment: string; isWordLike: boolean }[] {
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("zh-CN", { granularity: "word" });
    return Array.from(segmenter.segment(text), (s) => ({ segment: s.segment, isWordLike: s.isWordLike ?? false }));
  }
  // No word segmenter: Han runs stay whole, everything else splits on non-letters.
  return text.split(/(\p{Script=Han}+|[\p{L}\p{N}]+)/u).filter(Boolean).map((segment) => ({
    segment,
    isWordLike: /[\p{L}\p{N}]/u.test(segment),
  }));
}

/**
 * Splits text into runs of Han words (single characters already glued), other words and
 * breaks. A run ends at a break or a non-Han word.
 */
function hanPieces(text: string): HanPiece[] {
  const raw: HanToken[] = [];
  for (const { segment, isWordLike } of segmentWords(text)) {
    if (!isWordLike) {
      raw.push({ kind: "break" });
      continue;
    }
    // A segment may mix scripts in some engines ("T恤"); split it into script runs.
    for (const part of segment.split(/(\p{Script=Han}+)/u)) {
      if (!part) continue;
      if (HAN_TEST.test(part)) {
        if (HAN_STOP_WORDS.has(part)) raw.push({ kind: "break" });
        else raw.push({ kind: "han", text: part });
      } else {
        raw.push({ kind: "other", text: part });
      }
    }
  }

  const out: HanPiece[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length > 0) out.push({ kind: "hanRun", words: glueHanRun(run) });
    run = [];
  };
  for (const token of raw) {
    if (token.kind === "han") {
      run.push(token.text);
    } else {
      flush();
      out.push(token);
    }
  }
  flush();
  return out;
}

/**
 * Head nouns the seed slugs keep as their own word at the end of a longer word
 * (运动鞋 → yundong-xie, 电竞椅 → dianjing-yi, 女童装 → nvtong-zhuang), while two-character
 * words stay whole (男鞋 → nanxie).
 */
const HAN_HEAD_NOUNS = new Set(["鞋", "靴", "帽", "椅", "壳", "膜", "棒", "装"]);

/** Word-final characters: a lone one between two words joins the previous word (笔记|本|电脑). */
const HAN_SUFFIXES = new Set(["本", "器", "机", "仪", "裤", "镜", "宝", "线", "头", "品", "式", "型", "款", "版"]);

const charCount = (word: string): number => [...word].length;

/**
 * Within one run of Han words: consecutive single characters form one word (音|箱 → 音箱);
 * a lone single character joins the next word (连|衣裙 → 连衣裙), or the previous one at the
 * end of the run or when it is a typical suffix (显示|器 → 显示器, 笔记|本|电脑 → 笔记本-电脑);
 * finally a head noun is split off a word of three or more characters (see HAN_HEAD_NOUNS).
 */
function glueHanRun(words: string[]): string[] {
  const grouped: string[] = [];
  let singles = "";
  const pushSingles = () => {
    if (singles) grouped.push(singles);
    singles = "";
  };
  for (const word of words) {
    if (charCount(word) === 1) {
      singles += word;
    } else {
      pushSingles();
      grouped.push(word);
    }
  }
  pushSingles();

  const glued: string[] = [];
  for (let i = 0; i < grouped.length; i++) {
    const word = grouped[i];
    if (charCount(word) === 1 && grouped.length > 1) {
      const hasNext = i + 1 < grouped.length;
      const joinPrevious = glued.length > 0 && (!hasNext || HAN_SUFFIXES.has(word));
      if (joinPrevious) glued[glued.length - 1] += word;
      else grouped[i + 1] = word + grouped[i + 1];
      continue;
    }
    glued.push(word);
  }

  return glued.flatMap((word) => {
    const chars = [...word];
    const last = chars[chars.length - 1];
    return chars.length >= 3 && HAN_HEAD_NOUNS.has(last) ? [chars.slice(0, -1).join(""), last] : [word];
  });
}

const PINYIN_OPTIONS = { toneType: "none", v: true, type: "array" } as const;

/**
 * Pinyin for each word of a run. The whole run is converted at once so polyphonic
 * characters are read in context, then the syllables are split back per word.
 */
function runPinyin(words: string[], mod: PinyinModule): string[] {
  const syllables = mod.pinyin(words.join(""), PINYIN_OPTIONS);
  const lengths = words.map((word) => [...word].length);
  if (syllables.length !== lengths.reduce((sum, n) => sum + n, 0)) {
    return words.map((word) => mod.pinyin(word, PINYIN_OPTIONS).join(""));
  }
  let offset = 0;
  return lengths.map((n) => {
    const word = syllables.slice(offset, offset + n).join("");
    offset += n;
    return word;
  });
}

function romanizeHan(text: string, mod: PinyinModule): string {
  const parts: string[] = [];
  for (const piece of hanPieces(text)) {
    if (piece.kind === "break") parts.push(" ");
    else if (piece.kind === "other") parts.push(` ${piece.text} `);
    else parts.push(` ${runPinyin(piece.words, mod).join(" ")} `);
  }
  return parts.join("");
}

// ---------------------------------------------------------------------------
// Cyrillic
// ---------------------------------------------------------------------------

const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z", и: "i",
  й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t",
  у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "",
  э: "e", ю: "yu", я: "ya",
  // Ukrainian / Belarusian letters that show up in names.
  і: "i", ї: "yi", є: "ye", ґ: "g", ў: "u",
};

/** After ь/ъ these vowels get a "y" glide: «платье» → platye, «бульон» → bulyon. */
const SOFT_GLIDE: Record<string, string> = { е: "ye", и: "yi", о: "yo" };

function romanizeCyrillic(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const mapped = CYRILLIC[ch];
    if (mapped === undefined) {
      out += ch;
      continue;
    }
    const prev = text[i - 1];
    if ((prev === "ь" || prev === "ъ") && SOFT_GLIDE[ch]) out += SOFT_GLIDE[ch];
    else out += mapped;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Bengali
// ---------------------------------------------------------------------------

const BN_CONSONANTS: Record<string, string> = {
  "ক": "k", "খ": "kh", "গ": "g", "ঘ": "gh", "ঙ": "ng",
  "চ": "ch", "ছ": "ch", "জ": "j", "ঝ": "jh", "ঞ": "n",
  "ট": "t", "ঠ": "th", "ড": "d", "ঢ": "dh", "ণ": "n",
  "ত": "t", "থ": "th", "দ": "d", "ধ": "dh", "ন": "n",
  "প": "p", "ফ": "f", "ব": "b", "ভ": "bh", "ম": "m",
  "য": "j", "র": "r", "ল": "l", "শ": "sh", "ষ": "sh",
  "স": "s", "হ": "h", "ড়": "r", "ঢ়": "rh", "য়": "y",
  "ৎ": "t",
};

/** Consonant + nukta (U+09BC), the NFC form of ড় ঢ় য়. */
const BN_NUKTA: Record<string, string> = { "ড": "r", "ঢ": "rh", "য": "y" };

const BN_INDEPENDENT_VOWELS: Record<string, string> = {
  "অ": "o", "আ": "a", "ই": "i", "ঈ": "i", "উ": "u", "ঊ": "u",
  "ঋ": "ri", "ৠ": "ri", "ঌ": "li", "এ": "e", "ঐ": "oi",
  "ও": "o", "ঔ": "ou",
};

const BN_VOWEL_SIGNS: Record<string, string> = {
  "া": "a", "ি": "i", "ী": "i", "ু": "u", "ূ": "u", "ৃ": "ri",
  "ৄ": "ri", "ে": "e", "ৈ": "oi", "ো": "o", "ৌ": "ou", "ৗ": "ou",
};

const BN_HASANT = "্";
const BN_NUKTA_SIGN = "়";
const BN_YA = "য";
const BN_A = "অ";
const BN_MODIFIERS: Record<string, string> = { "ং": "ng", "ঃ": "", "ঁ": "" };
const BN_INHERENT = "o";

interface BnSyllable {
  /** Romanised consonant cluster ("" for an independent vowel). */
  onset: string;
  /** Number of consonants in the cluster. */
  consonants: number;
  /** Explicit vowel (sign or independent letter); null = inherent vowel candidate. */
  vowel: string | null;
  /** True when the cluster ends in an explicit hasant (no vowel at all). */
  silent: boolean;
  coda: string;
}

function isBengali(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return code >= 0x0980 && code <= 0x09ff;
}

/** Romanises one run of Bengali letters (a word). */
function romanizeBengaliWord(word: string): string {
  const chars = [...word].filter((ch) => ch !== "‌" && ch !== "‍");
  const syllables: BnSyllable[] = [];
  let i = 0;
  const readConsonant = (): string | null => {
    const ch = chars[i];
    if (ch === undefined) return null;
    if (BN_NUKTA[ch] !== undefined && chars[i + 1] === BN_NUKTA_SIGN) {
      i += 2;
      return BN_NUKTA[ch];
    }
    const value = BN_CONSONANTS[ch];
    if (value === undefined) return null;
    i += 1;
    if (chars[i] === BN_NUKTA_SIGN) i += 1;
    return value;
  };

  while (i < chars.length) {
    const ch = chars[i];
    if (BN_MODIFIERS[ch] !== undefined) {
      const last = syllables[syllables.length - 1];
      if (last) last.coda += BN_MODIFIERS[ch];
      i += 1;
      continue;
    }
    if (BN_INDEPENDENT_VOWELS[ch] !== undefined) {
      // অ্যা — the English "a" in loanwords: drop অ and the ya-phala, keep the vowel sign.
      if (ch === BN_A && chars[i + 1] === BN_HASANT && chars[i + 2] === BN_YA) {
        i += 3;
        const sign = BN_VOWEL_SIGNS[chars[i] ?? ""];
        if (sign !== undefined) i += 1;
        syllables.push({ onset: "", consonants: 0, vowel: sign ?? "a", silent: false, coda: "" });
        continue;
      }
      syllables.push({ onset: "", consonants: 0, vowel: BN_INDEPENDENT_VOWELS[ch], silent: false, coda: "" });
      i += 1;
      continue;
    }
    const first = readConsonant();
    if (first === null) {
      i += 1; // a stray sign (nukta, length mark) — ignore it
      continue;
    }
    let onset = first;
    let consonants = 1;
    let silent = false;
    // Conjuncts: consonant + hasant + consonant …; a hasant at the end means "no vowel".
    while (chars[i] === BN_HASANT) {
      const next = chars[i + 1];
      if (next !== undefined && (BN_CONSONANTS[next] !== undefined)) {
        i += 1;
        const value = readConsonant();
        if (value === null) break;
        // ya-phala after a consonant is a glide: ব্যাগ → byag.
        onset += next === BN_YA && value === "j" ? "y" : value;
        consonants += 1;
      } else {
        i += 1;
        silent = true;
        break;
      }
    }
    let vowel: string | null = null;
    const sign = BN_VOWEL_SIGNS[chars[i] ?? ""];
    if (!silent && sign !== undefined) {
      vowel = sign;
      i += 1;
      // ে + া / ে + ৗ written as two code points (non-NFC input).
      if (sign === "e" && (chars[i] === "া" || chars[i] === "ৗ")) {
        vowel = chars[i] === "া" ? "o" : "ou";
        i += 1;
      }
    }
    syllables.push({ onset, consonants, vowel, silent, coda: "" });
  }

  // Inherent vowel: kept in the first syllable; dropped at the end of the word; dropped in
  // the middle between two vowels unless that would join four or more consonants
  // (অন্তর্বাস → ontorbas, but ইলেকট্রনিক্স → ilektroniks, চামড়া → chamra).
  const last = syllables.length - 1;
  const keeps: boolean[] = syllables.map((s) => s.vowel === null && !s.silent);
  if (last > 0) keeps[last] = false;
  const hasVowel = (index: number): boolean =>
    index >= 0 && index < syllables.length && (syllables[index].vowel !== null || keeps[index]);
  for (let s = 1; s < last; s++) {
    if (!keeps[s]) continue;
    const syllable = syllables[s];
    const next = syllables[s + 1];
    const prevEndsInVowel = hasVowel(s - 1) && syllables[s - 1].coda === "";
    const heavyCluster = syllable.consonants + next.consonants >= 4;
    if (prevEndsInVowel && hasVowel(s + 1) && !heavyCluster) keeps[s] = false;
  }

  return syllables
    .map((s, index) => s.onset + (s.vowel ?? (keeps[index] ? BN_INHERENT : "")) + s.coda)
    .join("");
}

function romanizeBengali(text: string): string {
  let out = "";
  let word = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x09e6 && code <= 0x09ef) {
      // Bengali digits ০–৯.
      if (word) out += romanizeBengaliWord(word);
      word = "";
      out += String(code - 0x09e6);
    } else if (isBengali(ch) || ((ch === "‌" || ch === "‍") && word)) {
      word += ch;
    } else {
      if (word) out += romanizeBengaliWord(word);
      word = "";
      out += ch === "।" || ch === "॥" ? " " : ch;
    }
  }
  if (word) out += romanizeBengaliWord(word);
  return out;
}

// ---------------------------------------------------------------------------
// Latin + pipeline
// ---------------------------------------------------------------------------

const LATIN_SPECIAL: [RegExp, string][] = [
  [/ß/g, "ss"],
  [/æ/g, "ae"],
  [/œ/g, "oe"],
  [/ø/g, "o"],
  [/ł/g, "l"],
  [/[đð]/g, "d"],
  [/þ/g, "th"],
  [/ı/g, "i"],
];

/** Conjunctions dropped when they stand alone between two words (seed slug style). */
const STOP_WORDS: Partial<Record<LocaleCode, readonly string[]>> = {
  "pt-BR": ["e", "para"],
  es: ["y"],
  fr: ["et"],
};

const APOSTROPHES = /['’ʼ`´]/g;

function latinRules(text: string, locale: LocaleCode): string {
  let out = text;
  if (locale === "de") out = out.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue");
  if (locale === "fr") {
    // Elided articles and pronouns: d'écran → écran, qu'il → il.
    out = out.replace(/(^|[^\p{L}])(?:qu|[cdjlmnst])['’ʼ](?=\p{L})/gu, "$1");
  }
  for (const [pattern, replacement] of LATIN_SPECIAL) out = out.replace(pattern, replacement);
  out = out.replace(APOSTROPHES, "");
  const stopWords = STOP_WORDS[locale];
  if (stopWords) {
    const alternatives = stopWords.join("|");
    // Only whole words with whitespace on both sides ("Camisetas e Polos", not "E-book").
    const pattern = new RegExp(`(?<=\\s)(?:${alternatives})(?=\\s)`, "gu");
    out = out.replace(pattern, " ");
  }
  return out;
}

function finish(text: string): string {
  const ascii = text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return truncateSlug(ascii);
}

/** Cuts a slug to SLUG_MAX_LENGTH, at the last hyphen when that keeps at least half of it. */
export function truncateSlug(slug: string, max: number = SLUG_MAX_LENGTH): string {
  if (slug.length <= max) return slug;
  const cut = slug.slice(0, max);
  const hyphen = cut.lastIndexOf("-");
  const trimmed = hyphen >= max / 2 ? cut.slice(0, hyphen) : cut;
  return trimmed.replace(/-+$/g, "");
}

function slugifyWith(text: string, locale: LocaleCode, pinyin: PinyinModule | null): string {
  let out = text.normalize("NFC").toLowerCase();
  out = latinRules(out, locale);
  if (HAN_TEST.test(out)) {
    if (!pinyin) throw new Error("slugifySync: call preloadSlugify() before slugifying Han text");
    out = romanizeHan(out, pinyin);
  }
  out = romanizeCyrillic(out);
  out = romanizeBengali(out);
  return finish(out);
}

/**
 * Builds a URL slug from `text` with the rules for `locale` (see the file header).
 * Loads pinyin-pro on first use when the text contains Han characters.
 */
export async function slugify(text: string, locale: LocaleCode): Promise<string> {
  const pinyin = HAN_TEST.test(text) ? await loadPinyin() : null;
  return slugifyWith(text, locale, pinyin);
}

/**
 * Synchronous `slugify`. Throws for text with Han characters until `preloadSlugify()`
 * (or any async `slugify` call on Han text) has loaded pinyin-pro.
 */
export function slugifySync(text: string, locale: LocaleCode): string {
  return slugifyWith(text, locale, pinyinModule);
}

/**
 * Normalises a slug typed by an admin: already-valid slugs come back unchanged, anything
 * else is slugified with the locale's rules (so "Мой товар" → "moy-tovar").
 */
export async function normalizeSlugInput(input: string, locale: LocaleCode): Promise<string> {
  const trimmed = input.trim();
  if (isValidSlug(trimmed)) return trimmed;
  return slugify(trimmed, locale);
}

/**
 * Appends "-n" to `base` while keeping the result within SLUG_MAX_LENGTH
 * (`withSlugSuffix("phone", 2)` → "phone-2").
 */
export function withSlugSuffix(base: string, n: number): string {
  const suffix = `-${n}`;
  const room = SLUG_MAX_LENGTH - suffix.length;
  const head = base.length > room ? base.slice(0, room).replace(/-+$/g, "") : base;
  return `${head}${suffix}`;
}
