#!/usr/bin/env node
/**
 * check-logical-props.mjs — fails when src/ uses physical-direction Tailwind classes
 * or CSS properties (ml-/mr-/pl-/pr-/left-/right-/text-left/rounded-l/border-l/float-left/…,
 * margin-left, left:, float: left, text-align: left, marginLeft, borderTopLeftRadius,
 * textAlign: "left", [left:0], [margin-left:…], …).
 *
 * We only use LOGICAL properties (ms-/me-/ps-/pe-/start-/end-/text-start/text-end/
 * rounded-s-/rounded-e-/border-s/border-e, margin-inline-start, inset-inline-end, …)
 * so RTL locales can be switched on later with zero refactor.
 *
 * Skipped on purpose: a line containing the marker `logical-ok`, comment / prose lines
 * (trimmed line starts with //, *, /* or a markdown heading "# "), and hits inside http(s) URLs.
 *
 * No dependencies. Run: node scripts/check-logical-props.mjs [dir]   (default: src/)
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_DIR = join(ROOT, "src");
export const EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".css", ".mdx"]);
export const SKIP_MARKER = "logical-ok";
const SKIP_DIRS = new Set(["node_modules", ".next", ".git"]);

// Comment / prose lines: //, *, /* and markdown headings ("#" followed by whitespace, so CSS id
// selectors such as "#hero {" are still scanned).
const COMMENT_LINE = /^\s*(?:\/\/|\*|\/\*|#+(?:\s|$))/;
// Hits inside a URL (e.g. https://example.com/pl-2) are ignored.
const URL_RE = /https?:\/\/\S*/g;

// Tailwind utility values: 4, px, auto, 1.5, 1/2, [12px], (--var), 2xl …  (never start uppercase,
// which keeps locale codes like "pl-PL" from matching)
const VALUE = String.raw`(?![A-Z])[\w\[\]./%()-]+`;

// camelCase inline-style keys: marginLeft, paddingRight, borderLeft, borderLeftWidth,
// borderTopLeftRadius, insetLeft, scrollMarginLeft, scrollPaddingRight …
// The prefix is required so icon / flag identifiers (ArrowLeft, alignLeft, isLeftHanded) never match;
// bare `left:` / `right:` keys are caught by the "physical CSS inset" rule below.
const CAMEL_KEY = String.raw`(?:margin|padding|border|inset|scrollMargin|scrollPadding)(?:Top|Bottom)?(?:Left|Right)(?:Radius|Width|Color|Style)?`;
// Object-key context: preceded by `{`, `,`, `;`, `(` or whitespace / line start, optionally quoted,
// and followed by `:`.
const KEY_BEFORE = String.raw`(?<=^|[{,;(\s])["']?`;
const KEY_AFTER = String.raw`["']?(?=\s*:)`;

/**
 * Every rule is { name, re (global), hint }.
 * (?<![\w-]) = not glued to a preceding word char or dash (so html-, xml-, scroll-ml- are
 * not matched by the plain margin rule; "sm:ml-4", "[&>*]:pl-2", "-ml-4" still are).
 */
