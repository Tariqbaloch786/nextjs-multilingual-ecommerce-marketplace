/**
 * RFC 4180 CSV parsing and writing (isomorphic, no dependencies).
 *
 *   parseCsv(text, options?)          → string[][]                 rows of fields
 *   parseCsvRecords(text, options?)   → { headers, records }       first row = header, values by header
 *   detectCsvDelimiter(text)          → "," | ";" | "\t"           from the first record (Excel in de/fr/ru uses ";")
 *   toCsv(rows, columns, options?)    → string                     objects → CSV with a header row
 *   stringifyCsv(rows, options?)      → string                     raw rows → CSV
 *   stripFormulaEscape(value)                                      undoes the export's formula escaping
 *
 * Parsing: optional UTF-8 BOM, CRLF / LF / CR line breaks, quoted fields with
 * embedded delimiters, quotes ("" → ") and line breaks, a final line break or
 * blank lines (skipped by default). A stray quote inside an UNquoted field is
 * kept literally (as Excel does); text after a closing quote or an unclosed
 * quote throws CsvParseError with the 1-based line and column.
 *
 * Writing: fields that contain the delimiter, a quote, CR/LF or leading /
 * trailing whitespace are quoted. Strings that a spreadsheet would run as a
 * formula (starting with = + - @ TAB CR) are prefixed with an apostrophe by
 * default (CSV injection, OWASP) — numbers are never escaped; importers pass
 * `unescapeFormulas: true` (or call stripFormulaEscape) to read them back.
 * Numbers are written with "." and no grouping (machine-readable, not localised).
 */

export type CsvDelimiter = "," | ";" | "\t";

export type CsvParseErrorCode =
  | "unterminated_quote"
  | "unexpected_character"
  | "too_many_rows"
  | "field_too_long"
  | "empty"
  | "duplicate_header"
  | "missing_header"
  | "too_many_fields";

/** A malformed CSV document. `line` / `column` are 1-based positions in the input text. */
export class CsvParseError extends Error {
  readonly code: CsvParseErrorCode;
  readonly line: number;
  readonly column: number | null;
  /** E.g. the duplicate or missing header name. */
  readonly detail: string | null;

  constructor(code: CsvParseErrorCode, line: number, column: number | null = null, detail: string | null = null) {
    super(`CSV ${code} at line ${line}${column === null ? "" : `, column ${column}`}${detail === null ? "" : ` (${detail})`}`);
    this.name = "CsvParseError";
    this.code = code;
    this.line = line;
    this.column = column;
    this.detail = detail;
  }
}

export interface ParseCsvOptions {
  /** Field separator; "auto" picks the most frequent of , ; TAB in the first record. Default ",". */
  delimiter?: CsvDelimiter | "auto";
  /** Drop lines that contain nothing at all (not even ""). Default true. */
  skipEmptyLines?: boolean;
  /** Throw `too_many_rows` beyond this many rows (header included). Default unlimited. */
  maxRows?: number;
  /** Throw `field_too_long` for a longer field. Default 1,000,000 characters. */
  maxFieldLength?: number;
  /** Apply stripFormulaEscape to every field (for files written by toCsv). Default false. */
  unescapeFormulas?: boolean;
}

/** A parsed row with the line it starts on (1-based). */
export interface CsvRow {
  line: number;
  fields: string[];
}

const BOM = "﻿";
const FORMULA_START = /^[=+\-@\t\r]/;
const DEFAULT_MAX_FIELD_LENGTH = 1_000_000;

/** Undoes toCsv's formula escaping: "'=SUM(A1)" → "=SUM(A1)"; anything else is returned unchanged. */
export function stripFormulaEscape(value: string): string {
  return value.length > 1 && value[0] === "'" && FORMULA_START.test(value.slice(1)) ? value.slice(1) : value;
}

function stripBom(text: string): string {
  return text.startsWith(BOM) ? text.slice(1) : text;
}

/** Most frequent of `,` `;` TAB outside quotes in the first record (ties and none → ","). */
export function detectCsvDelimiter(text: string): CsvDelimiter {
  const source = stripBom(text);
  const counts: Record<CsvDelimiter, number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i];
    if (c === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (c === "\n" || c === "\r")) break;
    else if (!inQuotes && (c === "," || c === ";" || c === "\t")) counts[c] += 1;
  }
  let best: CsvDelimiter = ",";
  for (const candidate of [";", "\t"] as const) if (counts[candidate] > counts[best]) best = candidate;
  return best;
}

