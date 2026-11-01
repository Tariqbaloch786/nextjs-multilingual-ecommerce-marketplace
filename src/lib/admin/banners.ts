/**
 * Admin banners (server only). ADMIN only: every function takes the staff user
 * and refuses sellers with AdminAccessError("forbidden") before reading
 * anything (the actions in src/actions/admin/banners.ts also call
 * requireAdminAction first).
 *
 *   listAdminBanners(user, locale)            → AdminBannerDto[] (every banner, editor data included)
 *   getAdminBanner(user, locale, id)          → AdminBannerDto | null
 *   saveBannerAs(user, locale, values)        → create / update + translation save rule (one transaction)
 *   deleteBannerAs(user, id)                  → row + translations, then the upload folder
 *   reorderBannersAs(user, position, ids)     → renumbers sortOrder of one position (ids = all of them)
 *   setBannerActiveAs(user, id, isActive)
 *   searchLinkProducts(user, locale, query)   → products for the link picker
 *
 * Translation rows follow the rule of every admin translation editor: per locale,
 * all fields empty → no row (an existing non-English row is deleted; English is
 * required), a row whose values changed compared with the database is written
 * with needsReview = false (a person wrote or checked it), unchanged rows keep
 * their needsReview. Images: a URL sent by the client must already be stored on
 * one of this banner's rows (seeded picsum images, the English image copied by
 * "Translate from English") or point into this banner's upload folder
 * (isUploadUrlForEntity); uploads no longer referenced after the commit are
 * deleted from storage.
 *
 * Audit (src/lib/admin/audit.ts), in each write's transaction: banner.create / banner.update
 * (changed fields + changed locales), banner.delete, banner.reorder (one entry per banner
 * whose sortOrder moved), banner.activate / banner.deactivate.
 *
 * Optimistic concurrency: Banner has no updatedAt, so `version` is a hash of the
 * banner's editable content (position, link, schedule, active flag and every
 * translation's texts and image; not sortOrder or needsReview). The editor sends
 * the version it loaded; a different version in the transaction → "conflict".
 */
import { createHash } from "node:crypto";
import type { BannerPosition, Prisma } from "@prisma/client";
import {
  BANNER_ERRORS,
  BANNER_POSITIONS,
  bannerStatus,
  buildLinkUrl,
  parseLinkUrl,
  type BannerFormValues,
  type BannerLinkValues,
  type BannerPositionCode,
  type BannerStatus,
} from "@/components/admin/banners/banner-form";
import { DEFAULT_LOCALE, LOCALE_CODES, type LocaleCode } from "@/config/site";
import { AdminAccessError, isAdmin, type AdminFieldErrors, type StaffUser } from "@/lib/admin/access";
import { changedFields, isEmptyDiff, keyedDiff, writeAdminLog, writeAdminLogs } from "@/lib/admin/audit";
import { statusesOf, type TranslationStatus } from "@/lib/admin/translatable";
import { fromDbLocale, pickTranslation, toDbLocale, translationFilter } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";
import { deleteEntityUploads, deleteUploadedImages, isUploadUrlForEntity, thumbUrlFor } from "@/lib/storage";

// ---------------------------------------------------------------------------
// DTOs (plain, serialisable)
// ---------------------------------------------------------------------------

/** One locale's saved translation row ("" for empty / missing fields). */
export interface BannerRowDto {
  exists: boolean;
  needsReview: boolean;
  title: string;
  subtitle: string;
  imageUrl: string;
}

/** What a category / product link points at (for labels in the list and the picker). */
export interface BannerLinkTarget {
  kind: "category" | "product";
  id: number;
  /** Name in the admin locale (English fallback); null when the row no longer exists. */
  label: string | null;
  /** Category path or SKU. */
  secondary: string | null;
  imageUrl: string | null;
  inactive: boolean;
  missing: boolean;
}

export interface AdminBannerDto {
  id: number;
  position: BannerPositionCode;
  sortOrder: number;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
  linkUrl: string | null;
  link: BannerLinkValues;
  linkTarget: BannerLinkTarget | null;
  rows: Record<LocaleCode, BannerRowDto>;
  statuses: Record<LocaleCode, TranslationStatus>;
  /** Schedule status at render time (see bannerStatus). */
  status: BannerStatus;
  /** Title in the admin locale, else English, else any row. */
  title: string;
  /** Language of `title` (it is DB text, possibly not in the admin locale). */
  titleLocale: LocaleCode | null;
  /** English image (thumbnail when it is an upload) for the list. */
  thumbUrl: string | null;
  /** The storefront can show it: the English row (the fallback of every locale) has a title and an image. */
  displayable: boolean;
  version: string;
}