export const RULES = [
  {
    name: "physical margin/padding",
    re: new RegExp(String.raw`(?<![\w-])-?(?:ml|mr|pl|pr)-${VALUE}`, "g"),
    hint: "ms-/me-/ps-/pe-",
  },
  {
    name: "physical inset",
    re: new RegExp(String.raw`(?<![\w-])-?(?:left|right)-${VALUE}`, "g"),
    hint: "start-/end-",
  },
  {
    name: "physical text alignment",
    re: /\btext-(?:left|right)\b/g,
    hint: "text-start/text-end",
  },
  {
    name: "physical float/clear utility",
    re: /(?<![\w-])(?:float|clear)-(?:left|right)\b/g,
    hint: "float-start/float-end, clear-start/clear-end",
  },
  {
    name: "physical corner radius",
    re: /\brounded-(?:tl|tr|bl|br|l|r)(?:-\w+)?\b/g,
    hint: "rounded-s-/rounded-e-/rounded-ss-/rounded-se-/rounded-es-/rounded-ee-",
  },
  {
    name: "physical border side",
    re: /\bborder-(?:l|r)(?:-\w+)?\b/g,
    hint: "border-s/border-e",
  },
  {
    name: "physical scroll margin/padding",
    re: new RegExp(String.raw`\bscroll-(?:ml|mr|pl|pr)-${VALUE}`, "g"),
    hint: "scroll-ms-/scroll-me-/scroll-ps-/scroll-pe-",
  },
  {
    name: "physical arbitrary property",
    re: /\[(?:(?:margin|padding|scroll-margin|scroll-padding|border)-(?:left|right)(?:-[a-z-]+)?|border-(?:top|bottom)-(?:left|right)-radius|left|right)\s*:[^\]]*\]|\[(?:text-align|float|clear|background-position)\s*:\s*(?:left|right)\b[^\]]*\]/g,
    hint: "the logical utility (ms-/ps-/start-/text-start/…) or [margin-inline-start:…], [inset-inline-start:…], [text-align:start], [float:inline-start], …",
  },
  {
    name: "physical CSS property",
    re: /\b(?:margin|padding|border)-(?:left|right)\b/g,
    hint: "margin-inline-start/end, padding-inline-start/end, border-inline-start/end",
  },
  {
    name: "physical CSS corner radius",
    re: /\bborder-(?:top|bottom)-(?:left|right)-radius\b/g,
    hint: "border-start-start-radius / border-start-end-radius / border-end-start-radius / border-end-end-radius",
  },
  {
    name: "physical CSS inset",
    // anywhere on the line; not glued to a word/dash (copyright:, margin-left:) and not a ternary
    // branch (`cond ? left : right`)
    re: /(?<![\w-])(?<!\?\s*)(?:left|right)\s*:/g,
    hint: "inset-inline-start / inset-inline-end (JS: insetInlineStart / insetInlineEnd)",
  },
  {
    name: "physical text-align",
    re: /\btext-align\s*:\s*(?:left|right)\b/g,
    hint: "text-align: start / end",
  },
  {
    name: "physical CSS float/clear",
    re: /\b(?:float|clear)\s*:\s*(?:left|right)\b/g,
    hint: "float: inline-start / inline-end, clear: inline-start / inline-end",
  },
  {
    name: "physical CSS background-position",
    re: /\bbackground-position\s*:[^;{}"']*?\b(?:left|right)\b/g,
    hint: "center, a direction-aware custom property, or an [dir=rtl] override (no logical keyword exists)",
  },
  {
    name: "physical inline-style property",
    re: new RegExp(`${KEY_BEFORE}${CAMEL_KEY}${KEY_AFTER}`, "g"),
    hint: "marginInlineStart/End, paddingInlineStart/End, borderInlineStart/End, insetInlineStart/End, borderStartStartRadius/…, scrollMarginInlineStart/End",
  },
  {
    name: "physical inline-style value",
    re: /\b(?:textAlign|float|clear)\s*:\s*["'](?:left|right)["']/g,
    hint: 'textAlign: "start" / "end", float: "inline-start" / "inline-end", clear: "inline-start" / "inline-end"',
  },
];

/** Returns [{ index, text, hint }] for one line, overlapping hits de-duplicated. */
export function scanLine(line) {
  if (line.includes(SKIP_MARKER) || COMMENT_LINE.test(line)) return [];
  const urls = [...line.matchAll(URL_RE)].map((m) => [m.index, m.index + m[0].length]);
  const inUrl = (i) => urls.some(([s, e]) => i >= s && i < e);
  const hits = [];
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    for (const m of line.matchAll(rule.re)) {
      if (inUrl(m.index)) continue;
      const text = m[0].trim().replace(/^(["'])(.*)\1$/, "$2"); // drop quotes around a quoted key
      hits.push({ index: m.index, end: m.index + m[0].length, text, hint: rule.hint, rule: rule.name });
    }
  }
  hits.sort((a, b) => a.index - b.index || b.end - a.end);
  const out = [];
  let coveredUntil = -1;
  for (const h of hits) {
    if (h.index < coveredUntil) continue; // nested inside a previous match
    out.push(h);
    coveredUntil = h.end;
  }
  return out;
}

function* walk(dir) {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(full);
    } else if (entry.isFile() && EXTENSIONS.has(extname(entry.name))) {
      yield full;
    }
  }
}

/** @param {string} [dirArg] optional directory to scan (default: <repo>/src) */
export function run(dirArg) {
  const scanDir = dirArg ? resolve(dirArg) : DEFAULT_DIR;
  if (!existsSync(scanDir) || !statSync(scanDir).isDirectory()) {
    console.log(`logical props OK (0 files) — ${dirArg || "src/"} does not exist yet`);
    return 0;
  }
  // Paths are shown relative to the repo root; for a directory outside it, relative to that directory.
  const relFile = (file) => {
    const r = relative(ROOT, file);
    return (isAbsolute(r) || r.startsWith("..") ? relative(scanDir, file) : r).split(sep).join("/");
  };

  let fileCount = 0;
  const findings = [];
  for (const file of walk(scanDir)) {
    fileCount += 1;
    const rel = relFile(file);
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, idx) => {
      for (const hit of scanLine(line)) {
        findings.push({ rel, line: idx + 1, snippet: line.trim(), ...hit });
      }
    });
  }

  if (findings.length) {
    console.error(`logical props check FAILED — ${findings.length} physical-direction usage${findings.length === 1 ? "" : "s"}:\n`);
    for (const f of findings) {
      const snippet = f.snippet.length > 140 ? `${f.snippet.slice(0, 137)}…` : f.snippet;
      console.error(`${f.rel}:${f.line}: ${snippet}`);
      console.error(`    found "${f.text}" (${f.rule}) → use ${f.hint}`);
    }
    console.error(
      "\nUse logical utilities only: ms-/me-/ps-/pe-/start-/end-/text-start/text-end/rounded-s-/rounded-e-/border-s/border-e/float-start/float-end" +
        " (CSS: margin-inline-*, padding-inline-*, inset-inline-*, border-inline-*, text-align: start/end, float: inline-start/end;" +
        " inline styles: marginInlineStart, insetInlineEnd, textAlign: \"start\", …)." +
        `\nIf a physical value is truly intended (e.g. a non-directional icon), add the marker "${SKIP_MARKER}" to that line.`,
    );
    return 1;
  }

  console.log(`logical props OK (${fileCount} files)`);
  return 0;
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  const a = resolve(process.argv[1]);
  const b = fileURLToPath(import.meta.url);
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
})();

if (isMain) process.exit(run(process.argv[2]));
