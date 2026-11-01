/**
 * Admin audit log (server only): one AdminLog row per admin mutation.
 *
 *   await writeAdminLog(tx, user, { action: "product.update", entity: "product", entityId: id, ...changedFields(before, after) });
 *
 * - Write it in the mutation's transaction (pass `tx`) so a rolled-back change
 *   leaves no entry; mutations without a transaction pass `prisma` right after
 *   the write succeeded. Never log a refused or failed attempt.
 * - `action` is "<entity>.<verb>" (create | update | delete | activate | status |
 *   approve | hide | reply | import | refund | block | role | …); `entity` one of
 *   AUDIT_ENTITIES; `entityId` the row id (orders: Order.id, settings: the key,
 *   currencies: the code); bulk actions write one entry per entity.
 * - before / after hold only the CHANGED fields (changedFields), as plain JSON:
 *   Decimal → number, Date → ISO string; long strings are cut at 2,000 chars (compactText:
 *   300) and end in "… [<length> #<fingerprint>]", so an edit after the cut is still a
 *   change; a column over 128 KB is stored again with 200-char strings.
 *   Created rows have before = null, deleted rows after = null.
 * - Never log secrets (payment client secrets, codes, tokens).
 *
 * Reading: listAdminLogs in src/lib/admin/audit-queries.ts (sellers only see
 * their own entries).
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { AUDIT_ENTITIES, isAuditEntity, type AuditEntity } from "@/components/admin/audit/audit-shared";
import type { StaffUser } from "@/lib/admin/access";

type Db = Prisma.TransactionClient | PrismaClient;

// The vocabulary lives in a client-safe module (the audit page's table config needs it).
export { AUDIT_ENTITIES, type AuditEntity };

/**
 * Audit entity of a translatable type (src/lib/admin/translatable.ts): the same name,
 * except the store profile ("store" → "storeProfile").
 */
export function auditEntityOfTranslatable(type: string): AuditEntity {
  if (type === "store") return "storeProfile";
  if (isAuditEntity(type)) return type;
  throw new Error(`no audit entity for translatable type "${type}"`);
}

export interface AdminLogEntry {
  action: string;
  entity: AuditEntity;
  entityId?: string | number | null;
  before?: unknown;
  after?: unknown;
}

const MAX_STRING = 2000;
const MAX_ARRAY = 200;
/** A before / after column above this many UTF-8 bytes is stored again with short strings. */
const MAX_COLUMN_BYTES = 128 * 1024;
const SHORT_STRING = 200;

/** FNV-1a (32 bit, hex) of a string: tells shortened texts apart. */
function fingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * The first `max` characters plus the full length and a fingerprint, so two texts that
 * differ only after the cut still compare (and display) as different.
 */
function shorten(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}… [${value.length} #${fingerprint(value)}]` : value;
}

/** Plain JSON for the log (Decimal → number, Date → ISO, undefined dropped, long values cut). */
export function toAuditJson(value: unknown, depth = 0, maxString = MAX_STRING): Prisma.InputJsonValue | null {
  if (value === null || value === undefined) return null;
  if (depth > 6) return "…";
  if (value instanceof Prisma.Decimal) return value.toNumber();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return shorten(value, maxString);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY).map((item) => toAuditJson(item, depth + 1, maxString));
    if (value.length > MAX_ARRAY) items.push(`… +${value.length - MAX_ARRAY}`);
    return items as Prisma.InputJsonValue;
  }
  if (typeof value === "object") {
    const out: Record<string, Prisma.InputJsonValue | null> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (item === undefined || typeof item === "function") continue;
      out[key] = toAuditJson(item, depth + 1, maxString);
    }
    return out as Prisma.InputJsonValue;
  }
  return String(value);
}

/**
 * Only the fields whose JSON value differs. Created (before null) / deleted
 * (after null) keep the full other side. Returns `{ before, after }` ready to
 * spread into writeAdminLog's entry.
 */
export function changedFields<T extends Record<string, unknown>, U extends Record<string, unknown> = T>(
  before: T | null | undefined,
  after: U | null | undefined,
): { before: Partial<T> | null; after: Partial<U> | null } {
  if (!before || !after) return { before: before ?? null, after: after ?? null };
  // Stored values (Decimal, Date) and form values (number, ISO string) compare by their JSON.
  const changedBefore: Record<string, unknown> = {};
  const changedAfter: Record<string, unknown> = {};
  const oldValues: Record<string, unknown> = before;
  const newValues: Record<string, unknown> = after;
  for (const key of new Set([...Object.keys(oldValues), ...Object.keys(newValues)])) {
    if (JSON.stringify(toAuditJson(oldValues[key])) !== JSON.stringify(toAuditJson(newValues[key]))) {
      changedBefore[key] = oldValues[key];
      changedAfter[key] = newValues[key];
    }
  }
  return { before: changedBefore as Partial<T>, after: changedAfter as Partial<U> };
}

/** True when changedFields found nothing to record (skip the entry for no-op saves). */
export const hasChanges = (diff: { before: object | null; after: object | null }): boolean =>
  diff.before === null || diff.after === null || Object.keys(diff.before).length > 0;

