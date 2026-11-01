/**
 * Pure helpers behind the form fields (isomorphic, no React): decimal input
 * parsing and the conversion between ISO timestamps and the machine format of
 * <input type="datetime-local"> in a given time zone. Display formatting still
 * goes through next-intl's formatter in the components.
 */

const GROUPING_CHARACTERS = /[\s  '’_٬]/g;

/** Zero code points of the decimal-digit blocks people may type (Arabic-Indic, Devanagari, Bengali, …, full-width). */
const DIGIT_ZEROS = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0xff10];

/** "১২.৫" → "12.5" (any digit block listed above; other characters unchanged). */
export function toAsciiDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) ?? 0;
    for (const zero of DIGIT_ZEROS) if (code >= zero && code <= zero + 9) return String(code - zero);
    return digit;
  });
}

/**
 * Parses what a person typed into a decimal input, in any of our locales:
 * "12.5", "12,5", "1 234,56", "1,234.56", "−3", "12." → number; "" → null;
 * anything else → NaN (the schema reports `admin.form.errors.number`).
 *
 * `decimalSeparator` is the current locale's separator ("." or ","). When the
 * text contains both "." and ",", the last one is the decimal separator. A
 * lone separator that is NOT the locale's one counts as grouping only when it
 * repeats or is followed by exactly three digits ("1,500" in en → 1500), so
 * "1.5" still means 1.5 for a German admin.
 */
export function parseDecimalInput(text: string, decimalSeparator: "." | "," = "."): number | null {
  let value = toAsciiDigits(text).replace(GROUPING_CHARACTERS, "").replace(/−/g, "-").replace(/٫/g, ".");
  if (value === "") return null;
  if (value.startsWith("+")) value = value.slice(1);

  const lastDot = value.lastIndexOf(".");
  const lastComma = value.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? "." : ",";
    const grouping = decimal === "." ? "," : ".";
    value = value.split(grouping).join("");
    if (decimal === ",") value = value.replace(",", ".");
  } else if (lastDot >= 0 || lastComma >= 0) {
    const separator = lastDot >= 0 ? "." : ",";
    const count = value.split(separator).length - 1;
    const followedByThree = new RegExp(`\\${separator}\\d{3}$`).test(value);
    const isGrouping = separator !== decimalSeparator && (count > 1 || followedByThree);
    if (isGrouping) {
      value = value.split(separator).join("");
    } else {
      if (count > 1) return Number.NaN;
      if (separator === ",") value = value.replace(",", ".");
    }
  }
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return Number.NaN;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const partFormatters = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock components of `date` in `timeZone` (machine calculation, not display). */
function zonedParts(date: Date, timeZone: string): ZonedParts {
  let formatter = partFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partFormatters.set(timeZone, formatter);
  }
  const parts: Record<string, number> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour % 24, minute: parts.minute, second: parts.second };
}

/** Offset of `timeZone` from UTC at `instant`, in milliseconds. */
function zoneOffset(instant: number, timeZone: string): number {
  const parts = zonedParts(new Date(instant), timeZone);
  const wallClock = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return wallClock - Math.floor(instant / 1000) * 1000;
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

function isUtc(timeZone: string | undefined): boolean {
  return !timeZone || timeZone === "UTC" || timeZone === "Etc/UTC" || timeZone === "GMT";
}

/**
 * ISO timestamp → "YYYY-MM-DDTHH:mm" wall-clock time in `timeZone` (default
 * UTC, the app time zone), or "" for empty/invalid input.
 */
export function isoToZonedInput(iso: string | null | undefined, timeZone = "UTC"): string {
  if (!iso) return "";
  const instant = Date.parse(iso);
  if (Number.isNaN(instant)) return "";
  const date = new Date(instant);
  if (isUtc(timeZone)) {
    return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
  }
  const parts = zonedParts(date, timeZone);
  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

/**
 * "YYYY-MM-DDTHH:mm[:ss]" wall-clock time in `timeZone` → ISO string (UTC,
 * with milliseconds), "" → null, impossible dates → null. During a DST gap the
 * later offset wins (02:30 on a spring-forward day becomes 03:30).
 */
export function zonedInputToIso(local: string, timeZone = "UTC"): string | null {
  const match = LOCAL_INPUT.exec(local.trim());
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map((part) => (part === undefined ? 0 : Number(part)));
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const wallClock = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(wallClock);
  if (check.getUTCDate() !== day || check.getUTCMonth() !== month - 1) return null;
  if (isUtc(timeZone)) return check.toISOString();
  const firstOffset = zoneOffset(wallClock, timeZone);
  let instant = wallClock - firstOffset;
  const secondOffset = zoneOffset(instant, timeZone);
  if (secondOffset !== firstOffset) instant = wallClock - secondOffset;
  return new Date(instant).toISOString();
}
