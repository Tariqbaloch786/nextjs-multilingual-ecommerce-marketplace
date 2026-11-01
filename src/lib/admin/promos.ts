/**
 * Promo codes for the admin (server only, ADMIN only — every function refuses
 * sellers with AdminAccessError("forbidden") behind requireAdminPage / requireAdminAction).
 *
 *   listAdminPromos(user, locale, params)   → one table page with the computed status
 *   getAdminPromo(user, locale, id)         → one row (deep link ?edit=)
 *   savePromo(user, id | null, values)      → create / update (code unique case-insensitively,
 *                                             usage limit ≥ uses so far, category must exist)
 *   setPromosActive(user, ids, active)
 *   deletePromos(user, ids)                 → in_use when a promo was used by an order
 *
 * Audit (src/lib/admin/audit.ts), in each write's transaction: promo.create, promo.update
 * (changed fields), promo.activate / promo.deactivate (only codes whose flag changed),
 * promo.delete. Values are the stored ones (FIXED / minTotal in USD).
 *
 * The rows stay compatible with quotePromo (src/lib/promo.ts): upper-case codes, value
 * = percent | amount | 0, optional minTotal / window / usageLimit / category scope.
 */
import { Prisma, type PromoType } from "@prisma/client";
import { formError } from "@/components/admin/form/schema";
import { promoStatusOf, type PromoFormOutput, type PromoStatus } from "@/components/admin/promos/promo-schema";
import type { LocaleCode } from "@/config/site";
import { AdminAccessError, isAdmin, type StaffUser } from "@/lib/admin/access";
import { diffEntry, writeAdminLog, writeAdminLogs } from "@/lib/admin/audit";
import { getAdminCategoryIndex } from "@/lib/admin/category-tree";
import { prisma } from "@/lib/prisma";

function assertAdmin(user: StaffUser, what: string): void {
  if (!isAdmin(user)) throw new AdminAccessError("forbidden", `seller account ${user.id} tried to ${what}`);
}

/** Escapes LIKE wildcards (Prisma passes `contains` values through unescaped). */
const likeValue = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

export interface AdminPromoRow {
  id: number;
  code: string;
  type: PromoType;
  value: number;
  minTotal: number | null;
  startsAt: string | null;
  endsAt: string | null;
  usageLimit: number | null;
  usedCount: number;
  categoryId: number | null;
  /** Category names root → scope (admin locale, English fallback); null without a scope. */
  categoryPath: string[] | null;
  isActive: boolean;
  createdAt: string;
  /** Orders that carry this promo (kept even after deleting is refused). */
  ordersCount: number;
  status: PromoStatus;
}

export type PromoSort = "code" | "createdAt" | "usedCount" | "endsAt";

export interface PromoListFilter {
  q: string;
  types: readonly PromoType[];
  status: PromoStatus | null;
  sort: { id: PromoSort; desc: boolean };
  page: number;
  pageSize: number;
}

export interface PromoListResult {
  rows: AdminPromoRow[];
  total: number;
  page: number;
  pageCount: number;
}

/**
 * Where fragment of one computed status — mutually exclusive in the same order as
 * promoStatusOf (inactive → expired → scheduled → exhausted → active).
 */
function statusWhere(status: PromoStatus, now: Date): Prisma.PromoWhereInput {
  const notExpired: Prisma.PromoWhereInput = { OR: [{ endsAt: null }, { endsAt: { gte: now } }] };
  const started: Prisma.PromoWhereInput = { OR: [{ startsAt: null }, { startsAt: { lte: now } }] };
  switch (status) {
    case "inactive":
      return { isActive: false };
    case "expired":
      return { isActive: true, endsAt: { lt: now } };
    case "scheduled":
      return { AND: [{ isActive: true, startsAt: { gt: now } }, notExpired] };
    case "exhausted":
      return { AND: [{ isActive: true, usageLimit: { not: null }, usedCount: { gte: prisma.promo.fields.usageLimit } }, notExpired, started] };
    case "active":
      return { AND: [{ isActive: true }, notExpired, started, { OR: [{ usageLimit: null }, { usedCount: { lt: prisma.promo.fields.usageLimit } }] }] };
  }
}

function orderByOf(sort: PromoListFilter["sort"]): Prisma.PromoOrderByWithRelationInput[] {
  const dir = sort.desc ? "desc" : "asc";
  switch (sort.id) {
    case "code":
      return [{ code: dir }];
    case "usedCount":
      return [{ usedCount: dir }, { id: "desc" }];
    case "endsAt":
      // MySQL puts NULL (no end date) first when ascending.
      return [{ endsAt: dir }, { id: "desc" }];
    default:
      return [{ createdAt: dir }, { id: dir }];
  }
}

