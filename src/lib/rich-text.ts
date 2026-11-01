/**
 * Safe Markdown subset used for product (and other long) descriptions.
 * Client- and server-safe, no dependencies. The parser returns an AST that
 * `<RichText>` (src/components/RichText.tsx) renders as React elements, so
 * nothing is ever injected as HTML: raw HTML and entities stay literal text.
 *
 * Supported syntax
 *   Paragraphs   separated by one or more blank lines; single newlines stay
 *                inside the paragraph (rendered as a space, like before).
 *   Headings     "# " / "## " (level 1) and "### " … "###### " (level 2).
 *   Lists        "- ", "* " or "+ " (bullets); "1. " or "1) " (numbered).
 *                Non-blank lines after an item continue that item.
 *   Inline       **bold**, *italic* (nestable, max depth 4),
 *                [label](url) where url is http(s)://… , /path or #anchor
 *                (anything else, e.g. javascript:, renders the label only).
 *   Escapes      a backslash before ASCII punctuation makes it literal: \*, \[, \#, \\.
 *
 * Plain text (the seeded descriptions: paragraphs separated by blank lines)
 * parses to one `paragraph` per block with the text unchanged.
 */

export type RichInline =
  | { type: "text"; value: string }
  | { type: "strong"; children: RichInline[] }
  | { type: "em"; children: RichInline[] }
  | { type: "link"; href: string; external: boolean; children: RichInline[] };

export type RichBlock =
  | { type: "paragraph"; children: RichInline[] }
  /** Level 1 = "#"/"##", level 2 = "###" and deeper (the renderer maps them to h3/h4 by default). */
  | { type: "heading"; level: 1 | 2; children: RichInline[] }
  | { type: "list"; ordered: boolean; start: number; items: RichInline[][] };

export interface RichDocument {
  blocks: RichBlock[];
}

/** Longest href accepted in a link. */
export const MAX_RICH_TEXT_URL_LENGTH = 2048;
/** Inline nesting limit (bold inside italic inside a link …). */
const MAX_INLINE_DEPTH = 4;
/** Scan steps per document before markers are no longer interpreted (keeps pathological input linear). */
const SCAN_BUDGET = 400_000;

const UNSAFE_URL_CHARACTERS = /[\u0000- \u007f\\<>"'`]/;

/**
 * Validates a link target: absolute http(s) URLs (normalised by `URL`),
 * root-relative paths ("/p/x", not "//host") and fragments ("#specs").
 * Whitespace, control characters, quotes, angle brackets and backslashes are
 * rejected outright, so "java\tscript:", "JaVaScRiPt:" and "/\evil" never pass.
 */
export function safeRichTextHref(url: string): { href: string; external: boolean } | null {
  if (url.length === 0 || url.length > MAX_RICH_TEXT_URL_LENGTH || UNSAFE_URL_CHARACTERS.test(url)) return null;
  if (url.startsWith("#")) return { href: url, external: false };
  if (url.startsWith("/")) return url.startsWith("//") ? null : { href: url, external: false };
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const parsed = new URL(url);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.hostname === "") return null;
    return { href: parsed.href, external: true };
  } catch {
    return null;
  }
}

/** Convenience boolean form of `safeRichTextHref` (used by the editor's link dialog). */
export function isSafeRichTextUrl(url: string): boolean {
  return safeRichTextHref(url.trim()) !== null;
}

/* ------------------------------------------------------------------ */
/* Block level                                                         */
/* ------------------------------------------------------------------ */

const BLANK_LINE = /^[ \t]*$/;
const HEADING_LINE = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const BULLET_LINE = /^ {0,3}[-*+][ \t]+(.*)$/;
const ORDERED_LINE = /^ {0,3}(\d{1,9})[.)][ \t]+(.*)$/;

interface Budget {
  steps: number;
}

type OpenBlock = { kind: "paragraph"; lines: string[] } | { kind: "list"; ordered: boolean; start: number; items: string[][] } | null;