/** A product offered by the link picker. */
export interface BannerLinkProduct {
  id: number;
  sku: string;
  name: string;
  brand: string | null;
  imageUrl: string | null;
  isActive: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function assertAdmin(user: StaffUser): void {
  if (!isAdmin(user)) throw new AdminAccessError("forbidden", `seller account ${user.id} tried to manage banners`);
}

const isRowId = (id: number): boolean => Number.isSafeInteger(id) && id > 0;

const bannerInclude = {
  translations: { select: { locale: true, needsReview: true, title: true, subtitle: true, imageUrl: true } },
} satisfies Prisma.BannerInclude;

type BannerRow = Prisma.BannerGetPayload<{ include: typeof bannerInclude }>;
type TranslationRow = BannerRow["translations"][number];

const EMPTY_ROW: BannerRowDto = { exists: false, needsReview: false, title: "", subtitle: "", imageUrl: "" };

function rowsOf(translations: readonly TranslationRow[]): Record<LocaleCode, BannerRowDto> {
  const rows = {} as Record<LocaleCode, BannerRowDto>;
  for (const code of LOCALE_CODES) rows[code] = { ...EMPTY_ROW };
  for (const row of translations) {
    rows[fromDbLocale(row.locale)] = { exists: true, needsReview: row.needsReview, title: row.title, subtitle: row.subtitle ?? "", imageUrl: row.imageUrl };
  }
  return rows;
}

/** Hash of the editable content (see the file header). */
function versionOf(banner: { position: BannerPosition; linkUrl: string | null; isActive: boolean; startsAt: Date | null; endsAt: Date | null }, rows: Record<LocaleCode, BannerRowDto>): string {
  const content = JSON.stringify([
    banner.position,
    banner.linkUrl ?? "",
    banner.isActive,
    banner.startsAt?.toISOString() ?? "",
    banner.endsAt?.toISOString() ?? "",
    LOCALE_CODES.map((code) => (rows[code].exists ? [code, rows[code].title, rows[code].subtitle, rows[code].imageUrl] : [code])),
  ]);
  return createHash("sha1").update(content).digest("hex").slice(0, 16);
}

const likeValue = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

async function linkTargets(locale: LocaleCode, banners: readonly { linkUrl: string | null }[]): Promise<Map<string, BannerLinkTarget>> {
  const categoryIds = new Set<number>();
  const productIds = new Set<number>();
  for (const banner of banners) {
    const link = parseLinkUrl(banner.linkUrl);
    if (link.kind === "category" && link.categoryId) categoryIds.add(link.categoryId);
    if (link.kind === "product" && link.productId) productIds.add(link.productId);
  }
  const [categories, products] = await Promise.all([
    categoryIds.size === 0
      ? Promise.resolve([])
      : prisma.category.findMany({
          where: { id: { in: [...categoryIds] } },
          select: {
            id: true,
            isActive: true,
            imageUrl: true,
            translations: { where: translationFilter(locale), select: { locale: true, name: true } },
            parent: { select: { translations: { where: translationFilter(locale), select: { locale: true, name: true } } } },
          },
        }),
    productIds.size === 0
      ? Promise.resolve([])
      : prisma.product.findMany({
          where: { id: { in: [...productIds] } },
          select: {
            id: true,
            sku: true,
            isActive: true,
            translations: { where: translationFilter(locale), select: { locale: true, name: true } },
            images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true, thumbUrl: true } },
          },
        }),
  ]);
  const map = new Map<string, BannerLinkTarget>();
  for (const id of categoryIds) {
    const row = categories.find((category) => category.id === id);
    const parent = row?.parent ? pickTranslation(row.parent.translations, locale)?.name ?? null : null;
    map.set(`category:${id}`, {
      kind: "category",
      id,
      label: row ? pickTranslation(row.translations, locale)?.name ?? `#${id}` : null,
      secondary: parent,
      imageUrl: row?.imageUrl ?? null,
      inactive: row ? !row.isActive : false,
      missing: !row,
    });
  }
  for (const id of productIds) {
    const row = products.find((product) => product.id === id);
    const image = row?.images[0];
    map.set(`product:${id}`, {
      kind: "product",
      id,
      label: row ? pickTranslation(row.translations, locale)?.name ?? row.sku : null,
      secondary: row?.sku ?? null,
      imageUrl: image ? (image.thumbUrl ?? image.url) : null,
      inactive: row ? !row.isActive : false,
      missing: !row,
    });
  }
  return map;
}

