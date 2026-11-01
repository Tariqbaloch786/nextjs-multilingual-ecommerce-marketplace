/**
 * Pure text edits behind the RichTextEditor toolbar (isomorphic, no React).
 * Each command takes the textarea value and selection and returns a minimal
 * replacement (`from`/`to`/`insert`) plus the selection to restore, so the
 * editor can apply it with the browser's undo-friendly insertText.
 */

export interface TextSelection {
  value: string;
  start: number;
  end: number;
}

export interface TextEdit {
  /** Replace value.slice(from, to) … */
  from: number;
  to: number;
  /** … with this text. */
  insert: string;
  /** Selection after the edit (in the new value). */
  selectionStart: number;
  selectionEnd: number;
}

export type InlineMarker = "**" | "*";
export type LinePrefixKind = "heading" | "bullet" | "ordered";

/** Applies an edit to a string. */
export function applyEdit(value: string, edit: TextEdit): string {
  return value.slice(0, edit.from) + edit.insert + value.slice(edit.to);
}

/** Whether the marker found around [start, end) is really `marker` (a "*" next to "**" belongs to bold). */
function surroundedBy(value: string, start: number, end: number, marker: InlineMarker): boolean {
  const m = marker.length;
  if (value.slice(start - m, start) !== marker || value.slice(end, end + m) !== marker) return false;
  if (marker === "*") {
    const beforeIsStar = value[start - 2] === "*";
    const afterIsStar = value[end + 1] === "*";
    // "**x**" around x is bold, not italic; "***x***" is both.
    if (beforeIsStar !== afterIsStar) return false;
    if (beforeIsStar && afterIsStar && value[start - 3] !== "*") return false;
  }
  return true;
}

/**
 * Toggles **bold** / *italic* around the selection. Without a selection it
 * inserts the markers around `placeholder` and selects the placeholder.
 * Surrounding whitespace of the selection stays outside the markers.
 */
export function toggleInline(selection: TextSelection, marker: InlineMarker, placeholder: string): TextEdit {
  const { value } = selection;
  let start = Math.min(selection.start, selection.end);
  let end = Math.max(selection.start, selection.end);
  while (start < end && /\s/.test(value[start])) start += 1;
  while (end > start && /\s/.test(value[end - 1])) end -= 1;
  const m = marker.length;
  const selected = value.slice(start, end);

  if (selected.length > 0 && surroundedBy(value, start, end, marker)) {
    return { from: start - m, to: end + m, insert: selected, selectionStart: start - m, selectionEnd: end - m };
  }
  if (selected.length >= 2 * m + 1 && selected.startsWith(marker) && selected.endsWith(marker) && !(marker === "*" && selected.startsWith("**") !== selected.endsWith("**"))) {
    const inner = selected.slice(m, selected.length - m);
    return { from: start, to: end, insert: inner, selectionStart: start, selectionEnd: start + inner.length };
  }
  const text = selected.length > 0 ? selected : placeholder;
  return { from: start, to: end, insert: `${marker}${text}${marker}`, selectionStart: start + m, selectionEnd: start + m + text.length };
}

const PREFIX_PATTERNS: Record<LinePrefixKind, RegExp> = {
  heading: /^#{1,6}[ \t]+/,
  bullet: /^[-*+][ \t]+/,
  ordered: /^\d{1,9}[.)][ \t]+/,
};
const ANY_PREFIX = /^(?:#{1,6}|[-*+]|\d{1,9}[.)])[ \t]+/;

/**
 * Toggles a line prefix ("## ", "- ", "1. ") on every line touched by the
 * selection. When all non-empty lines already have it, it is removed;
 * otherwise other prefixes are replaced and numbering restarts at 1.
 */
export function toggleLinePrefix(selection: TextSelection, kind: LinePrefixKind): TextEdit {
  const { value } = selection;
  const start = Math.min(selection.start, selection.end);
  const end = Math.max(selection.start, selection.end);
  const from = value.lastIndexOf("\n", start - 1) + 1;
  const searchEnd = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const nextBreak = value.indexOf("\n", searchEnd);
  const to = nextBreak < 0 ? value.length : nextBreak;
  const lines = value.slice(from, to).split("\n");
  const pattern = PREFIX_PATTERNS[kind];
  const nonEmpty = lines.filter((line) => line.trim() !== "");
  const remove = nonEmpty.length > 0 && nonEmpty.every((line) => pattern.test(line));

  let counter = 0;
  const updated = lines.map((line) => {
    if (line.trim() === "") return line;
    if (remove) return line.replace(pattern, "");
    const bare = line.replace(ANY_PREFIX, "");
    counter += 1;
    return (kind === "heading" ? "## " : kind === "bullet" ? "- " : `${counter}. `) + bare;
  });
  const insert = updated.join("\n");
  if (start === end && lines.length === 1) {
    // Keep the caret at the same place in the text (shifted by the prefix change).
    const delta = insert.length - (to - from);
    const caret = Math.max(from, Math.min(from + insert.length, start + delta));
    return { from, to, insert, selectionStart: caret, selectionEnd: caret };
  }
  return { from, to, insert, selectionStart: from, selectionEnd: from + insert.length };
}

/** Escapes characters that would end or nest a link label. */
export function escapeLinkLabel(label: string): string {
  return label.replace(/([\\[\]])/g, "\\$1").replace(/\s*\n\s*/g, " ");
}

/** Percent-encodes characters that would end the link target early. */
export function encodeLinkTarget(url: string): string {
  return url.trim().replace(/\(/g, "%28").replace(/\)/g, "%29");
}

/**
 * Replaces the selection with "[label](url)". The label is the selected text,
 * else `label`, else the URL itself. The caller validates `url` first
 * (`isSafeRichTextUrl`). The caret ends after the link.
 */
export function insertLink(selection: TextSelection, url: string, label?: string): TextEdit {
  const start = Math.min(selection.start, selection.end);
  const end = Math.max(selection.start, selection.end);
  const selected = selection.value.slice(start, end).trim();
  const text = escapeLinkLabel(selected || label?.trim() || url.trim());
  const insert = `[${text}](${encodeLinkTarget(url)})`;
  return { from: start, to: end, insert, selectionStart: start + insert.length, selectionEnd: start + insert.length };
}
