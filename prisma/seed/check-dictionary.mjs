#!/usr/bin/env node
/**
 * check-dictionary.mjs — validates prisma/seed/i18n/<locale>.json against en.json.
 *
 *   node prisma/seed/check-dictionary.mjs            # all locales found in the folder
 *   node prisma/seed/check-dictionary.mjs ru fr      # specific locales
 *
 * Checks: identical key paths, non-empty strings, slug format (a-z, 0-9, hyphens),
 * slug uniqueness among category siblings / product types / colors, and identical
 * ICU-style {placeholders} in every template. Exit code 1 on any problem.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "i18n");
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PLACEHOLDER = /\{([a-zA-Z]+)\}/g;

const read = (locale) => JSON.parse(readFileSync(join(DIR, `${locale}.json`), "utf8").replace(/^﻿/, ""));

const flatten = (obj, prefix = "", out = []) => {
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object") flatten(value, path, out);
    else out.push([path, value]);
  }
  return out;
};

const parentKey = (key, keys) => {
  let candidate = key;
  while (candidate.includes("-")) {
    candidate = candidate.slice(0, candidate.lastIndexOf("-"));
    if (keys.has(candidate)) return candidate;
  }
  return "";
};

const placeholders = (s) => [...s.matchAll(PLACEHOLDER)].map((m) => m[1]).sort().join(",");

const en = read("en");
const enFlat = flatten(en);
const enPaths = new Set(enFlat.map(([p]) => p));
const categoryKeys = new Set(Object.keys(en.categories));

const requested = process.argv.slice(2);
const locales = requested.length
  ? requested
  : readdirSync(DIR)
      .filter((f) => f.endsWith(".json") && f !== "en.json")
      .map((f) => f.replace(/\.json$/, ""));

let problems = 0;
const report = (locale, msg) => {
  problems += 1;
  console.log(`  [${locale}] ${msg}`);
};

for (const locale of locales) {
  if (!existsSync(join(DIR, `${locale}.json`))) {
    report(locale, "file is missing");
    continue;
  }
  let dict;
  try {
    dict = read(locale);
  } catch (error) {
    report(locale, `invalid JSON — ${error.message}`);
    continue;
  }
  const flat = flatten(dict);
  const paths = new Set(flat.map(([p]) => p));
  for (const p of enPaths) if (!paths.has(p)) report(locale, `missing key: ${p}`);
  for (const p of paths) if (!enPaths.has(p)) report(locale, `extra key: ${p}`);
  for (const [p, v] of flat) {
    if (typeof v !== "string") report(locale, `${p}: value must be a string`);
    else if (!v.trim()) report(locale, `${p}: empty value`);
    else if (p.endsWith(".slug") && !SLUG.test(v)) report(locale, `${p}: slug "${v}" must match ${SLUG}`);
  }

  // Category slugs: unique among siblings (the seed composes parent-slug + "-" + own-slug).
  const groups = new Map();
  for (const [key, entry] of Object.entries(dict.categories ?? {})) {
    const parent = parentKey(key, categoryKeys);
    const list = groups.get(parent) ?? [];
    list.push([key, entry.slug]);
    groups.set(parent, list);
  }
  for (const [parent, list] of groups) {
    const seen = new Map();
    for (const [key, slug] of list) {
      if (seen.has(slug)) report(locale, `categories.${key}: slug "${slug}" duplicates ${seen.get(slug)} (same parent "${parent || "root"}")`);
      seen.set(slug, `categories.${seen.get(slug) ?? key}`);
    }
  }
  for (const group of ["productTypes", "colors"]) {
    const seen = new Map();
    for (const [key, entry] of Object.entries(dict[group] ?? {})) {
      if (seen.has(entry.slug)) report(locale, `${group}.${key}: slug "${entry.slug}" duplicates ${group}.${seen.get(entry.slug)}`);
      seen.set(entry.slug, key);
    }
  }

  // Templates and unit formats: same placeholder set as en.
  for (const group of ["templates", "units"]) {
    for (const [key, enValue] of Object.entries(en[group] ?? {})) {
      const value = dict[group]?.[key];
      if (typeof value === "string" && placeholders(value) !== placeholders(enValue)) {
        report(locale, `${group}.${key}: placeholders {${placeholders(value)}} differ from en {${placeholders(enValue)}}`);
      }
    }
  }
}

if (problems) {
  console.log(`\nseed dictionary check FAILED — ${problems} problem(s) across ${locales.join(", ")}`);
  process.exit(1);
}
console.log(`seed dictionary OK (${locales.length} locale(s): ${locales.join(", ")}; ${enPaths.size} keys)`);