/** Rows with their starting line numbers (see parseCsv). */
export function parseCsvRows(text: string, options: ParseCsvOptions = {}): CsvRow[] {
  const source = stripBom(text);
  const delimiter = options.delimiter === undefined ? "," : options.delimiter === "auto" ? detectCsvDelimiter(source) : options.delimiter;
  const skipEmptyLines = options.skipEmptyLines ?? true;
  const maxRows = options.maxRows ?? Number.POSITIVE_INFINITY;
  const maxFieldLength = options.maxFieldLength ?? DEFAULT_MAX_FIELD_LENGTH;
  const unescape = options.unescapeFormulas ?? false;

  const rows: CsvRow[] = [];
  let fields: string[] = [];
  let field = "";
  let fieldQuoted = false; // the current field started with a quote
  let rowHasQuoted = false; // any field of the current row was quoted ("" is a value, not a blank line)
  let inQuotes = false;
  let afterClosingQuote = false;
  let line = 1;
  let lineStart = 0;
  let rowLine = 1;
  let quoteLine = 1;
  let quoteColumn = 1;

  const column = (index: number): number => index - lineStart + 1;
  const append = (chunk: string, index: number): void => {
    field += chunk;
    if (field.length > maxFieldLength) throw new CsvParseError("field_too_long", line, column(index));
  };
  const endField = (): void => {
    fields.push(unescape ? stripFormulaEscape(field) : field);
    if (fieldQuoted) rowHasQuoted = true;
    field = "";
    fieldQuoted = false;
    afterClosingQuote = false;
  };
  const endRow = (): void => {
    const blank = fields.length === 1 && fields[0] === "" && !rowHasQuoted;
    if (!(blank && skipEmptyLines)) {
      if (rows.length >= maxRows) throw new CsvParseError("too_many_rows", rowLine);
      rows.push({ line: rowLine, fields });
    }
    fields = [];
    rowHasQuoted = false;
  };

  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (inQuotes) {
      if (c === '"') {
        if (source[i + 1] === '"') {
          append('"', i);
          i += 2;
        } else {
          inQuotes = false;
          afterClosingQuote = true;
          i += 1;
        }
        continue;
      }
      append(c, i);
      // Line breaks inside a quoted field are kept verbatim but still advance the line counter.
      if (c === "\n" || (c === "\r" && source[i + 1] !== "\n")) {
        line += 1;
        lineStart = i + 1;
      }
      i += 1;
      continue;
    }

    if (c === delimiter) {
      endField();
      i += 1;
      continue;
    }
    if (c === "\r" || c === "\n") {
      endField();
      endRow();
      i += c === "\r" && source[i + 1] === "\n" ? 2 : 1;
      line += 1;
      lineStart = i;
      rowLine = line;
      continue;
    }
    if (afterClosingQuote) throw new CsvParseError("unexpected_character", line, column(i));
    if (c === '"' && field === "" && !fieldQuoted) {
      inQuotes = true;
      fieldQuoted = true;
      quoteLine = line;
      quoteColumn = column(i);
      i += 1;
      continue;
    }
    append(c, i); // includes a literal quote inside an unquoted field
    i += 1;
  }

  if (inQuotes) throw new CsvParseError("unterminated_quote", quoteLine, quoteColumn);
  // Last record without a final line break.
  if (field !== "" || fieldQuoted || fields.length > 0) {
    endField();
    endRow();
  }
  return rows;
}

/** Parses CSV text into rows of string fields (see the module comment for the accepted syntax). */
export function parseCsv(text: string, options: ParseCsvOptions = {}): string[][] {
  return parseCsvRows(text, options).map((row) => row.fields);
}

export interface ParseCsvRecordsOptions extends ParseCsvOptions {
  /** Header names that must be present (after trimming); otherwise CsvParseError("missing_header", detail = name). */
  requiredHeaders?: readonly string[];
}