/** Parses rich text into blocks. Never throws; `null`/`undefined` give an empty document. */
export function parseRichText(text: string | null | undefined): RichDocument {
  const blocks: RichBlock[] = [];
  if (typeof text !== "string" || text.length === 0) return { blocks };
  const budget: Budget = { steps: SCAN_BUDGET };
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  // Asserted (not annotated) so TypeScript does not narrow it to null: flush() reassigns it.
  let open = null as OpenBlock;

  const flush = () => {
    if (open?.kind === "paragraph") {
      blocks.push({ type: "paragraph", children: parseInline(open.lines.join("\n"), budget) });
    } else if (open?.kind === "list") {
      blocks.push({
        type: "list",
        ordered: open.ordered,
        start: open.start,
        items: open.items.map((itemLines) => parseInline(itemLines.join("\n"), budget)),
      });
    }
    open = null;
  };

  for (const line of lines) {
    if (BLANK_LINE.test(line)) {
      flush();
      continue;
    }
    const heading = HEADING_LINE.exec(line);
    if (heading && heading[2].length > 0) {
      flush();
      blocks.push({ type: "heading", level: heading[1].length <= 2 ? 1 : 2, children: parseInline(heading[2], budget) });
      continue;
    }
    const bullet = BULLET_LINE.exec(line);
    const ordered = bullet ? null : ORDERED_LINE.exec(line);
    // CommonMark: inside a paragraph only bullets and lists starting at 1 begin a list ("… in\n2024. we" stays text).
    const item: { ordered: boolean; number: number; content: string } | null = bullet
      ? { ordered: false, number: 1, content: bullet[1] }
      : ordered && (open?.kind !== "paragraph" || Number(ordered[1]) === 1)
        ? { ordered: true, number: Number(ordered[1]), content: ordered[2] }
        : null;
    if (item) {
      const current = open;
      if (current?.kind === "list" && current.ordered === item.ordered) {
        current.items.push([item.content]);
      } else {
        flush();
        open = { kind: "list", ordered: item.ordered, start: item.number, items: [[item.content]] };
      }
      continue;
    }
    const current = open;
    if (current?.kind === "list") {
      // Continuation (indented or lazy) of the last item.
      current.items[current.items.length - 1].push(line.replace(/^[ \t]+/, ""));
    } else if (current?.kind === "paragraph") {
      current.lines.push(line);
    } else {
      open = { kind: "paragraph", lines: [line] };
    }
  }
  flush();
  return { blocks };
}

/* ------------------------------------------------------------------ */
/* Inline level                                                        */
/* ------------------------------------------------------------------ */

const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;
const isWhitespace = (character: string | undefined) => character === undefined || /\s/.test(character);

function pushText(nodes: RichInline[], value: string) {
  if (value === "") return;
  const last = nodes[nodes.length - 1];
  if (last?.type === "text") last.value += value;
  else nodes.push({ type: "text", value });
}

/** Index of the "**" that closes a strong span opened before `from`, or -1. */
function findStrongClose(src: string, from: number, budget: Budget): number {
  for (let k = from; k < src.length - 1; k += 1) {
    if (--budget.steps <= 0) return -1;
    if (src[k] === "\\" && ASCII_PUNCTUATION.test(src[k + 1] ?? "")) {
      k += 1;
      continue;
    }
    if (src[k] === "*" && src[k + 1] === "*" && k > from && !isWhitespace(src[k - 1])) {
      // "***x***": close on the LAST two asterisks so the inner "*x*" stays italic.
      return src[k + 2] === "*" ? k + 1 : k;
    }
  }
  return -1;
}

/** Index of the single "*" that closes an italic span opened before `from`, or -1 ("**" pairs are skipped). */
function findEmClose(src: string, from: number, budget: Budget): number {
  for (let k = from; k < src.length; k += 1) {
    if (--budget.steps <= 0) return -1;
    if (src[k] === "\\" && ASCII_PUNCTUATION.test(src[k + 1] ?? "")) {
      k += 1;
      continue;
    }
    if (src[k] !== "*") continue;
    if (src[k + 1] === "*") {
      k += 1; // a nested strong delimiter
      continue;
    }
    if (k > from && !isWhitespace(src[k - 1])) return k;
  }
  return -1;
}