function toDto(banner: BannerRow, locale: LocaleCode, targets: Map<string, BannerLinkTarget>, now: number): AdminBannerDto {
  const rows = rowsOf(banner.translations);
  const link = parseLinkUrl(banner.linkUrl);
  const targetKey = link.kind === "category" ? `category:${link.categoryId}` : link.kind === "product" ? `product:${link.productId}` : null;
  const titleRow = pickTranslation(
    banner.translations.filter((row) => row.title.trim() !== ""),
    locale,
  ) ?? banner.translations.find((row) => row.title.trim() !== "");
  const english = rows[DEFAULT_LOCALE];
  const thumbSource = english.imageUrl || LOCALE_CODES.map((code) => rows[code].imageUrl).find((url) => url !== "") || "";
  const schedule = {
    isActive: banner.isActive,
    startsAt: banner.startsAt?.toISOString() ?? null,
    endsAt: banner.endsAt?.toISOString() ?? null,
  };
  return {
    id: banner.id,
    position: banner.position,
    sortOrder: banner.sortOrder,
    ...schedule,
    linkUrl: banner.linkUrl,
    link,
    linkTarget: targetKey ? (targets.get(targetKey) ?? null) : null,
    rows,
    statuses: statusesOf(
      "banner",
      Object.fromEntries(
        LOCALE_CODES.filter((code) => rows[code].exists).map((code) => [
          code,
          { needsReview: rows[code].needsReview, values: { title: rows[code].title, subtitle: rows[code].subtitle, imageUrl: rows[code].imageUrl } },
        ]),
      ),
    ),
    status: bannerStatus(schedule, now),
    title: titleRow?.title ?? "",
    titleLocale: titleRow ? fromDbLocale(titleRow.locale) : null,
    thumbUrl: thumbSource ? (thumbUrlFor(thumbSource) ?? thumbSource) : null,
    displayable: english.title.trim() !== "" && english.imageUrl.trim() !== "",
    version: versionOf(banner, rows),
  };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** Every banner (all positions), ordered by position then sortOrder, with its editor data. */
export async function listAdminBanners(user: StaffUser, locale: LocaleCode): Promise<AdminBannerDto[]> {
  assertAdmin(user);
  const banners = await prisma.banner.findMany({ orderBy: [{ position: "asc" }, { sortOrder: "asc" }, { id: "asc" }], include: bannerInclude });
  const targets = await linkTargets(locale, banners);
  const now = Date.now();
  const order = (position: BannerPosition) => BANNER_POSITIONS.indexOf(position);
  return banners.map((banner) => toDto(banner, locale, targets, now)).sort((a, b) => order(a.position) - order(b.position) || a.sortOrder - b.sortOrder || a.id - b.id);
}

/** One banner with its editor data, or null when it does not exist. */
export async function getAdminBanner(user: StaffUser, locale: LocaleCode, id: number): Promise<AdminBannerDto | null> {
  assertAdmin(user);
  if (!isRowId(id)) return null;
  const banner = await prisma.banner.findUnique({ where: { id }, include: bannerInclude });
  if (!banner) return null;
  return toDto(banner, locale, await linkTargets(locale, [banner]), Date.now());
}

/** Products for the link picker: SKU (exact first), "#id", or the name in the admin locale or English. */
export async function searchLinkProducts(user: StaffUser, locale: LocaleCode, query: string, limit = 8): Promise<BannerLinkProduct[]> {
  assertAdmin(user);
  const q = query.trim().replace(/\s+/g, " ").slice(0, 100);
  if (q === "") return [];
  const like = likeValue(q);
  const idMatch = /^#?(\d{1,10})$/.exec(q);
  const or: Prisma.ProductWhereInput[] = [
    { sku: { contains: like } },
    { translations: { some: { locale: { in: [toDbLocale(locale), toDbLocale(DEFAULT_LOCALE)] }, name: { contains: like } } } },
  ];
  if (idMatch) or.push({ id: Number(idMatch[1]) });
  const rows = await prisma.product.findMany({
    where: { OR: or },
    orderBy: [{ isActive: "desc" }, { soldCount: "desc" }, { id: "asc" }],
    take: 40,
    select: {
      id: true,
      sku: true,
      isActive: true,
      brand: { select: { translations: { where: translationFilter(locale), select: { locale: true, name: true } } } },
      translations: { where: translationFilter(locale), select: { locale: true, name: true } },
      images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true, thumbUrl: true } },
    },
  });
  const upper = q.toUpperCase();
  const rank = (row: (typeof rows)[number]) => (row.sku.toUpperCase() === upper || (idMatch && row.id === Number(idMatch[1])) ? 0 : 1);
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => rank(a.row) - rank(b.row) || a.index - b.index)
    .slice(0, limit)
    .map(({ row }) => ({
      id: row.id,
      sku: row.sku,
      name: pickTranslation(row.translations, locale)?.name ?? row.sku,
      brand: row.brand ? (pickTranslation(row.brand.translations, locale)?.name ?? null) : null,
      imageUrl: row.images[0] ? (row.images[0].thumbUrl ?? row.images[0].url) : null,
      isActive: row.isActive,
    }));
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export type SaveBannerResult =
  | { ok: true; id: number; created: boolean; banner: AdminBannerDto }
  | { ok: false; error: "validation"; fieldErrors: AdminFieldErrors }
  | { ok: false; error: "not_found" | "conflict" };