type PromoWithCount = Prisma.PromoGetPayload<{ include: { _count: { select: { orders: true } } } }>;

function toRow(promo: PromoWithCount, categoryPathOf: (id: number) => string[] | null, now: Date): AdminPromoRow {
  return {
    id: promo.id,
    code: promo.code,
    type: promo.type,
    value: Number(promo.value),
    minTotal: promo.minTotal === null ? null : Number(promo.minTotal),
    startsAt: promo.startsAt?.toISOString() ?? null,
    endsAt: promo.endsAt?.toISOString() ?? null,
    usageLimit: promo.usageLimit,
    usedCount: promo.usedCount,
    categoryId: promo.categoryId,
    categoryPath: promo.categoryId === null ? null : categoryPathOf(promo.categoryId),
    isActive: promo.isActive,
    createdAt: promo.createdAt.toISOString(),
    ordersCount: promo._count.orders,
    status: promoStatusOf(promo, now),
  };
}

async function categoryPaths(locale: LocaleCode): Promise<(id: number) => string[] | null> {
  const index = await getAdminCategoryIndex(locale);
  return (id) => index.get(id)?.path ?? null;
}

export async function listAdminPromos(user: StaffUser, locale: LocaleCode, filter: PromoListFilter): Promise<PromoListResult> {
  assertAdmin(user, "list promo codes");
  const now = new Date();
  const and: Prisma.PromoWhereInput[] = [];
  if (filter.q !== "") and.push({ code: { contains: likeValue(filter.q) } });
  if (filter.types.length > 0) and.push({ type: { in: [...filter.types] } });
  if (filter.status) and.push(statusWhere(filter.status, now));
  const where: Prisma.PromoWhereInput = { AND: and };
  const total = await prisma.promo.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / filter.pageSize));
  const page = Math.min(Math.max(1, filter.page), pageCount);
  const [promos, pathOf] = await Promise.all([
    prisma.promo.findMany({
      where,
      orderBy: orderByOf(filter.sort),
      skip: (page - 1) * filter.pageSize,
      take: filter.pageSize,
      include: { _count: { select: { orders: true } } },
    }),
    categoryPaths(locale),
  ]);
  return { rows: promos.map((promo) => toRow(promo, pathOf, now)), total, page, pageCount };
}

export async function getAdminPromo(user: StaffUser, locale: LocaleCode, id: number): Promise<AdminPromoRow | null> {
  assertAdmin(user, "open a promo code");
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const promo = await prisma.promo.findUnique({ where: { id }, include: { _count: { select: { orders: true } } } });
  if (!promo) return null;
  return toRow(promo, await categoryPaths(locale), new Date());
}

export type SavePromoResult = { ok: true; id: number; created: boolean } | { ok: false; error: "validation"; fieldErrors: Record<string, string> };

const isUniqueViolation = (error: unknown): boolean => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/** Promo fields recorded in the audit log. */
const PROMO_AUDIT_SELECT = {
  code: true,
  type: true,
  value: true,
  minTotal: true,
  startsAt: true,
  endsAt: true,
  usageLimit: true,
  categoryId: true,
  isActive: true,
} satisfies Prisma.PromoSelect;

/**
 * Creates (id null) or updates a promo. The row is locked while the usage limit is
 * compared with the uses so far, so an order placed meanwhile cannot slip past a
 * lowered limit. Throws AdminAccessError("not_found") for a missing id.
 */