/** For "[label](url)" starting at `open`: label end (the "]") and url end (the ")"), or null. */
function findLink(src: string, open: number, budget: Budget): { labelEnd: number; urlEnd: number } | null {
  let depth = 0;
  let labelEnd = -1;
  for (let k = open + 1; k < src.length; k += 1) {
    if (--budget.steps <= 0) return null;
    const character = src[k];
    if (character === "\\" && ASCII_PUNCTUATION.test(src[k + 1] ?? "")) {
      k += 1;
      continue;
    }
    if (character === "\n" && src[k + 1] === "\n") return null;
    if (character === "[") depth += 1;
    else if (character === "]") {
      if (depth === 0) {
        labelEnd = k;
        break;
      }
      depth -= 1;
    }
  }
  if (labelEnd < 0 || src[labelEnd + 1] !== "(") return null;
  for (let k = labelEnd + 2; k < src.length && k - labelEnd <= MAX_RICH_TEXT_URL_LENGTH + 2; k += 1) {
    if (--budget.steps <= 0) return null;
    const character = src[k];
    if (character === ")") return k > labelEnd + 2 ? { labelEnd, urlEnd: k } : null;
    if (/\s/.test(character) || character === "(") return null;
  }
  return null;
}

function parseInline(src: string, budget: Budget, depth = 0, inLink = false): RichInline[] {
  const nodes: RichInline[] = [];
  let buffer = "";
  const flushText = () => {
    pushText(nodes, buffer);
    buffer = "";
  };

  let i = 0;
  while (i < src.length) {
    const character = src[i];

    if (character === "\\" && ASCII_PUNCTUATION.test(src[i + 1] ?? "")) {
      buffer += src[i + 1];
      i += 2;
      continue;
    }

    if (character === "*" && depth < MAX_INLINE_DEPTH && budget.steps > 0) {
      if (src[i + 1] === "*" && !isWhitespace(src[i + 2])) {
        const close = findStrongClose(src, i + 2, budget);
        if (close > i + 2) {
          flushText();
          nodes.push({ type: "strong", children: parseInline(src.slice(i + 2, close), budget, depth + 1, inLink) });
          i = close + 2;
          continue;
        }
      }
      if (!isWhitespace(src[i + 1])) {
        const close = findEmClose(src, i + 1, budget);
        if (close > i + 1) {
          flushText();
          nodes.push({ type: "em", children: parseInline(src.slice(i + 1, close), budget, depth + 1, inLink) });
          i = close + 1;
          continue;
        }
      }
      buffer += character;
      i += 1;
      continue;
    }

    if (character === "[" && !inLink && depth < MAX_INLINE_DEPTH && budget.steps > 0) {
      const link = findLink(src, i, budget);
      if (link) {
        flushText();
        const children = parseInline(src.slice(i + 1, link.labelEnd), budget, depth + 1, true);
        const target = safeRichTextHref(src.slice(link.labelEnd + 2, link.urlEnd));
        if (target) nodes.push({ type: "link", href: target.href, external: target.external, children });
        else {
          // Unsafe target: keep the label, drop the link.
          for (const child of children) {
            if (child.type === "text") pushText(nodes, child.value);
            else nodes.push(child);
          }
        }
        i = link.urlEnd + 1;
        continue;
      }
    }

    buffer += character;
    i += 1;
  }
  flushText();
  return nodes;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function inlineText(nodes: readonly RichInline[]): string {
  return nodes.map((node) => (node.type === "text" ? node.value : inlineText(node.children))).join("");
}

/**
 * Text without markup (for meta descriptions, JSON-LD, search snippets):
 * blocks separated by a blank line, list items by a newline, link targets dropped.
 */
export function richTextToPlainText(text: string | null | undefined): string {
  return parseRichText(text)
    .blocks.map((block) => (block.type === "list" ? block.items.map(inlineText).join("\n") : inlineText(block.children)))
    .join("\n\n");
}

/** Whether the text uses any markup beyond plain paragraphs (headings, lists, emphasis, links). */
export function hasRichFormatting(text: string | null | undefined): boolean {
  return parseRichText(text).blocks.some(
    (block) => block.type !== "paragraph" || block.children.some((node) => node.type !== "text"),
  );
}