class SaveAbort extends Error {
  constructor(readonly result: Exclude<SaveBannerResult, { ok: true }>) {
    super(result.error);
  }
}

const sameRow = (row: BannerRowDto, values: { title: string; subtitle: string; imageUrl: string }): boolean =>
  row.exists && row.title === values.title && row.subtitle === values.subtitle && row.imageUrl === values.imageUrl;

const isFilled = (values: { title: string; subtitle: string; imageUrl: string }): boolean => values.title !== "" || values.subtitle !== "" || values.imageUrl !== "";

/** Checks that a category / product link points at an existing row. */
async function linkTargetError(link: BannerLinkValues, db: Prisma.TransactionClient): Promise<AdminFieldErrors | null> {
  if (link.kind === "category" && link.categoryId) {
    const found = await db.category.count({ where: { id: link.categoryId } });
    if (found === 0) return { "link.categoryId": BANNER_ERRORS.linkTarget };
  }
  if (link.kind === "product" && link.productId) {
    const found = await db.product.count({ where: { id: link.productId } });
    if (found === 0) return { "link.productId": BANNER_ERRORS.linkTarget };
  }
  return null;
}

/**
 * Creates (values.id null) or updates a banner with its translations in one
 * transaction. `values` must already have passed bannerFormSchema; `version`
 * is required for updates (the editor's loaded version).
 */