const byteSize = (json: Prisma.InputJsonValue | null): number => Buffer.byteLength(JSON.stringify(json) ?? "", "utf8");

/** One before / after column, kept under MAX_COLUMN_BYTES (MariaDB's max_allowed_packet is 1 MB by default). */
function jsonColumn(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  let json = toAuditJson(value);
  if (json !== null && byteSize(json) > MAX_COLUMN_BYTES) {
    json = toAuditJson(value, 0, SHORT_STRING);
    if (json !== null && byteSize(json) > MAX_COLUMN_BYTES) json = { truncated: true, bytes: byteSize(json) };
  }
  return json === null ? Prisma.DbNull : json;
}

function rowOf(user: StaffUser, entry: AdminLogEntry): Prisma.AdminLogCreateManyInput {
  return {
    actorId: user.id,
    role: user.role,
    action: entry.action.slice(0, 64),
    entity: entry.entity,
    entityId: entry.entityId === undefined || entry.entityId === null ? null : String(entry.entityId).slice(0, 64),
    before: jsonColumn(entry.before),
    after: jsonColumn(entry.after),
  };
}

export async function writeAdminLog(db: Db, user: StaffUser, entry: AdminLogEntry): Promise<void> {
  await db.adminLog.create({ data: rowOf(user, entry) });
}

/** Limits of one INSERT: rows and JSON bytes (well under MariaDB's 1 MB max_allowed_packet for big imports). */
const INSERT_BATCH = 200;
const INSERT_BATCH_BYTES = 256 * 1024;

const rowBytes = (row: Prisma.AdminLogCreateManyInput): number =>
  512 + (row.before === Prisma.DbNull ? 0 : byteSize(row.before as Prisma.InputJsonValue)) + (row.after === Prisma.DbNull ? 0 : byteSize(row.after as Prisma.InputJsonValue));

/** Several entries (INSERTs batched by count and size); null / undefined entries (no-op changes) are skipped. */
export async function writeAdminLogs(db: Db, user: StaffUser, entries: readonly (AdminLogEntry | null | undefined)[]): Promise<void> {
  const rows = entries.filter((entry): entry is AdminLogEntry => entry !== null && entry !== undefined).map((entry) => rowOf(user, entry));
  let batch: Prisma.AdminLogCreateManyInput[] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = rowBytes(row);
    if (batch.length > 0 && (batch.length >= INSERT_BATCH || bytes + size > INSERT_BATCH_BYTES)) {
      await db.adminLog.createMany({ data: batch });
      batch = [];
      bytes = 0;
    }
    batch.push(row);
    bytes += size;
  }
  if (batch.length > 0) await db.adminLog.createMany({ data: batch });
}

/**
 * An update entry holding only the changed fields, or null when nothing changed
 * (writeAdminLogs skips it):
 *
 *   await writeAdminLogs(tx, user, [diffEntry({ action: "promo.update", entity: "promo", entityId: id }, before, after)]);
 */
export function diffEntry<T extends Record<string, unknown>, U extends Record<string, unknown> = T>(
  base: { action: string; entity: AuditEntity; entityId?: string | number | null },
  before: T,
  after: U,
): AdminLogEntry | null {
  const diff = changedFields(before, after);
  return hasChanges(diff) ? { ...base, ...diff } : null;
}

/**
 * Per-locale diff of translation values, keyed by locale code:
 *   before { de: { name: "Alt" } }, after { de: { name: "Neu" } }
 * A locale whose row was created has before[locale] = null, a removed row after[locale] = null.
 * Only changed fields are kept; unchanged locales are left out.
 */
export function translationDiff(
  before: Readonly<Record<string, Readonly<Record<string, unknown>> | null | undefined>>,
  after: Readonly<Record<string, Readonly<Record<string, unknown>> | null | undefined>>,
): KeyedDiff {
  return keyedDiff(before, after);
}

export interface KeyedDiff {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

/** translationDiff for any keyed set of rows (variants by SKU, …). */
export function keyedDiff(
  before: Readonly<Record<string, Readonly<Record<string, unknown>> | null | undefined>>,
  after: Readonly<Record<string, Readonly<Record<string, unknown>> | null | undefined>>,
): KeyedDiff {
  const outBefore: Record<string, unknown> = {};
  const outAfter: Record<string, unknown> = {};
  for (const locale of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const left = before[locale] ?? null;
    const right = after[locale] ?? null;
    if (left === null && right === null) continue;
    if (left === null || right === null) {
      outBefore[locale] = left;
      outAfter[locale] = right;
      continue;
    }
    const diff = changedFields({ ...left }, { ...right });
    if (diff.before && Object.keys(diff.before).length > 0) {
      outBefore[locale] = diff.before;
      outAfter[locale] = diff.after;
    }
  }
  return { before: outBefore, after: outAfter };
}

export const isEmptyDiff = (diff: KeyedDiff): boolean => Object.keys(diff.before).length === 0 && Object.keys(diff.after).length === 0;

/**
 * Long texts (descriptions) in compact entries: the first `max` characters plus the length
 * and a fingerprint, so an edit after the cut is still a change.
 */
export const compactText = (value: string | null | undefined, max = 300): string | null =>
  value === null || value === undefined ? null : shorten(value, max);
