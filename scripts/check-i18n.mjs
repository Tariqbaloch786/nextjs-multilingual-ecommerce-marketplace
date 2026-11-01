#!/usr/bin/env node
/**
 * check-i18n.mjs — validates every messages/*.json against the canonical messages/en.json.
 *
 * Fails (exit 1) when:
 *   - the set of locale files is not exactly EXPECTED_LOCALES (en, pt-BR, ru, bn, es, zh-CN, de, fr)
 *   - a locale is missing keys or has extra keys
 *   - a leaf value is not a string (nested objects are fine)
 *   - a value is empty
 *   - a message's ICU argument names differ from en (top level + inside plural/select branches)
 *   - a plural/select/selectordinal block has no `other` branch, or uses a plural
 *     category CLDR does not define for that locale
 *   - a non-en value is byte-identical to en (unless allowlisted below, or the en message has no
 *     letters outside its ICU arguments — e.g. "{n, number, ::currency/USD}" or "−{percent}%")
 *
 * Warns (but passes) when a file starts with a UTF-8 BOM; the BOM is stripped before parsing.
 *
 * No dependencies. Run: node scripts/check-i18n.mjs [messagesDir]   (default: messages/)
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const CANONICAL = "en";
export const EXPECTED_LOCALES = ["en", "pt-BR", "ru", "bn", "es", "zh-CN", "de", "fr"];
/**
 * Keys whose non-en value may legitimately equal the en value in ANY locale: brand names
 * (Stripe, Google), literal file names the import expects, and the "Ctrl" key label.
 * Messages without letters outside ICU arguments (common.discount "−{percent}%") are exempt automatically.
 */
export const IDENTICAL_ALLOWLIST = new Set([
  "admin.customers.detail.signIn.google",
  "admin.orders.detail.providers.stripe",
  "admin.productCsv.guide.productsColumns",
  "admin.productCsv.guide.variantsColumns",
  "admin.richText.withShortcut",
]);
/** Key prefixes whose values are proper nouns and may legitimately equal English (city names). */
export const IDENTICAL_ALLOWLIST_PREFIXES = ["city.names."];
/**
 * Verified cognates: the correct translation really is spelled like the English word
 * (e.g. "Status" in German and Portuguese, "Total" in Spanish, "Description" in French,
 * "SKU" / "ID" as the standard inventory terms). Keep this list per locale and justified —
 * every other identical value is treated as untranslated.
 */
