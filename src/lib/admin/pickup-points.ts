/**
 * Pickup points for the admin (server only, ADMIN only — every function refuses
 * sellers with AdminAccessError("forbidden") as a second line of defence behind
 * requireAdminPage / requireAdminAction).
 *
 *   listAdminPickupPoints(user, locale, params)  → one table page (+ translation statuses, active / inactive counts)
 *   getPickupPointEditor(user, id)               → every locale's values for the drawer
 *   savePickupPoint(user, id | null, values)     → create / update in ONE transaction (save rule below)
 *   setPickupPointsActive(user, ids, active)
 *   deletePickupPoints(user, ids)                → in_use when an order references a point
 *
 * Translation save rule (Phase 6): per locale, all fields empty → no row (an existing
 * non-English row is deleted; English is required by the schema); values changed
 * compared with the database → upsert with needsReview = false (a person wrote or
 * checked them); unchanged → the row keeps its needsReview flag.
 *
 * Audit (src/lib/admin/audit.ts), in each write's transaction: pickupPoint.create /
 * pickupPoint.update (changed fields + changed locales), pickupPoint.activate /
 * pickupPoint.deactivate (only points whose flag changed), pickupPoint.delete.
 *
 * Deleting: Order.pickupPointId is a foreign key (ON DELETE SET NULL; orders keep a
 * snapshot of the point). A referenced point is refused with `in_use` anyway, so the
 * order pages keep their link — deactivate it instead (checkout and placeOrder list /
 * accept active points only).
 *
 * The table is small (a store has tens, at most a few thousand points), so search and
 * name sorting run in memory over all points.
 */
import { Prisma, type Locale } from "@prisma/client";
import { PICKUP_FIELDS, type PickupPointFormOutput, type PickupTranslationValues } from "@/components/admin/pickup/pickup-schema";
import { DEFAULT_LOCALE, LOCALE_CODES, type LocaleCode } from "@/config/site";
import { AdminAccessError, isAdmin, type StaffUser } from "@/lib/admin/access";
import { changedFields, isEmptyDiff, keyedDiff, writeAdminLog, writeAdminLogs } from "@/lib/admin/audit";
import { statusesOf, type TranslationRowState, type TranslationStatus } from "@/lib/admin/translatable";
import { fromDbLocale, toDbLocale } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";

function assertAdmin(user: StaffUser, what: string): void {
  if (!isAdmin(user)) throw new AdminAccessError("forbidden", `seller account ${user.id} tried to ${what}`);
}

const toNumber = (value: Prisma.Decimal | null): number | null => (value === null ? null : Number(value));

type TranslationRow = { locale: Locale; needsReview: boolean; name: string; address: string; hours: string };

function rowsByLocale<T extends { locale: Locale }>(rows: readonly T[]): Partial<Record<LocaleCode, T>> {
  const result: Partial<Record<LocaleCode, T>> = {};
  for (const row of rows) result[fromDbLocale(row.locale)] = row;
  return result;
}

function statusesOfRows(rows: readonly TranslationRow[]): Record<LocaleCode, TranslationStatus> {
  const states: Partial<Record<LocaleCode, TranslationRowState>> = {};
  for (const row of rows) {
    states[fromDbLocale(row.locale)] = { needsReview: row.needsReview, values: { name: row.name, address: row.address, hours: row.hours } };
  }
  return statusesOf("pickupPoint", states);
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

export interface AdminPickupPointRow {
  id: number;
  /** Text in the admin locale (English fallback). */
  name: string;
  address: string;
  hours: string;
  /** Locale of the texts above (for `lang`). */
  textLocale: LocaleCode;
  lat: number | null;
  lng: number | null;
  isActive: boolean;
  ordersCount: number;
  statuses: Record<LocaleCode, TranslationStatus>;
}

export type PickupPointSort = "name" | "orders" | "id";

export interface PickupPointListFilter {
  q: string;
  /** null = active and inactive (the page defaults to "active": inactive points are hidden unless asked for). */
  status: "active" | "inactive" | null;
  sort: { id: PickupPointSort; desc: boolean };
  page: number;
  pageSize: number;
}

export interface PickupPointListResult {
  rows: AdminPickupPointRow[];
  total: number;
  page: number;
  pageCount: number;
  /** Points per status matching the search (whatever `status` is), for the status tabs. */
  counts: { active: number; inactive: number };
}

/** Accent- and case-insensitive comparison key for in-memory search. */
const searchKey = (text: string): string => text.normalize("NFD").replace(/\p{M}+/gu, "").toLocaleLowerCase();

export async function listAdminPickupPoints(user: StaffUser, locale: LocaleCode, filter: PickupPointListFilter): Promise<PickupPointListResult> {
  assertAdmin(user, "list pickup points");
  // Every point is read (the table is small) so the status tabs can count both states.
  const points = await prisma.pickupPoint.findMany({
    include: {
      translations: { select: { locale: true, needsReview: true, name: true, address: true, hours: true } },
      _count: { select: { orders: true } },
    },
  });
  const query = searchKey(filter.q);
  const matches = (point: (typeof points)[number]): boolean =>
    query === "" || String(point.id) === filter.q || searchKey(point.translations.map((row) => `${row.name} ${row.address} ${row.hours}`).join(" ")).includes(query);
  const found = points.filter(matches);
  const counts = { active: found.filter((point) => point.isActive).length, inactive: found.filter((point) => !point.isActive).length };
  const rows = found
    .filter((point) => filter.status === null || point.isActive === (filter.status === "active"))
    .map((point): AdminPickupPointRow => {
      const byLocale = rowsByLocale(point.translations);
      const picked = byLocale[locale] ?? byLocale[DEFAULT_LOCALE] ?? point.translations[0];
      return {
        id: point.id,
        name: picked?.name ?? "",
        address: picked?.address ?? "",
        hours: picked?.hours ?? "",
        textLocale: picked ? fromDbLocale(picked.locale) : DEFAULT_LOCALE,
        lat: toNumber(point.lat),
        lng: toNumber(point.lng),
        isActive: point.isActive,
        ordersCount: point._count.orders,
        statuses: statusesOfRows(point.translations),
      };
    });

  const dir = filter.sort.desc ? -1 : 1;
  const collator = new Intl.Collator(locale, { sensitivity: "base", numeric: true });
  rows.sort((a, b) => {
    if (filter.sort.id === "orders") return (a.ordersCount - b.ordersCount) * dir || a.id - b.id;
    if (filter.sort.id === "id") return (a.id - b.id) * dir;
    return collator.compare(a.name, b.name) * dir || a.id - b.id;
  });

  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / filter.pageSize));
  const page = Math.min(Math.max(1, filter.page), pageCount);
  return { rows: rows.slice((page - 1) * filter.pageSize, page * filter.pageSize), total, page, pageCount, counts };
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

