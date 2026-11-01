/**
 * Audit log vocabulary and URL contract (client-safe: no server imports). The
 * writer is src/lib/admin/audit.ts, the readers src/lib/admin/audit-queries.ts,
 * the /admin/audit page and AuditLogPanel.
 *
 *   action  "<subject>.<verb>", e.g. "product.update", "translation.translate", "order.status"
 *   entity  one of AUDIT_ENTITIES (the changed row's type), entityId its id as a string
 *
 * Labels: admin.audit.subjects.<subject> + admin.audit.verbs.<verb> for the action,
 * admin.audit.entities.<entity> for the entity. Unknown subjects / verbs are shown
 * verbatim (the raw action code is always shown as well).
 *
 *   /admin/audit?actor=4&entity=product&entityId=12&date=2026-11-01..&q=price&page=2
 *
 * - actor     staff user id (ADMIN only; a SELLER always sees only their own entries)
 * - entity    an entity type; entityId (plain query param, not a table filter) narrows to one row
 * - date      UTC day range of createdAt
 * - q         action contains q, or entityId equals q
 */
import { defineTableConfig } from "@/lib/admin/table-params";

export const AUDIT_ENTITIES = [
  "product",
  "productImage",
  "variant",
  "category",
  "brand",
  "attribute",
  "attributeValue",
  "banner",
  "order",
  "user",
  "review",
  "question",
  "answer",
  "pickupPoint",
  "promo",
  "settings",
  "currency",
  "storeProfile",
  "seller",
] as const;
export type AuditEntity = (typeof AUDIT_ENTITIES)[number];

export function isAuditEntity(value: unknown): value is AuditEntity {
  return typeof value === "string" && (AUDIT_ENTITIES as readonly string[]).includes(value);
}

/** Action subjects that are not entity types (the entity column still names the row). */
export const AUDIT_EXTRA_SUBJECTS = ["translation"] as const;
export type AuditSubject = AuditEntity | (typeof AUDIT_EXTRA_SUBJECTS)[number];

export function isAuditSubject(value: unknown): value is AuditSubject {
  return isAuditEntity(value) || (typeof value === "string" && (AUDIT_EXTRA_SUBJECTS as readonly string[]).includes(value));
}

/** Verbs with a translated label (admin.audit.verbs.<verb>); others are shown as the raw code. */
export const AUDIT_VERBS = [
  "create",
  "update",
  "delete",
  "activate",
  "deactivate",
  "status",
  "approve",
  "hide",
  "reply",
  "replyDelete",
  "import",
  "refund",
  "block",
  "unblock",
  "role",
  "move",
  "reorder",
  "imageAdd",
  "imageRemove",
  "imageReorder",
  "upload",
  "translate",
  "review",
  "note",
  "cancel",
  "markPaid",
] as const;
export type AuditVerb = (typeof AUDIT_VERBS)[number];

export function isAuditVerb(value: unknown): value is AuditVerb {
  return typeof value === "string" && (AUDIT_VERBS as readonly string[]).includes(value);
}

/** "product.update" → { subject: "product", verb: "update" } (null parts when unknown). */
export function splitAction(action: string): { subject: AuditSubject | null; verb: AuditVerb | null } {
  const dot = action.indexOf(".");
  const subject = dot > 0 ? action.slice(0, dot) : action;
  const verb = dot > 0 ? action.slice(dot + 1) : "";
  return { subject: isAuditSubject(subject) ? subject : null, verb: isAuditVerb(verb) ? verb : null };
}

/** JSON as stored in AdminLog.before / after. */
export type AuditJsonValue = string | number | boolean | null | AuditJsonValue[] | { [key: string]: AuditJsonValue };

/** Roles an entry can carry (the actor's role at the time). */
export type AuditActorRole = "ADMIN" | "SELLER" | "CUSTOMER";

/** One audit entry as the admin UI shows it (plain, serialisable). */
export interface AdminLogRow {
  id: number;
  createdAt: string;
  actor: { id: number | null; name: string | null; email: string | null; phone: string | null };
  role: AuditActorRole;
  action: string;
  entity: string;
  entityId: string | null;
  /** Locale-less admin link to the entity (null when there is none or it no longer exists). */
  entityHref: string | null;
  before: AuditJsonValue | null;
  after: AuditJsonValue | null;
}

export interface AdminLogPage {
  rows: AdminLogRow[];
  total: number;
  page: number;
  pageCount: number;
}

/** Staff users an admin can filter by. */
export interface AuditActorOption {
  id: number;
  label: string;
}

export const AUDIT_TABLE = defineTableConfig({
  sortable: ["createdAt"],
  defaultSort: { id: "createdAt", desc: true },
  filters: {
    actor: { type: "int" },
    entity: { type: "enum", values: AUDIT_ENTITIES },
    date: { type: "dateRange" },
  },
});

export type AuditTableConfig = typeof AUDIT_TABLE;

/** `entityId` query value: ids, currency codes, settings keys (letters, digits, - _ . :), at most 64 chars. */
export function parseAuditEntityId(value: string | string[] | undefined | null): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return /^[A-Za-z0-9_.:-]{1,64}$/.test(trimmed) ? trimmed : null;
}

/** Link to the audit page narrowed to one entity. */
export function auditHref(entity: AuditEntity, entityId: string | number): string {
  return `/admin/audit?entity=${entity}&entityId=${encodeURIComponent(String(entityId))}`;
}

/** Display rows of a before / after pair: dotted paths of every leaf that differs (or exists, for creates / deletes). */
export interface AuditChange {
  path: string;
  before: AuditJsonValue | undefined;
  after: AuditJsonValue | undefined;
}

function isPlainObject(value: AuditJsonValue | undefined): value is { [key: string]: AuditJsonValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function flatten(value: AuditJsonValue | undefined, prefix: string, out: Map<string, AuditJsonValue>): void {
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0 && prefix) out.set(prefix, value);
    for (const key of keys) flatten(value[key], prefix ? `${prefix}.${key}` : key, out);
    return;
  }
  if (value === undefined) return;
  out.set(prefix || "value", value);
}

/** Leaf-level changes between `before` and `after` (both may be null: created / deleted rows). */
export function auditChanges(before: AuditJsonValue | null, after: AuditJsonValue | null): AuditChange[] {
  const left = new Map<string, AuditJsonValue>();
  const right = new Map<string, AuditJsonValue>();
  flatten(before ?? undefined, "", left);
  flatten(after ?? undefined, "", right);
  const paths = [...new Set([...left.keys(), ...right.keys()])];
  const changes: AuditChange[] = [];
  for (const path of paths) {
    const a = left.get(path);
    const b = right.get(path);
    if (before !== null && after !== null && JSON.stringify(a) === JSON.stringify(b)) continue;
    changes.push({ path, before: a, after: b });
  }
  return changes;
}