export const IDENTICAL_ALLOWLIST_BY_LOCALE = {
  "pt-BR": new Set([
    "header.menu",
    "common.total",
    "cart.subtotal",
    "cart.total",
    "orders.total",
    "orders.summary.total",
    "checkout.summary.total",
    "orderSuccess.total",
    "admin.banners.preview.tablet",
    "admin.banners.preview.width",
    "admin.banners.title",
    "admin.brands.columns.slug",
    "admin.categories.icons.monitor",
    "admin.customers.detail.columns.status",
    "admin.customers.detail.columns.total",
    "admin.entities.banner",
    "admin.entities.plural.banner",
    "admin.invoice.sku",
    "admin.nav.banners",
    "admin.orders.columns.status",
    "admin.orders.columns.total",
    "admin.orders.detail.sku",
    "admin.pickupPoints.columns.status",
    "admin.pickupPoints.editor.lat",
    "admin.pickupPoints.editor.lng",
    "admin.pickupPoints.filters.status",
    "admin.productCsv.reference.id",
    "admin.productCsv.report.columns.sku",
    "admin.products.columns.status",
    "admin.products.editor.main.sku",
    "admin.products.editor.variants.sku",
    "admin.products.filters.status",
    "admin.promos.columns.status",
    "admin.promos.filters.status",
    "admin.questions.columns.status",
    "admin.reviews.columns.status",
    "admin.search.sku",
  ]),
  ru: new Set([
    "admin.productCsv.reference.id",
  ]),
  bn: new Set([
    "admin.orders.detail.sku",
    "admin.productCsv.report.columns.sku",
    "admin.products.editor.main.sku",
    "admin.products.editor.variants.sku",
    "admin.search.sku",
  ]),
  es: new Set([
    "common.no",
    "common.total",
    "cart.subtotal",
    "cart.total",
    "email.order.summaryTotal",
    "orders.total",
    "orders.summary.total",
    "checkout.summary.total",
    "orderSuccess.total",
    "admin.attributes.types.color",
    "admin.banners.preview.width",
    "admin.banners.title",
    "admin.brands.columns.slug",
    "admin.common.no",
    "admin.customers.detail.columns.total",
    "admin.dashboard.chart.total",
    "admin.entities.banner",
    "admin.entities.plural.banner",
    "admin.invoice.sku",
    "admin.invoice.total",
    "admin.nav.banners",
    "admin.orders.columns.total",
    "admin.orders.detail.sku",
    "admin.productCsv.reference.id",
    "admin.productCsv.report.action.error",
    "admin.productCsv.report.columns.sku",
    "admin.productCsv.report.level.error",
    "admin.products.columns.stock",
    "admin.products.editor.main.sku",
    "admin.products.editor.variants.sku",
    "admin.products.editor.variants.stock",
    "admin.products.filters.lowStock",
    "admin.search.sku",
    "admin.table.filters.no",
    "email.orderStatus.total",
  ]),
  "zh-CN": new Set([
    "admin.productCsv.reference.id",
    "admin.productCsv.report.columns.sku",
    "admin.products.editor.main.sku",
    "admin.products.editor.variants.sku",
  ]),
  // "Optional" is the standard German form label; "Sale" is the badge term used by German shops.
  de: new Set([
    "common.optional",
    "common.sale",
    "addressForm.optional",
    "admin.attributes.columns.name",
    "admin.attributes.editor.texts",
    "admin.banners.preview.desktop",
    "admin.banners.preview.tablet",
    "admin.brands.columns.logo",
    "admin.brands.columns.name",
    "admin.brands.editor.logo",
    "admin.categories.moveDialog.position",
    "admin.customers.columns.name",
    "admin.customers.detail.name",
    "admin.orders.detail.customerName",
    "admin.pickupPoints.columns.name",
    "admin.pickupPoints.columns.status",
    "admin.pickupPoints.editor.name",
    "admin.pickupPoints.filters.status",
    "admin.productCsv.reference.code",
    "admin.productCsv.reference.id",
    "admin.productCsv.reference.name",
    "admin.products.columns.status",
    "admin.products.editor.translations.name",
    "admin.products.filters.status",
    "admin.promos.columns.code",
    "admin.promos.columns.status",
    "admin.promos.filters.status",
    "admin.questions.columns.status",
    "admin.reviews.columns.status",
    "admin.shell.role.ADMIN",
    "admin.translations.fields.name",
  ]),
  fr: new Set([
    "header.menu",
    "common.total",
    "cart.total",
    "admin.attributes.columns.type",
    "admin.attributes.editor.type",
    "admin.attributes.filters.type",
    "admin.banners.preview.width",
    "admin.brands.columns.logo",
    "admin.brands.columns.slug",
    "admin.brands.editor.logo",
    "admin.categories.editor.image",
    "admin.categories.icons.smartphone",
    "admin.categories.moveDialog.position",
    "admin.dashboard.chart.total",
    "admin.nav.questions",
    "admin.pickupPoints.editor.lat",
    "admin.pickupPoints.editor.lng",
    "admin.productCsv.reference.code",
    "admin.productCsv.reference.id",
    "admin.products.columns.stock",
    "admin.products.editor.sections.images",
    "admin.products.editor.translations.descriptionField",
    "admin.products.editor.variants.stock",
    "admin.products.filters.lowStock",
    "admin.questions.columns.date",
    "admin.questions.columns.question",
    "admin.questions.detail.text",
    "admin.questions.detail.title",
    "admin.questions.title",
    "admin.reviews.columns.date",
    "admin.reviews.photosCount",
    "admin.shell.notifications",
    "admin.table.actions",
    "admin.table.pagination.label",
    "admin.translations.columns.actions",
    "admin.translations.fields.description",
  ]),
};

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_MESSAGES_DIR = join(ROOT, "messages");