export interface PickupPointLocaleState {
  exists: boolean;
  needsReview: boolean;
  values: PickupTranslationValues;
}

export interface PickupPointEditorData {
  id: number;
  lat: number | null;
  lng: number | null;
  isActive: boolean;
  ordersCount: number;
  translations: Record<LocaleCode, PickupPointLocaleState>;
  statuses: Record<LocaleCode, TranslationStatus>;
}

const EMPTY_VALUES: PickupTranslationValues = { name: null, address: null, hours: null };

export async function getPickupPointEditor(user: StaffUser, id: number): Promise<PickupPointEditorData | null> {
  assertAdmin(user, "open a pickup point");
  const point = await prisma.pickupPoint.findUnique({
    where: { id },
    include: {
      translations: { select: { locale: true, needsReview: true, name: true, address: true, hours: true } },
      _count: { select: { orders: true } },
    },
  });
  if (!point) return null;
  const byLocale = rowsByLocale(point.translations);
  const translations = {} as Record<LocaleCode, PickupPointLocaleState>;
  for (const code of LOCALE_CODES) {
    const row = byLocale[code];
    translations[code] = row
      ? { exists: true, needsReview: row.needsReview, values: { name: row.name, address: row.address, hours: row.hours } }
      : { exists: false, needsReview: false, values: { ...EMPTY_VALUES } };
  }
  return {
    id: point.id,
    lat: toNumber(point.lat),
    lng: toNumber(point.lng),
    isActive: point.isActive,
    ordersCount: point._count.orders,
    translations,
    statuses: statusesOfRows(point.translations),
  };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * Creates (id null) or updates a pickup point and its translations in one
 * transaction. Throws AdminAccessError("not_found") for a missing id.
 */
export async function savePickupPoint(user: StaffUser, id: number | null, values: PickupPointFormOutput): Promise<{ id: number; created: boolean }> {
  assertAdmin(user, "save a pickup point");
  return prisma.$transaction(async (tx) => {
    const existing = id === null ? null : await tx.pickupPoint.findUnique({ where: { id }, include: { translations: true } });
    if (id !== null && !existing) throw new AdminAccessError("not_found", `pickup point ${id} does not exist`);
    const data = { lat: values.lat, lng: values.lng, isActive: values.isActive };
    const point = existing ? await tx.pickupPoint.update({ where: { id: existing.id }, data, select: { id: true } }) : await tx.pickupPoint.create({ data, select: { id: true } });
    const saved = rowsByLocale(existing?.translations ?? []);

    // Audit rows per locale (changed fields only; null = no row).
    const auditBefore: Record<string, Record<string, unknown> | null> = {};
    const auditAfter: Record<string, Record<string, unknown> | null> = {};
    const textOf = (row: { name: string; address: string; hours: string }) => ({ name: row.name, address: row.address, hours: row.hours });
    for (const code of LOCALE_CODES) {
      const next = values.translations[code];
      const row = saved[code];
      const empty = PICKUP_FIELDS.every((field) => next[field] === null);
      if (empty) {
        // The schema requires English; other locales without text have no row.
        if (row && code !== DEFAULT_LOCALE) {
          await tx.pickupPointTranslation.delete({ where: { pickupPointId_locale: { pickupPointId: point.id, locale: toDbLocale(code) } } });
          auditBefore[code] = textOf(row);
          auditAfter[code] = null;
        }
        continue;
      }
      const text = { name: next.name ?? "", address: next.address ?? "", hours: next.hours ?? "" };
      if (!row) {
        await tx.pickupPointTranslation.create({ data: { pickupPointId: point.id, locale: toDbLocale(code), needsReview: false, ...text } });
        auditBefore[code] = null;
        auditAfter[code] = text;
        continue;
      }
      const changed = PICKUP_FIELDS.some((field) => row[field] !== text[field]);
      if (changed) {
        await tx.pickupPointTranslation.update({ where: { id: row.id }, data: { ...text, needsReview: false } });
        auditBefore[code] = textOf(row);
        auditAfter[code] = text;
      }
    }
    const translations = keyedDiff(auditBefore, auditAfter);
    if (!existing) {
      await writeAdminLog(tx, user, { action: "pickupPoint.create", entity: "pickupPoint", entityId: point.id, before: null, after: { ...data, translations: translations.after } });
    } else {
      const main = changedFields({ lat: existing.lat, lng: existing.lng, isActive: existing.isActive }, data);
      const before: Record<string, unknown> = { ...main.before };
      const after: Record<string, unknown> = { ...main.after };
      if (!isEmptyDiff(translations)) {
        before.translations = translations.before;
        after.translations = translations.after;
      }
      if (Object.keys(before).length > 0 || Object.keys(after).length > 0) {
        await writeAdminLog(tx, user, { action: "pickupPoint.update", entity: "pickupPoint", entityId: point.id, before, after });
      }
    }
    return { id: point.id, created: existing === null };
  });
}

/** Activates / deactivates pickup points (inactive ones disappear from checkout at once). */
export async function setPickupPointsActive(user: StaffUser, ids: readonly number[], active: boolean): Promise<{ updated: number }> {
  assertAdmin(user, "change pickup points");
  const list = [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id > 0).sort((a, b) => a - b);
  if (list.length === 0) throw new AdminAccessError("not_found", "no pickup point ids");
  return prisma.$transaction(async (tx) => {
    const current = await tx.$queryRaw<{ id: number; isActive: number | boolean }[]>`
      SELECT id, isActive FROM \`PickupPoint\` WHERE id IN (${Prisma.join(list)}) ORDER BY id FOR UPDATE`;
    const result = await tx.pickupPoint.updateMany({ where: { id: { in: list } }, data: { isActive: active } });
    if (result.count === 0) throw new AdminAccessError("not_found", "pickup points do not exist");
    await writeAdminLogs(
      tx,
      user,
      current
        .filter((row) => Boolean(Number(row.isActive)) !== active)
        .map((row) => ({
          action: active ? "pickupPoint.activate" : "pickupPoint.deactivate",
          entity: "pickupPoint" as const,
          entityId: Number(row.id),
          before: { isActive: !active },
          after: { isActive: active },
        })),
    );
    return { updated: result.count };
  });
}

export type DeletePickupPointsResult = { ok: true; deleted: number } | { ok: false; error: "in_use"; inUse: number };

/**
 * Deletes pickup points that no order references; refuses the whole batch otherwise.
 * The rows are locked first (an order insert needs a shared lock on its pickup point
 * for the foreign key), so an order placed meanwhile is either counted here or fails
 * its foreign key check after the delete — never left pointing at nothing silently.
 * (No relation filter inside deleteMany: that fails on MariaDB.)
 */
export async function deletePickupPoints(user: StaffUser, ids: readonly number[]): Promise<DeletePickupPointsResult> {
  assertAdmin(user, "delete pickup points");
  const list = [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id > 0).sort((a, b) => a - b);
  if (list.length === 0) throw new AdminAccessError("not_found", "no pickup point ids");
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`PickupPoint\` WHERE id IN (${Prisma.join(list)}) ORDER BY id FOR UPDATE`;
      const points = await tx.pickupPoint.findMany({
        where: { id: { in: list } },
        select: {
          id: true,
          lat: true,
          lng: true,
          isActive: true,
          translations: { where: { locale: toDbLocale(DEFAULT_LOCALE) }, select: { name: true, address: true } },
          _count: { select: { orders: true } },
        },
      });
      if (points.length === 0) throw new AdminAccessError("not_found", "pickup points do not exist");
      const inUse = points.filter((point) => point._count.orders > 0).length;
      if (inUse > 0) return { ok: false as const, error: "in_use" as const, inUse };
      const result = await tx.pickupPoint.deleteMany({ where: { id: { in: points.map((point) => point.id) } } });
      await writeAdminLogs(
        tx,
        user,
        points.map((point) => ({
          action: "pickupPoint.delete",
          entity: "pickupPoint" as const,
          entityId: point.id,
          before: { name: point.translations[0]?.name ?? null, address: point.translations[0]?.address ?? null, lat: point.lat, lng: point.lng, isActive: point.isActive },
          after: null,
        })),
      );
      return { ok: true as const, deleted: result.count };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}