export interface CsvRecord {
  /** Line the record starts on (1-based; the header is line 1 unless blank lines precede it). */
  line: number;
  /** Values by (trimmed) header name; missing trailing fields are "". */
  values: Record<string, string>;
}

export interface CsvRecordsResult {
  headers: string[];
  records: CsvRecord[];
}

/**
 * Parses CSV whose first row is a header. Header names are trimmed; columns
 * with an empty header are ignored; duplicate headers throw. A row with fewer
 * fields gets "" for the rest; extra NON-empty fields throw `too_many_fields`.
 */
export function parseCsvRecords(text: string, options: ParseCsvRecordsOptions = {}): CsvRecordsResult {
  const rows = parseCsvRows(text, options);
  const [headerRow, ...dataRows] = rows;
  if (!headerRow) throw new CsvParseError("empty", 1);
  const headers = headerRow.fields.map((name) => name.trim());
  const seen = new Set<string>();
  for (const name of headers) {
    if (name === "") continue;
    if (seen.has(name)) throw new CsvParseError("duplicate_header", headerRow.line, null, name);
    seen.add(name);
  }
  for (const name of options.requiredHeaders ?? []) {
    if (!seen.has(name)) throw new CsvParseError("missing_header", headerRow.line, null, name);
  }
  const records = dataRows.map((row): CsvRecord => {
    if (row.fields.length > headers.length && row.fields.slice(headers.length).some((value) => value !== "")) {
      throw new CsvParseError("too_many_fields", row.line, null, String(row.fields.length));
    }
    // Object.fromEntries defines own properties, so a "__proto__" header cannot pollute prototypes.
    const values = Object.fromEntries(
      headers.flatMap((name, index) => (name === "" ? [] : [[name, row.fields[index] ?? ""] as const])),
    );
    return { line: row.line, values };
  });
  return { headers: headers.filter((name) => name !== ""), records };
}

export type CsvValue = string | number | bigint | boolean | Date | null | undefined;

export interface CsvColumn<TRow> {
  header: string;
  value: (row: TRow) => CsvValue;
}

export interface ToCsvOptions {
  /** Default ",". */
  delimiter?: CsvDelimiter;
  /** Default "\r\n" (RFC 4180). */
  newline?: "\r\n" | "\n";
  /** Prefix a UTF-8 BOM so Excel detects the encoding (recommended for downloads). Default false. */
  bom?: boolean;
  /** Apostrophe-prefix strings starting with = + - @ TAB CR. Default true. */
  escapeFormulas?: boolean;
}

function formatValue(value: CsvValue, escapeFormulas: boolean): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return escapeFormulas && FORMULA_START.test(value) ? `'${value}` : value;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "boolean") return value ? "true" : "false";
  return Number.isNaN(value.getTime()) ? "" : value.toISOString();
}

function quoteField(text: string, delimiter: CsvDelimiter): string {
  const needsQuotes =
    text.includes(delimiter) || text.includes('"') || text.includes("\n") || text.includes("\r") || /^\s|\s$/.test(text);
  return needsQuotes ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Writes raw rows (no header handling). Every record ends with `newline`. */
export function stringifyCsv(rows: readonly (readonly CsvValue[])[], options: ToCsvOptions = {}): string {
  const delimiter = options.delimiter ?? ",";
  const newline = options.newline ?? "\r\n";
  const escapeFormulas = options.escapeFormulas ?? true;
  const body = rows
    .map((row) => row.map((value) => quoteField(formatValue(value, escapeFormulas), delimiter)).join(delimiter) + newline)
    .join("");
  return (options.bom ? BOM : "") + body;
}

/** Writes `rows` as CSV: a header row from `columns[].header`, then one record per row. */
export function toCsv<TRow>(rows: readonly TRow[], columns: readonly CsvColumn<TRow>[], options: ToCsvOptions = {}): string {
  const header = columns.map((column) => column.header);
  // Headers are written verbatim (never formula-escaped) so a round trip keeps the names.
  const headerLine = stringifyCsv([header], { ...options, bom: false, escapeFormulas: false });
  const body = stringifyCsv(
    rows.map((row) => columns.map((column) => column.value(row))),
    { ...options, bom: false },
  );
  return (options.bom ? BOM : "") + headerLine + body;
}