export async function saveBannerAs(user: StaffUser, locale: LocaleCode, values: BannerFormValues, version: string | null): Promise<SaveBannerResult> {
  assertAdmin(user);
  const linkUrl = buildLinkUrl(values.link);
  const startsAt = values.startsAt ? new Date(values.startsAt) : null;
  const endsAt = values.endsAt ? new Date(values.endsAt) : null;
  const creating = values.id === null;
  let removedUrls: string[] = [];

  let id: number;
  try {
    id = await prisma.$transaction(async (tx) => {
      const linkErrors = await linkTargetError(values.link, tx);
      if (linkErrors) throw new SaveAbort({ ok: false, error: "validation", fieldErrors: linkErrors });

      let bannerId: number;
      let previous: Record<LocaleCode, BannerRowDto>;
      let mainBefore: Record<string, unknown> | null = null;
      if (creating) {
        // Uploads need the banner id, so a new banner is saved without images.
        const imageErrors: AdminFieldErrors = {};
        for (const code of LOCALE_CODES) if (values.translations[code].imageUrl !== "") imageErrors[`translations.${code}.imageUrl`] = BANNER_ERRORS.imageInvalid;
        if (Object.keys(imageErrors).length > 0) throw new SaveAbort({ ok: false, error: "validation", fieldErrors: imageErrors });
        const last = await tx.banner.aggregate({ where: { position: values.position }, _max: { sortOrder: true } });
        const created = await tx.banner.create({
          data: { position: values.position, linkUrl, isActive: values.isActive, startsAt, endsAt, sortOrder: (last._max.sortOrder ?? -1) + 1 },
          select: { id: true },
        });
        bannerId = created.id;
        previous = rowsOf([]);
      } else {
        bannerId = values.id as number;
        // Lock the row: concurrent saves of the same banner run one after the other.
        const locked = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM \`Banner\` WHERE id = ${bannerId} FOR UPDATE`;
        if (locked.length === 0) throw new SaveAbort({ ok: false, error: "not_found" });
        const current = await tx.banner.findUnique({ where: { id: bannerId }, include: bannerInclude });
        if (!current) throw new SaveAbort({ ok: false, error: "not_found" });
        previous = rowsOf(current.translations);
        if (version === null || versionOf(current, previous) !== version) throw new SaveAbort({ ok: false, error: "conflict" });

        // Every image must be this banner's: already stored on one of its rows, or an upload into its folder.
        const known = new Set(current.translations.map((row) => row.imageUrl).filter((url) => url !== ""));
        const imageErrors: AdminFieldErrors = {};
        for (const code of LOCALE_CODES) {
          const url = values.translations[code].imageUrl;
          if (url !== "" && !known.has(url) && !isUploadUrlForEntity(url, "banner", bannerId)) imageErrors[`translations.${code}.imageUrl`] = BANNER_ERRORS.imageInvalid;
        }
        if (Object.keys(imageErrors).length > 0) throw new SaveAbort({ ok: false, error: "validation", fieldErrors: imageErrors });

        mainBefore = { position: current.position, linkUrl: current.linkUrl, isActive: current.isActive, startsAt: current.startsAt, endsAt: current.endsAt };
        const positionChanged = current.position !== values.position;
        let sortOrder = current.sortOrder;
        if (positionChanged) {
          const last = await tx.banner.aggregate({ where: { position: values.position }, _max: { sortOrder: true } });
          sortOrder = (last._max.sortOrder ?? -1) + 1;
        }
        await tx.banner.update({ where: { id: bannerId }, data: { position: values.position, linkUrl, isActive: values.isActive, startsAt, endsAt, sortOrder } });
      }

      // Translation save rule (see the file header).
      const auditBefore: Record<string, Record<string, unknown> | null> = {};
      const auditAfter: Record<string, Record<string, unknown> | null> = {};
      const auditRow = (row: { title: string; subtitle: string; imageUrl: string }) => ({ title: row.title, subtitle: row.subtitle, imageUrl: row.imageUrl });
      for (const code of LOCALE_CODES) {
        const next = values.translations[code];
        const before = previous[code];
        const dbLocale = toDbLocale(code);
        if (!isFilled(next)) {
          if (before.exists && code !== DEFAULT_LOCALE) {
            await tx.bannerTranslation.deleteMany({ where: { bannerId, locale: dbLocale } });
            auditBefore[code] = auditRow(before);
            auditAfter[code] = null;
          }
          continue;
        }
        if (sameRow(before, next)) continue;
        const data = { title: next.title, subtitle: next.subtitle === "" ? null : next.subtitle, imageUrl: next.imageUrl, needsReview: false };
        await tx.bannerTranslation.upsert({
          where: { bannerId_locale: { bannerId, locale: dbLocale } },
          create: { bannerId, locale: dbLocale, ...data },
          update: data,
        });
        auditBefore[code] = before.exists ? auditRow(before) : null;
        auditAfter[code] = auditRow(next);
      }
      const mainAfter = { position: values.position, linkUrl, isActive: values.isActive, startsAt, endsAt };
      const translations = keyedDiff(auditBefore, auditAfter);
      if (mainBefore === null) {
        await writeAdminLog(tx, user, { action: "banner.create", entity: "banner", entityId: bannerId, before: null, after: { ...mainAfter, translations: translations.after } });
      } else {
        const diff = changedFields(mainBefore, mainAfter);
        const entryBefore: Record<string, unknown> = { ...diff.before };
        const entryAfter: Record<string, unknown> = { ...diff.after };
        if (!isEmptyDiff(translations)) {
          entryBefore.translations = translations.before;
          entryAfter.translations = translations.after;
        }
        if (Object.keys(entryAfter).length > 0 || Object.keys(entryBefore).length > 0) {
          await writeAdminLog(tx, user, { action: "banner.update", entity: "banner", entityId: bannerId, before: entryBefore, after: entryAfter });
        }
      }

      const stillUsed = new Set(LOCALE_CODES.map((code) => (isFilled(values.translations[code]) ? values.translations[code].imageUrl : "")).filter((url) => url !== ""));
      removedUrls = [...new Set(LOCALE_CODES.map((code) => previous[code].imageUrl).filter((url) => url !== "" && !stillUsed.has(url)))];
      return bannerId;
    });
  } catch (error) {
    if (error instanceof SaveAbort) return error.result;
    throw error;
  }

  // Storage clean-up after the commit (uploads only; seeded remote URLs are ignored).
  if (removedUrls.length > 0) {
    await deleteUploadedImages(removedUrls, { scope: { kind: "banner", entityId: id } }).catch((error: unknown) => {
      console.error(`[admin/banners] could not delete replaced images of banner ${id}`, error);
    });
  }

  const banner = await getAdminBanner(user, locale, id);
  if (!banner) return { ok: false, error: "not_found" };
  return { ok: true, id, created: creating, banner };
}

