/**
 * Reading the admin audit log (server only).
 *
 *   listAdminLogs(user, filters)                    → one page for /admin/audit (newest first)
 *   getEntityLogs(user, entity, entityId, limit)    → the latest entries about one row (AuditLogPanel)
 *   listAuditActors(user)                           → staff users for the actor filter (admins), null for sellers
 *
 * Visibility (Phase 6.1 contract): an ADMIN sees every entry; a SELLER sees only the
 * entries they wrote themselves (actorId = their user id) — on every view, whatever the
 * filters say. A product's history also covers its images and variants (entity
 * productImage / variant rows that belong to it now).
 *
 * Rows are plain DTOs (AdminLogRow): the actor's current name / email / phone are joined,
 * `role` is the role at the time of the action, and `entityHref` links to the entity's
 * admin page when it still exists and the viewer may open that section.
 */
import { Prisma } from "@prisma/client";
import { isAuditEntity, type AdminLogPage, type AdminLogRow, type AuditActorOption, type AuditEntity, type AuditJsonValue } from "@/components/admin/audit/audit-shared";
import { isAdmin, type StaffUser } from "@/lib/admin/access";
import { dateRangeBounds, resolvePage, type DateRange, type PageSize } from "@/lib/admin/table-params";
import { prisma } from "@/lib/prisma";

export interface AuditLogFilters {
  /** Staff user who acted (ignored for sellers: they only ever see themselves). */
  actorId?: number | null;
  entity?: AuditEntity | null;
  /** Narrows `entity` to one row (ignored without `entity`). */
  entityId?: string | null;
  /** Action code contains this text, or the entity id equals it. */
  q?: string;
  /** createdAt, UTC days, inclusive. */
  date?: DateRange | null;
  page: number;
  pageSize: PageSize;
}

/** Escapes LIKE wildcards (Prisma passes `contains` values through unescaped). */
const likeValue = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

const isRowId = (value: string): boolean => /^\d{1,10}$/.test(value) && Number(value) > 0 && Number(value) <= 2_147_483_647;

/**
 * The seller rule: sellers see their own entries only, and only those written as a seller
 * (an admin demoted to seller no longer reads the notes and customer data of their admin entries).
 */
function visibilityWhere(user: StaffUser): Prisma.AdminLogWhereInput {
  return isAdmin(user) ? {} : { actorId: user.id, role: "SELLER" };
}

/** Entries about one entity; a product also covers the images and variants it has now. */
async function entityWhere(entity: AuditEntity, entityId: string): Promise<Prisma.AdminLogWhereInput> {
  if (entity !== "product" || !isRowId(entityId)) return { entity, entityId };
  const productId = Number(entityId);
  const [images, variants] = await Promise.all([
    prisma.productImage.findMany({ where: { productId }, select: { id: true } }),
    prisma.productVariant.findMany({ where: { productId }, select: { id: true } }),
  ]);
  const or: Prisma.AdminLogWhereInput[] = [{ entity: "product", entityId }];
  if (images.length > 0) or.push({ entity: "productImage", entityId: { in: images.map((row) => String(row.id)) } });
  if (variants.length > 0) or.push({ entity: "variant", entityId: { in: variants.map((row) => String(row.id)) } });
  return or.length === 1 ? or[0] : { OR: or };
}

async function filtersWhere(user: StaffUser, filters: Omit<AuditLogFilters, "page" | "pageSize">): Promise<Prisma.AdminLogWhereInput> {
  const and: Prisma.AdminLogWhereInput[] = [visibilityWhere(user)];
  if (isAdmin(user) && filters.actorId) and.push({ actorId: filters.actorId });
  if (filters.entity) and.push(filters.entityId ? await entityWhere(filters.entity, filters.entityId) : { entity: filters.entity });
  const q = (filters.q ?? "").trim().slice(0, 64);
  if (q) and.push({ OR: [{ action: { contains: likeValue(q) } }, { entityId: q }] });
  const bounds = dateRangeBounds(filters.date ?? null);
  if (bounds.gte || bounds.lt) and.push({ createdAt: bounds });
  return { AND: and };
}

const ROW_INCLUDE = { actor: { select: { id: true, name: true, email: true, phone: true } } } satisfies Prisma.AdminLogInclude;
type RawRow = Prisma.AdminLogGetPayload<{ include: typeof ROW_INCLUDE }>;

/** One page of the audit log (seller rule applied). */
export async function listAdminLogs(user: StaffUser, filters: AuditLogFilters): Promise<AdminLogPage> {
  const where = await filtersWhere(user, filters);
  const total = await prisma.adminLog.count({ where });
  const { page, pageCount, skip, take } = resolvePage(filters, total);
  const rows = await prisma.adminLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take, include: ROW_INCLUDE });
  return { rows: await toRows(user, rows), total, page, pageCount };
}

/** The latest `limit` entries about one entity, and how many there are in all (seller rule applied). */
export async function getEntityLogs(user: StaffUser, entity: AuditEntity, entityId: string | number, limit = 10): Promise<{ rows: AdminLogRow[]; total: number }> {
  const where: Prisma.AdminLogWhereInput = { AND: [visibilityWhere(user), await entityWhere(entity, String(entityId))] };
  const take = Math.min(Math.max(1, Math.trunc(limit)), 100);
  const [total, rows] = await Promise.all([
    prisma.adminLog.count({ where }),
    prisma.adminLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take, include: ROW_INCLUDE }),
  ]);
  return { rows: await toRows(user, rows), total };
}

const actorLabel = (user: { id: number; name: string | null; email: string | null; phone: string | null }): string => user.name ?? user.email ?? user.phone ?? `#${user.id}`;