export async function savePromo(user: StaffUser, id: number | null, values: PromoFormOutput): Promise<SavePromoResult> {
  assertAdmin(user, "save a promo code");
  const data = {
    code: values.code,
    type: values.type,
    value: values.value,
    minTotal: values.minTotal,
    startsAt: values.startsAt ? new Date(values.startsAt) : null,
    endsAt: values.endsAt ? new Date(values.endsAt) : null,
    usageLimit: values.usageLimit,
    categoryId: values.categoryId,
    isActive: values.isActive,
  };
  try {
    return await prisma.$transaction(async (tx): Promise<SavePromoResult> => {
      if (data.categoryId !== null) {
        const category = await tx.category.findUnique({ where: { id: data.categoryId }, select: { id: true } });
        if (!category) return { ok: false, error: "validation", fieldErrors: { categoryId: formError("invalid") } };
      }
      // Case-insensitive by collation; the exact upper-case value is what quotePromo compares.
      const clash = await tx.promo.findFirst({ where: { code: data.code, ...(id === null ? {} : { NOT: { id } }) }, select: { id: true } });
      if (clash) return { ok: false, error: "validation", fieldErrors: { code: formError("taken") } };

      if (id === null) {
        const created = await tx.promo.create({ data: { ...data, usedCount: 0 }, select: { id: true } });
        await writeAdminLog(tx, user, { action: "promo.create", entity: "promo", entityId: created.id, before: null, after: data });
        return { ok: true, id: created.id, created: true };
      }
      const locked = await tx.$queryRaw<{ usedCount: number }[]>`SELECT usedCount FROM \`Promo\` WHERE id = ${id} FOR UPDATE`;
      if (locked.length === 0) throw new AdminAccessError("not_found", `promo ${id} does not exist`);
      const usedCount = Number(locked[0].usedCount);
      if (data.usageLimit !== null && data.usageLimit < usedCount) {
        return { ok: false, error: "validation", fieldErrors: { usageLimit: formError("min", { min: usedCount }) } };
      }
      const current = await tx.promo.findUnique({ where: { id }, select: PROMO_AUDIT_SELECT });
      await tx.promo.update({ where: { id }, data });
      if (current) await writeAdminLogs(tx, user, [diffEntry({ action: "promo.update", entity: "promo", entityId: id }, { ...current }, data)]);
      return { ok: true, id, created: false };
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: "validation", fieldErrors: { code: formError("taken") } };
    throw error;
  }
}

export async function setPromosActive(user: StaffUser, ids: readonly number[], active: boolean): Promise<{ updated: number }> {
  assertAdmin(user, "change promo codes");
  const list = [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id > 0).sort((a, b) => a - b);
  if (list.length === 0) throw new AdminAccessError("not_found", "no promo ids");
  return prisma.$transaction(async (tx) => {
    const current = await tx.$queryRaw<{ id: number; code: string; isActive: number | boolean }[]>`
      SELECT id, code, isActive FROM \`Promo\` WHERE id IN (${Prisma.join(list)}) ORDER BY id FOR UPDATE`;
    const result = await tx.promo.updateMany({ where: { id: { in: list } }, data: { isActive: active } });
    if (result.count === 0) throw new AdminAccessError("not_found", "promo codes do not exist");
    await writeAdminLogs(
      tx,
      user,
      current
        .filter((row) => Boolean(Number(row.isActive)) !== active)
        .map((row) => ({
          action: active ? "promo.activate" : "promo.deactivate",
          entity: "promo" as const,
          entityId: Number(row.id),
          before: { code: row.code, isActive: !active },
          after: { code: row.code, isActive: active },
        })),
    );
    return { updated: result.count };
  });
}

export type DeletePromosResult = { ok: true; deleted: number } | { ok: false; error: "in_use"; inUse: number };

/**
 * Deletes promos that were never used (usedCount 0 and no order carries them);
 * refuses the whole batch otherwise — deactivate used codes instead. The rows are
 * locked first so a concurrent order cannot use a code while it is deleted.
 */
export async function deletePromos(user: StaffUser, ids: readonly number[]): Promise<DeletePromosResult> {
  assertAdmin(user, "delete promo codes");
  const list = [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id > 0).sort((a, b) => a - b);
  if (list.length === 0) throw new AdminAccessError("not_found", "no promo ids");
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`Promo\` WHERE id IN (${Prisma.join(list)}) ORDER BY id FOR UPDATE`;
      const promos = await tx.promo.findMany({ where: { id: { in: list } }, select: { id: true, usedCount: true, ...PROMO_AUDIT_SELECT, _count: { select: { orders: true } } } });
      if (promos.length === 0) throw new AdminAccessError("not_found", "promo codes do not exist");
      const inUse = promos.filter((promo) => promo.usedCount > 0 || promo._count.orders > 0).length;
      if (inUse > 0) return { ok: false as const, error: "in_use" as const, inUse };
      const result = await tx.promo.deleteMany({ where: { id: { in: promos.map((promo) => promo.id) } } });
      await writeAdminLogs(
        tx,
        user,
        promos.map((promo) => ({
          action: "promo.delete",
          entity: "promo" as const,
          entityId: promo.id,
          before: {
            code: promo.code,
            type: promo.type,
            value: promo.value,
            minTotal: promo.minTotal,
            startsAt: promo.startsAt,
            endsAt: promo.endsAt,
            usageLimit: promo.usageLimit,
            categoryId: promo.categoryId,
            isActive: promo.isActive,
          },
          after: null,
        })),
      );
      return { ok: true as const, deleted: result.count };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}