/** Deletes a banner (translations cascade) and then its upload folder. */
export async function deleteBannerAs(user: StaffUser, id: number): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  assertAdmin(user);
  if (!isRowId(id)) return { ok: false, error: "not_found" };
  const deleted = await prisma.$transaction(async (tx) => {
    const current = await tx.banner.findUnique({ where: { id }, include: bannerInclude });
    const result = await tx.banner.deleteMany({ where: { id } });
    if (result.count === 0 || !current) return 0;
    const english = current.translations.find((row) => row.locale === toDbLocale(DEFAULT_LOCALE));
    await writeAdminLog(tx, user, {
      action: "banner.delete",
      entity: "banner",
      entityId: id,
      before: { position: current.position, linkUrl: current.linkUrl, isActive: current.isActive, title: english?.title ?? null, imageUrl: english?.imageUrl ?? null },
      after: null,
    });
    return result.count;
  });
  if (deleted === 0) return { ok: false, error: "not_found" };
  await deleteEntityUploads("banner", id).catch((error: unknown) => {
    console.error(`[admin/banners] could not delete the uploads of banner ${id}`, error);
  });
  return { ok: true };
}

/**
 * New order of one position: `ids` must be exactly the banners currently in that
 * position (else "conflict": someone added, moved or deleted one meanwhile).
 */
export async function reorderBannersAs(user: StaffUser, position: BannerPositionCode, ids: readonly number[]): Promise<{ ok: true } | { ok: false; error: "conflict" }> {
  assertAdmin(user);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM \`Banner\` WHERE position = ${position} FOR UPDATE`;
    const current = await tx.banner.findMany({ where: { position }, select: { id: true, sortOrder: true } });
    const wanted = [...new Set(ids)];
    if (wanted.length !== ids.length || wanted.length !== current.length || !current.every((row) => wanted.includes(row.id))) {
      return { ok: false as const, error: "conflict" as const };
    }
    const moved: { id: number; from: number; to: number }[] = [];
    for (const [index, id] of wanted.entries()) {
      const row = current.find((item) => item.id === id);
      if (row && row.sortOrder !== index) {
        await tx.banner.update({ where: { id }, data: { sortOrder: index } });
        moved.push({ id, from: row.sortOrder, to: index });
      }
    }
    await writeAdminLogs(
      tx,
      user,
      moved.map((row) => ({ action: "banner.reorder", entity: "banner" as const, entityId: row.id, before: { position, sortOrder: row.from }, after: { position, sortOrder: row.to } })),
    );
    return { ok: true as const };
  });
}

/** Switches a banner on or off. */
export async function setBannerActiveAs(user: StaffUser, id: number, isActive: boolean): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  assertAdmin(user);
  if (!isRowId(id)) return { ok: false, error: "not_found" };
  return prisma.$transaction(async (tx) => {
    const current = await tx.banner.findUnique({ where: { id }, select: { isActive: true } });
    const result = await tx.banner.updateMany({ where: { id }, data: { isActive } });
    if (result.count === 0 || !current) return { ok: false as const, error: "not_found" as const };
    if (current.isActive !== isActive) {
      await writeAdminLog(tx, user, {
        action: isActive ? "banner.activate" : "banner.deactivate",
        entity: "banner",
        entityId: id,
        before: { isActive: current.isActive },
        after: { isActive },
      });
    }
    return { ok: true as const };
  });
}