const PLURAL_TYPES = new Set(["plural", "selectordinal"]);
const BRANCHED_TYPES = new Set(["plural", "selectordinal", "select"]);
const EXACT_SELECTOR = /^=\d+$/;
const ARG_NAME = /^(?:[A-Za-z_][\w]*|\d+)$/;

// ---------------------------------------------------------------------------
// Flatten nested message objects into "a.b.c" -> string
// ---------------------------------------------------------------------------
export function flatten(obj, onError, prefix = "", out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      if (Object.keys(v).length === 0) onError(`"${key}" is an empty object`);
      flatten(v, onError, key, out);
    } else if (typeof v === "string") {
      out.set(key, v);
    } else {
      const got = Array.isArray(v) ? "array" : v === null ? "null" : typeof v;
      onError(`"${key}" must be a string, got ${got}`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Minimal ICU MessageFormat analyzer
//   returns { args: Set<string>, blocks: [{ name, type, branches }], problems: string[], literal: string }
//   `literal` is the translatable text only: everything outside ICU arguments, including the
//   text inside plural/select branches (and apostrophe-quoted text), but not argument names,
//   types, styles or selectors.
// ---------------------------------------------------------------------------
export function analyzeIcu(message) {
  const args = new Set();
  const blocks = [];
  const problems = [];
  const n = message.length;
  let i = 0;
  let literal = "";

  const skipWs = () => {
    while (i < n && /\s/.test(message[i])) i += 1;
  };
  const readUntil = (stop) => {
    let s = "";
    while (i < n && !stop.includes(message[i])) s += message[i++];
    return s;
  };

  /** Skip ICU apostrophe quoting: two apostrophes = literal apostrophe; apostrophe + brace quotes special chars. */
  const consumeApostrophe = (inPlural) => {
    const next = message[i + 1];
    if (next === "'") {
      literal += "'";
      i += 2;
      return;
    }
    if (next === "{" || next === "}" || next === "|" || (inPlural && next === "#")) {
      i += 1; // opening quote; the quoted chars (first one included) are literal text
      while (i < n) {
        if (message[i] === "'") {
          if (message[i + 1] === "'") {
            literal += "'";
            i += 2;
            continue;
          }
          i += 1;
          return;
        }
        literal += message[i];
        i += 1;
      }
      return;
    }
    literal += "'";
    i += 1; // plain apostrophe inside words (Don't, l'article, ...)
  };

  /** Parses literal text + arguments. Returns true if stopped on an unmatched "}". */
  const parseMessage = (inPlural, nested) => {
    while (i < n) {
      const ch = message[i];
      if (ch === "'") {
        consumeApostrophe(inPlural);
        continue;
      }
      if (ch === "}") {
        if (nested) return true;
        problems.push(`unexpected "}" at offset ${i}`);
        i += 1;
        continue;
      }
      if (ch === "{") {
        i += 1;
        parseArgument();
        continue;
      }
      literal += ch;
      i += 1;
    }
    return false;
  };

  const parseArgument = () => {
    skipWs();
    const name = readUntil(",}").trim();
    if (!name) problems.push('empty argument "{}"');
    else if (!ARG_NAME.test(name)) problems.push(`invalid argument name "{${name}}"`);
    else args.add(name);

    skipWs();
    if (i >= n) {
      problems.push(`unterminated argument "{${name}"`);
      return;
    }
    if (message[i] === "}") {
      i += 1; // simple {name}
      return;
    }
    i += 1; // ","
    skipWs();
    const type = readUntil(",}").trim();
    skipWs();
    if (i >= n) {
      problems.push(`unterminated argument "{${name}, ${type}"`);
      return;
    }
    if (message[i] === "}") {
      i += 1; // {name, number} / {name, date}
      return;
    }
    i += 1; // ","

    if (BRANCHED_TYPES.has(type)) {
      parseBranches(name, type);
      return;
    }
    // Style argument, e.g. {d, date, short} or {n, number, ::currency/USD}
    let depth = 0;
    while (i < n) {
      const c = message[i++];
      if (c === "{") depth += 1;
      else if (c === "}") {
        if (depth === 0) return;
        depth -= 1;
      }
    }
    problems.push(`unterminated argument "{${name}, ${type}, ..."`);
  };

  const parseBranches = (name, type) => {
    const branches = [];
    const label = `${type} "${name}"`;
    for (;;) {
      skipWs();
      if (i >= n) {
        problems.push(`${label}: missing closing "}"`);
        return;
      }
      if (message[i] === "}") {
        i += 1;
        break;
      }
      if (message.startsWith("offset:", i)) {
        i += "offset:".length;
        skipWs();
        readUntil(" \t\r\n{");
        continue;
      }
      const selector = readUntil(" \t\r\n{").trim();
      skipWs();
      if (message[i] !== "{") {
        problems.push(`${label}: selector "${selector}" must be followed by "{"`);
        return;
      }
      i += 1;
      branches.push(selector);
      const closed = parseMessage(PLURAL_TYPES.has(type), true);
      if (!closed) {
        problems.push(`${label}: branch "${selector}" is not closed`);
        return;
      }
      i += 1; // "}"
    }
    blocks.push({ name, type, branches });
    if (!branches.includes("other")) {
      problems.push(`${label} has no "other" branch (has: ${branches.join(", ") || "none"})`);
    }
    if (PLURAL_TYPES.has(type)) {
      const bad = branches.filter(
        (b) => !EXACT_SELECTOR.test(b) && !/^(zero|one|two|few|many|other)$/.test(b),
      );
      if (bad.length) problems.push(`${label} has invalid categories: ${bad.join(", ")}`);
    }
  };

  parseMessage(false, false);
  return { args, blocks, problems, literal };
}

/** CLDR plural categories for a locale (e.g. ru -> one, few, many, other). */
export function pluralCategories(locale, type) {
  try {
    const kind = type === "selectordinal" ? "ordinal" : "cardinal";
    return new Set(new Intl.PluralRules(locale, { type: kind }).resolvedOptions().pluralCategories);
  } catch {
    return null;
  }
}

const hasLetters = (s) => /\p{L}/u.test(s);
const sortedList = (set) => [...set].sort().join(", ") || "(none)";

function checkCategories(locale, key, blocks, cats, fail) {
  if (!cats) return;
  for (const b of blocks) {
    if (!PLURAL_TYPES.has(b.type)) continue;
    const allowed = b.type === "selectordinal" ? pluralCategories(locale, "selectordinal") : cats;
    if (!allowed) continue;
    const unsupported = b.branches.filter((br) => !EXACT_SELECTOR.test(br) && !allowed.has(br));
    if (unsupported.length) {
      fail(
        locale,
        `${key}: ${b.type} "${b.name}" uses categories CLDR does not define for "${locale}": ` +
          `${unsupported.join(", ")} (allowed: ${[...allowed].join(", ")}, plus =N)`,
      );
    }
  }
}

function finish(errors, keyCount) {
  if (errors.length) {
    console.error(`i18n check FAILED — ${errors.length} problem${errors.length === 1 ? "" : "s"}:`);
    for (const line of errors) console.error(line);
    console.error(
      `\nCanonical file: messages/${CANONICAL}.json. Every locale must mirror its keys, nesting and ICU arguments.`,
    );
    return 1;
  }
  console.log(`i18n OK (${EXPECTED_LOCALES.length} locales, ${keyCount} keys)`);
  return 0;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
/** @param {string} [dirArg] optional messages directory (default: <repo>/messages) */
export function run(dirArg) {
  const messagesDir = dirArg ? resolve(dirArg) : DEFAULT_MESSAGES_DIR;
  const errors = [];
  const fail = (locale, msg) => errors.push(`  [${locale}] ${msg}`);

  const load = (locale) => {
    const file = join(messagesDir, `${locale}.json`);
    if (!existsSync(file)) {
      fail(locale, `file is missing: messages/${locale}.json`);
      return null;
    }
    try {
      let text = readFileSync(file, "utf8");
      if (text.charCodeAt(0) === 0xfeff) {
        console.warn(`  [${locale}] warning: messages/${locale}.json starts with a UTF-8 BOM; save without BOM`);
        text = text.slice(1);
      }
      return JSON.parse(text);
    } catch (e) {
      fail(locale, `invalid JSON — ${e.message}`);
      return null;
    }
  };

  // 1. File set must be exactly the expected locales.
  const present = existsSync(messagesDir)
    ? readdirSync(messagesDir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => f.slice(0, -".json".length))
    : [];
  for (const extra of present) {
    if (!EXPECTED_LOCALES.includes(extra)) {
      fail(
        extra,
        `unexpected file messages/${extra}.json — allowed locales: ${EXPECTED_LOCALES.join(", ")}`,
      );
    }
  }

  // 2. Canonical file.
  const en = load(CANONICAL);
  if (!en) {
    return finish(errors, 0);
  }
  const enFlat = flatten(en, (m) => fail(CANONICAL, m));
  const enIcu = new Map();
  const enCats = pluralCategories(CANONICAL, "plural");
  for (const [key, value] of enFlat) {
    if (value.trim() === "") fail(CANONICAL, `${key}: value is empty`);
    const info = analyzeIcu(value);
    for (const p of info.problems) fail(CANONICAL, `${key}: ${p}`);
    checkCategories(CANONICAL, key, info.blocks, enCats, fail);
    // translatable = en has letters outside its ICU arguments (branch text of plural/select counts)
    enIcu.set(key, { args: info.args, translatable: hasLetters(info.literal) });
  }

  // 3. Every other locale.
  for (const locale of EXPECTED_LOCALES) {
    if (locale === CANONICAL) continue;
    const data = load(locale);
    if (!data) continue;
    const flat = flatten(data, (m) => fail(locale, m));

    for (const key of enFlat.keys()) if (!flat.has(key)) fail(locale, `missing key: ${key}`);
    for (const key of flat.keys()) if (!enFlat.has(key)) fail(locale, `extra key not in en: ${key}`);

    const cats = pluralCategories(locale, "plural");
    for (const [key, value] of flat) {
      if (!enFlat.has(key)) continue;
      const enValue = enFlat.get(key);

      if (value.trim() === "") {
        fail(locale, `${key}: value is empty`);
        continue;
      }

      const info = analyzeIcu(value);
      for (const p of info.problems) fail(locale, `${key}: ${p}`);
      checkCategories(locale, key, info.blocks, cats, fail);

      const expected = enIcu.get(key);
      const missingArgs = [...expected.args].filter((a) => !info.args.has(a));
      const extraArgs = [...info.args].filter((a) => !expected.args.has(a));
      if (missingArgs.length || extraArgs.length) {
        fail(
          locale,
          `${key}: ICU arguments differ from en — expected {${sortedList(expected.args)}}, got {${sortedList(info.args)}}`,
        );
      }

      const allowedIdentical =
        IDENTICAL_ALLOWLIST.has(key) ||
        IDENTICAL_ALLOWLIST_BY_LOCALE[locale]?.has(key) ||
        IDENTICAL_ALLOWLIST_PREFIXES.some((prefix) => key.startsWith(prefix)) ||
        !expected.translatable;
      if (value === enValue && !allowedIdentical) {
        fail(locale, `${key}: value is identical to en ("${value}") — needs a real translation`);
      }
    }
  }

  return finish(errors, enFlat.size);
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  const a = resolve(process.argv[1]);
  const b = fileURLToPath(import.meta.url);
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
})();

if (isMain) process.exit(run(process.argv[2]));