/**
 * Users an admin can filter by: every staff account plus anyone who has entries
 * (a demoted former seller keeps their history). Sellers get null (no actor filter).
 */
export async function listAuditActors(user: StaffUser): Promise<AuditActorOption[] | null> {
  if (!isAdmin(user)) return null;
  const withEntries = await prisma.adminLog.groupBy({ by: ["actorId"], where: { actorId: { not: null } } });
  const ids = withEntries.map((row) => row.actorId).filter((id): id is number => id !== null);
  const users = await prisma.user.findMany({
    where: { OR: [{ role: { in: ["ADMIN", "SELLER"] } }, ...(ids.length > 0 ? [{ id: { in: ids } }] : [])] },
    select: { id: true, name: true, email: true, phone: true },
  });
  return users.map((row) => ({ id: row.id, label: actorLabel(row) })).sort((a, b) => a.label.localeCompare(b.label) || a.id - b.id);
}

// ---------------------------------------------------------------------------
// Rows and entity links
// ---------------------------------------------------------------------------

/** Entity types a SELLER may open (their own product data and the moderation queues). */
const SELLER_LINKABLE: ReadonlySet<string> = new Set(["product", "productImage", "variant", "review", "question", "answer"]);

const asJson = (value: Prisma.JsonValue | null): AuditJsonValue | null => (value === null ? null : (value as AuditJsonValue));

/** Admin page of each (entity, id) that still exists: key "entity:id" → locale-less href. */
async function resolveHrefs(user: StaffUser, rows: readonly RawRow[]): Promise<Map<string, string>> {
  const ids = new Map<AuditEntity, number[]>();
  for (const row of rows) {
    if (!isAuditEntity(row.entity) || row.entityId === null || !isRowId(row.entityId)) continue;
    if (!isAdmin(user) && !SELLER_LINKABLE.has(row.entity)) continue;
    const list = ids.get(row.entity) ?? [];
    list.push(Number(row.entityId));
    ids.set(row.entity, list);
  }
  const hrefs = new Map<string, string>();
  const put = (entity: AuditEntity, id: number, href: string) => hrefs.set(`${entity}:${id}`, href);
  const tasks: Promise<void>[] = [];
  for (const [entity, list] of ids) {
    const where = { id: { in: [...new Set(list)] } };
    switch (entity) {
      case "product":
        tasks.push(prisma.product.findMany({ where, select: { id: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/products/${row.id}`))));
        break;
      case "productImage":
        tasks.push(prisma.productImage.findMany({ where, select: { id: true, productId: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/products/${row.productId}#images`))));
        break;
      case "variant":
        tasks.push(prisma.productVariant.findMany({ where, select: { id: true, productId: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/products/${row.productId}`))));
        break;
      case "category":
        tasks.push(prisma.category.findMany({ where, select: { id: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/categories?edit=${row.id}`))));
        break;
      case "brand":
        tasks.push(prisma.brand.findMany({ where, select: { id: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/brands?edit=${row.id}`))));
        break;
      case "attribute":
        tasks.push(prisma.attribute.findMany({ where, select: { id: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/attributes?edit=${row.id}`))));
        break;
      case "attributeValue":
        tasks.push(
          prisma.attributeValue.findMany({ where, select: { id: true, attributeId: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/attributes?edit=${row.attributeId}`))),
        );
        break;
      case "banner":
        tasks.push(prisma.banner.findMany({ where, select: { id: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/banners?edit=${row.id}`))));
        break;
      case "order":
        tasks.push(
          prisma.order.findMany({ where, select: { id: true, number: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/orders/${encodeURIComponent(row.number)}`))),
        );
        break;
      case "user":
        tasks.push(prisma.user.findMany({ where, select: { id: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/customers/${row.id}`))));
        break;
      case "review":
        tasks.push(prisma.review.findMany({ where, select: { id: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/reviews?status=all&open=${row.id}`))));
        break;
      case "question":
        tasks.push(prisma.question.findMany({ where, select: { id: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/questions?status=all&open=${row.id}`))));
        break;
      case "answer":
        tasks.push(
          prisma.answer.findMany({ where, select: { id: true, questionId: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/questions?status=all&open=${row.questionId}`))),
        );
        break;
      case "pickupPoint":
        tasks.push(prisma.pickupPoint.findMany({ where, select: { id: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/pickup-points?edit=${row.id}`))));
        break;
      case "promo":
        tasks.push(prisma.promo.findMany({ where, select: { id: true } }).then((found) => found.forEach((row) => put(entity, row.id, `/admin/promo-codes?edit=${row.id}`))));
        break;
      default:
        break;
    }
  }
  await Promise.all(tasks);
  return hrefs;
}

/** Settings-like entities without numeric ids link to the Settings page (admins only). */
function staticHref(user: StaffUser, entity: string): string | null {
  if (!isAdmin(user)) return null;
  if (entity === "settings" || entity === "currency") return "/admin/settings";
  if (entity === "storeProfile") return "/admin/settings#store-name";
  return null;
}

async function toRows(user: StaffUser, rows: readonly RawRow[]): Promise<AdminLogRow[]> {
  const hrefs = await resolveHrefs(user, rows);
  return rows.map((row) => ({
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    actor: row.actor
      ? { id: row.actor.id, name: row.actor.name, email: row.actor.email, phone: row.actor.phone }
      : { id: null, name: null, email: null, phone: null },
    role: row.role,
    action: row.action,
    entity: row.entity,
    entityId: row.entityId,
    entityHref: (row.entityId !== null ? hrefs.get(`${row.entity}:${row.entityId}`) : undefined) ?? staticHref(user, row.entity),
    before: asJson(row.before),
    after: asJson(row.after),
  }));
}
