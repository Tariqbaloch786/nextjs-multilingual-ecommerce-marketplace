/**
 * Review and question moderation for the admin (server only).
 *
 * Moderation states (Phase 6 contract):
 *   pending  = !isApproved && moderatedAt == null   (new submissions)
 *   approved =  isApproved                          (listed on the storefront)
 *   hidden   = !isApproved && moderatedAt != null   (rejected by staff)
 * Approve / hide set moderatedAt = now.
 *
 * Who may do what (enforced here, not only in the UI):
 *   ADMIN  → everything: list, approve, hide, delete, store replies, official answers.
 *   SELLER → reviews / questions on their own products only (reviewScope / questionScope):
 *            list them, reply to reviews as the store and answer questions (and edit or
 *            delete the official answers they wrote). Approve / hide / delete are ADMIN
 *            only, so a seller cannot hide criticism of their own products.
 *
 * Ratings: every approve / hide / delete of reviews recomputes Product.rating (average
 * of the APPROVED reviews, rounded to one decimal exactly like prisma/seed.ts) and
 * Product.reviewsCount in the same transaction. The product rows are locked first
 * (FOR UPDATE, in id order) and the transaction runs in READ COMMITTED, so concurrent
 * moderation of reviews of the same product is serialised and the last writer sees
 * every committed change. The rating is written with raw SQL so Product.updatedAt (the
 * product editor's optimistic-concurrency token) does not move.
 *
 * Audit (src/lib/admin/audit.ts), in each write's transaction, one entry per row that
 * actually changed: review.approve / review.hide / review.delete, review.reply /
 * review.replyDelete, question.approve / question.hide / question.delete, answer.create /
 * answer.update / answer.delete (sellers' replies and answers are logged with their role).
 */
import { Prisma } from "@prisma/client";
import { MODERATION_BATCH_MAX } from "@/components/admin/moderation/schemas";
import { DEFAULT_LOCALE, type LocaleCode } from "@/config/site";
import { AdminAccessError, isAdmin, productScope, questionScope, reviewScope, type StaffUser } from "@/lib/admin/access";
import { compactText, writeAdminLog, writeAdminLogs } from "@/lib/admin/audit";
import { fromDbLocale, pickTranslation, toDbLocale, translationFilter } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";

export const MODERATION_STATES = ["pending", "approved", "hidden"] as const;
export type ModerationState = (typeof MODERATION_STATES)[number];

/** Upper bound of one bulk action (the table never selects more than a page of 100). */
const MAX_MODERATION_BATCH = MODERATION_BATCH_MAX;

type Db = typeof prisma | Prisma.TransactionClient;

export function moderationStateOf(row: { isApproved: boolean; moderatedAt: Date | null }): ModerationState {
  if (row.isApproved) return "approved";
  return row.moderatedAt === null ? "pending" : "hidden";
}

/** Where fragment of one state (Review and Question share the two columns). */
function stateWhere(state: ModerationState): { isApproved: boolean; moderatedAt?: null | { not: null } } {
  switch (state) {
    case "pending":
      return { isApproved: false, moderatedAt: null };
    case "approved":
      return { isApproved: true };
    case "hidden":
      return { isApproved: false, moderatedAt: { not: null } };
  }
}

/** Escapes LIKE wildcards (Prisma passes `contains` values through unescaped). */
const likeValue = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

const uniqueIds = (ids: readonly number[]): number[] => [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id > 0);

function assertAdmin(user: StaffUser, what: string): void {
  if (!isAdmin(user)) throw new AdminAccessError("forbidden", `seller account ${user.id} tried to ${what}`);
}

// ---------------------------------------------------------------------------
// Shared DTO parts
// ---------------------------------------------------------------------------

export interface ModerationProduct {
  id: number;
  sku: string;
  /** Name in the admin locale (English fallback); "" when the product has no translation at all. */
  name: string;
  /** Locale of `name` (for the `lang` attribute). */
  nameLocale: LocaleCode;
  /** Storefront slug in the admin locale (English fallback); null without a translation. */
  slug: string | null;
  thumbUrl: string | null;
  isActive: boolean;
}

export interface ModerationAuthor {
  id: number;
  name: string | null;
  /** Only for admins (sellers never see customer contact data). */
  email: string | null;
}

const productSelect = (locale: LocaleCode) =>
  ({
    id: true,
    sku: true,
    isActive: true,
    translations: { where: translationFilter(locale), select: { locale: true, name: true, slug: true } },
    images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true, thumbUrl: true } },
  }) satisfies Prisma.ProductSelect;

type ProductRow = Prisma.ProductGetPayload<{ select: ReturnType<typeof productSelect> }>;

function toProduct(row: ProductRow, locale: LocaleCode): ModerationProduct {
  const translation = pickTranslation(row.translations, locale);
  const image = row.images[0];
  return {
    id: row.id,
    sku: row.sku,
    name: translation?.name ?? "",
    nameLocale: translation ? fromDbLocale(translation.locale) : DEFAULT_LOCALE,
    slug: translation?.slug ?? null,
    thumbUrl: image ? (image.thumbUrl ?? image.url) : null,
    isActive: row.isActive,
  };
}

function toAuthor(user: StaffUser, row: { id: number; name: string | null; email: string | null }): ModerationAuthor {
  return { id: row.id, name: row.name, email: isAdmin(user) ? row.email : null };
}

function photosOf(value: Prisma.JsonValue | null): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** Product name / SKU search shared by reviews and questions. */
function productSearch(locale: LocaleCode, q: string): Prisma.ProductWhereInput[] {
  const value = likeValue(q);
  return [{ sku: { contains: value } }, { translations: { some: { ...translationFilter(locale), name: { contains: value } } } }];
}

// ---------------------------------------------------------------------------
// Ratings
// ---------------------------------------------------------------------------

/** Locks the product rows in id order (serialises rating recomputes of the same products). */
async function lockProducts(tx: Prisma.TransactionClient, productIds: readonly number[]): Promise<void> {
  if (productIds.length === 0) return;
  const ids = [...productIds].sort((a, b) => a - b);
  await tx.$queryRaw`SELECT id FROM \`Product\` WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
}

/** Same rounding as prisma/seed.ts (recomputeProductRatings): one decimal, half up. */
export function roundRating(average: number | null): string {
  return (Math.round((average ?? 0) * 10) / 10).toFixed(1);
}

/**
 * Product.rating / reviewsCount from the APPROVED reviews of the given products.
 * Raw UPDATE so Product.updatedAt stays untouched (it is the product editor's
 * concurrency token, and a review approval is not an edit of the product).
 */
export async function recomputeProductRatings(db: Db, productIds: readonly number[]): Promise<void> {
  const ids = uniqueIds(productIds);
  if (ids.length === 0) return;
  const stats = await db.review.groupBy({
    by: ["productId"],
    where: { productId: { in: ids }, isApproved: true },
    _avg: { rating: true },
    _count: { _all: true },
  });
  const byProduct = new Map(stats.map((stat) => [stat.productId, stat]));
  for (const id of ids) {
    const stat = byProduct.get(id);
    const rating = roundRating(stat?._avg.rating ?? null);
    const count = stat?._count._all ?? 0;
    await db.$executeRaw`UPDATE \`Product\` SET rating = ${rating}, reviewsCount = ${count} WHERE id = ${id}`;
  }
}

const RATING_TX = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 20_000 } as const;

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

export interface AdminReviewRow {
  id: number;
  rating: number;
  text: string | null;
  photos: string[];
  /** Language the review was written in (use as `lang` on the text). */
  locale: LocaleCode;
  helpfulCount: number;
  createdAt: string;
  state: ModerationState;
  moderatedAt: string | null;
  storeReply: string | null;
  storeReplyAt: string | null;
  author: ModerationAuthor;
  product: ModerationProduct;
}

export type ReviewTab = ModerationState | "all";
export type ReviewSort = "createdAt" | "rating" | "helpfulCount";

export interface ReviewListFilter {
  status: ReviewTab;
  q: string;
  ratings: readonly number[];
  locale: LocaleCode | null;
  photos: boolean | null;
  reply: boolean | null;
  productId: number | null;
  sort: { id: ReviewSort; desc: boolean };
  page: number;
  pageSize: number;
}

export interface ReviewListResult {
  rows: AdminReviewRow[];
  total: number;
  page: number;
  pageCount: number;
  /** Per tab, with the same filters (search, rating, …) applied. */
  counts: Record<ReviewTab, number>;
}

const reviewInclude = (locale: LocaleCode) =>
  ({
    user: { select: { id: true, name: true, email: true } },
    product: { select: productSelect(locale) },
  }) satisfies Prisma.ReviewInclude;

type ReviewWithRelations = Prisma.ReviewGetPayload<{ include: ReturnType<typeof reviewInclude> }>;

function toReviewRow(user: StaffUser, locale: LocaleCode, row: ReviewWithRelations): AdminReviewRow {
  return {
    id: row.id,
    rating: row.rating,
    text: row.text,
    photos: photosOf(row.photos),
    locale: fromDbLocale(row.locale),
    helpfulCount: row.helpfulCount,
    createdAt: row.createdAt.toISOString(),
    state: moderationStateOf(row),
    moderatedAt: row.moderatedAt?.toISOString() ?? null,
    storeReply: row.storeReply,
    storeReplyAt: row.storeReplyAt?.toISOString() ?? null,
    author: toAuthor(user, row.user),
    product: toProduct(row.product, locale),
  };
}

function reviewFilterWhere(user: StaffUser, locale: LocaleCode, filter: Omit<ReviewListFilter, "status" | "sort" | "page" | "pageSize">): Prisma.ReviewWhereInput {
  const and: Prisma.ReviewWhereInput[] = [reviewScope(user)];
  const ratings = filter.ratings.filter((value) => Number.isInteger(value) && value >= 1 && value <= 5);
  if (ratings.length > 0) and.push({ rating: { in: ratings } });
  if (filter.locale) and.push({ locale: toDbLocale(filter.locale) });
  if (filter.photos === true) and.push({ photos: { not: Prisma.DbNull } });
  if (filter.photos === false) and.push({ photos: { equals: Prisma.DbNull } });
  if (filter.reply === true) and.push({ storeReply: { not: null } });
  if (filter.reply === false) and.push({ storeReply: null });
  if (filter.productId !== null) and.push({ productId: filter.productId });
  if (filter.q !== "") {
    const value = likeValue(filter.q);
    const or: Prisma.ReviewWhereInput[] = [
      { text: { contains: value } },
      { storeReply: { contains: value } },
      { product: { OR: productSearch(locale, filter.q) } },
    ];
    // Author names are customer data: searchable for everyone who sees the row, emails for admins only.
    or.push({ user: { name: { contains: value } } });
    if (isAdmin(user)) or.push({ user: { email: { contains: value } } });
    if (/^\d{1,10}$/.test(filter.q)) or.push({ id: Number(filter.q) });
    and.push({ OR: or });
  }
  return { AND: and };
}

function reviewOrderBy(sort: ReviewListFilter["sort"]): Prisma.ReviewOrderByWithRelationInput[] {
  const dir = sort.desc ? "desc" : "asc";
  switch (sort.id) {
    case "rating":
      return [{ rating: dir }, { createdAt: "desc" }, { id: "desc" }];
    case "helpfulCount":
      return [{ helpfulCount: dir }, { createdAt: "desc" }, { id: "desc" }];
    default:
      return [{ createdAt: dir }, { id: dir }];
  }
}

/** One page of reviews in the user's scope, plus the count of every status tab. */
export async function listAdminReviews(user: StaffUser, locale: LocaleCode, filter: ReviewListFilter): Promise<ReviewListResult> {
  const base = reviewFilterWhere(user, locale, filter);
  const withState = (state: ModerationState): Prisma.ReviewWhereInput => ({ AND: [base, stateWhere(state)] });
  const where = filter.status === "all" ? base : withState(filter.status);
  const [pending, approved, hidden] = await Promise.all(MODERATION_STATES.map((state) => prisma.review.count({ where: withState(state) })));
  const counts: Record<ReviewTab, number> = { pending, approved, hidden, all: pending + approved + hidden };
  const total = counts[filter.status];
  const pageCount = Math.max(1, Math.ceil(total / filter.pageSize));
  const page = Math.min(Math.max(1, filter.page), pageCount);
  const rows = await prisma.review.findMany({
    where,
    orderBy: reviewOrderBy(filter.sort),
    skip: (page - 1) * filter.pageSize,
    take: filter.pageSize,
    include: reviewInclude(locale),
  });
  return { rows: rows.map((row) => toReviewRow(user, locale, row)), total, page, pageCount, counts };
}

/** One review in the user's scope (deep links), or null. */
export async function getAdminReview(user: StaffUser, locale: LocaleCode, id: number): Promise<AdminReviewRow | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const row = await prisma.review.findFirst({ where: { AND: [{ id }, reviewScope(user)] }, include: reviewInclude(locale) });
  return row ? toReviewRow(user, locale, row) : null;
}

export type ReviewModeration = "approve" | "hide";

export interface ModerationResult {
  /** Rows whose state changed (rows already in the target state are left alone). */
  updated: number;
  /** Ids that exist (the rest were deleted meanwhile and are skipped). */
  found: number;
}

/**
 * ADMIN only: approves or hides reviews and recomputes the ratings of their
 * products in the same transaction. Ids that no longer exist are skipped;
 * none existing → AdminAccessError("not_found").
 */
export async function moderateReviews(user: StaffUser, ids: readonly number[], action: ReviewModeration): Promise<ModerationResult> {
  assertAdmin(user, `${action} reviews`);
  const list = uniqueIds(ids).slice(0, MAX_MODERATION_BATCH);
  if (list.length === 0) throw new AdminAccessError("not_found", "no review ids");
  return prisma.$transaction(async (tx) => {
    const rows = await tx.review.findMany({ where: { id: { in: list } }, select: { id: true, productId: true } });
    if (rows.length === 0) throw new AdminAccessError("not_found", "reviews do not exist");
    const productIds = uniqueIds(rows.map((row) => row.productId));
    await lockProducts(tx, productIds);
    const found = rows.map((row) => row.id);
    // States under the product locks (every moderation of these reviews takes them first).
    const states = await tx.review.findMany({ where: { id: { in: found } }, select: { id: true, productId: true, isApproved: true, moderatedAt: true } });
    const target: ModerationState = action === "approve" ? "approved" : "hidden";
    const changing = states.filter((row) => moderationStateOf(row) !== target);
    const now = new Date();
    const result =
      action === "approve"
        ? await tx.review.updateMany({ where: { id: { in: found }, isApproved: false }, data: { isApproved: true, moderatedAt: now } })
        : await tx.review.updateMany({
            where: { id: { in: found }, OR: [{ isApproved: true }, { moderatedAt: null }] },
            data: { isApproved: false, moderatedAt: now },
          });
    if (result.count > 0) await recomputeProductRatings(tx, productIds);
    await writeAdminLogs(
      tx,
      user,
      changing.map((row) => ({
        action: `review.${action}`,
        entity: "review" as const,
        entityId: row.id,
        before: { productId: row.productId, state: moderationStateOf(row) },
        after: { productId: row.productId, state: target },
      })),
    );
    return { updated: result.count, found: found.length };
  }, RATING_TX);
}

/** Products of the given reviews (storefront revalidation after moderation). */
export async function productIdsOfReviews(ids: readonly number[]): Promise<number[]> {
  const list = uniqueIds(ids);
  if (list.length === 0) return [];
  const rows = await prisma.review.findMany({ where: { id: { in: list } }, select: { productId: true } });
  return uniqueIds(rows.map((row) => row.productId));
}

/** Products of the given questions (storefront revalidation after moderation). */
export async function productIdsOfQuestions(ids: readonly number[]): Promise<number[]> {
  const list = uniqueIds(ids);
  if (list.length === 0) return [];
  const rows = await prisma.question.findMany({ where: { id: { in: list } }, select: { productId: true } });
  return uniqueIds(rows.map((row) => row.productId));
}

/** Product of an answer's question, or null. */
export async function productIdOfAnswer(answerId: number): Promise<number | null> {
  if (!Number.isSafeInteger(answerId) || answerId <= 0) return null;
  const row = await prisma.answer.findUnique({ where: { id: answerId }, select: { question: { select: { productId: true } } } });
  return row?.question.productId ?? null;
}

/** ADMIN only: deletes reviews (their helpful votes cascade) and recomputes the ratings. */
export async function deleteReviews(user: StaffUser, ids: readonly number[]): Promise<{ deleted: number }> {
  assertAdmin(user, "delete reviews");
  const list = uniqueIds(ids).slice(0, MAX_MODERATION_BATCH);
  if (list.length === 0) throw new AdminAccessError("not_found", "no review ids");
  return prisma.$transaction(async (tx) => {
    const rows = await tx.review.findMany({ where: { id: { in: list } }, select: { id: true, productId: true } });
    if (rows.length === 0) throw new AdminAccessError("not_found", "reviews do not exist");
    const productIds = uniqueIds(rows.map((row) => row.productId));
    await lockProducts(tx, productIds);
    const doomed = await tx.review.findMany({
      where: { id: { in: rows.map((row) => row.id) } },
      select: { id: true, productId: true, userId: true, rating: true, text: true, locale: true, isApproved: true, moderatedAt: true },
    });
    const result = await tx.review.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
    await recomputeProductRatings(tx, productIds);
    await writeAdminLogs(
      tx,
      user,
      doomed.map((row) => ({
        action: "review.delete",
        entity: "review" as const,
        entityId: row.id,
        before: { productId: row.productId, userId: row.userId, rating: row.rating, locale: fromDbLocale(row.locale), state: moderationStateOf(row), text: compactText(row.text) },
        after: null,
      })),
    );
    return { deleted: result.count };
  }, RATING_TX);
}

/**
 * Sets (text) or removes (null) the store's public reply under a review. Staff in
 * scope only: a seller may reply on reviews of their own products. The reply is
 * shown on the storefront once the review is approved.
 */
export async function setReviewReply(user: StaffUser, id: number, text: string | null): Promise<{ storeReply: string | null; storeReplyAt: string | null }> {
  const now = new Date();
  const data = text === null ? { storeReply: null, storeReplyAt: null } : { storeReply: text, storeReplyAt: now };
  const where: Prisma.ReviewWhereInput = { AND: [{ id }, reviewScope(user)] };
  await prisma.$transaction(async (tx) => {
    const current = await tx.review.findFirst({ where, select: { productId: true, storeReply: true } });
    const result = await tx.review.updateMany({ where, data });
    if (result.count === 0 || !current) throw new AdminAccessError("not_found", `review ${id} not in scope of user ${user.id}`);
    if (current.storeReply !== data.storeReply) {
      await writeAdminLog(tx, user, {
        action: text === null ? "review.replyDelete" : "review.reply",
        entity: "review",
        entityId: id,
        before: { productId: current.productId, storeReply: current.storeReply },
        after: { productId: current.productId, storeReply: data.storeReply },
      });
    }
  });
  return { storeReply: data.storeReply, storeReplyAt: data.storeReplyAt?.toISOString() ?? null };
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

export interface AdminAnswerDto {
  id: number;
  text: string;
  isOfficial: boolean;
  createdAt: string;
  author: { id: number; name: string | null };
  /** Whether the current staff user may edit / delete this answer (also checked on the server). */
  canEdit: boolean;
  canDelete: boolean;
}

export interface AdminQuestionRow {
  id: number;
  text: string;
  locale: LocaleCode;
  createdAt: string;
  state: ModerationState;
  moderatedAt: string | null;
  author: ModerationAuthor;
  product: ModerationProduct;
  answers: AdminAnswerDto[];
  /** Approved and still without an official answer. */
  unanswered: boolean;
}

export const QUESTION_TABS = ["pending", "unanswered", "approved", "hidden", "all"] as const;
export type QuestionTab = (typeof QUESTION_TABS)[number];
export type QuestionSort = "createdAt";

export interface QuestionListFilter {
  status: QuestionTab;
  q: string;
  locale: LocaleCode | null;
  answered: boolean | null;
  productId: number | null;
  sort: { id: QuestionSort; desc: boolean };
  page: number;
  pageSize: number;
}

export interface QuestionListResult {
  rows: AdminQuestionRow[];
  total: number;
  page: number;
  pageCount: number;
  counts: Record<QuestionTab, number>;
}

/** Approved, without an official (store) answer. */
const UNANSWERED_WHERE: Prisma.QuestionWhereInput = { isApproved: true, answers: { none: { isOfficial: true } } };

const questionInclude = (locale: LocaleCode) =>
  ({
    user: { select: { id: true, name: true, email: true } },
    product: { select: productSelect(locale) },
    answers: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { user: { select: { id: true, name: true } } } },
  }) satisfies Prisma.QuestionInclude;

type QuestionWithRelations = Prisma.QuestionGetPayload<{ include: ReturnType<typeof questionInclude> }>;

/** Edit: official answers (admins: any, sellers: their own). Delete: admins any answer, sellers their own official ones. */
function answerPermissions(user: StaffUser, answer: { isOfficial: boolean; userId: number }): { canEdit: boolean; canDelete: boolean } {
  if (isAdmin(user)) return { canEdit: answer.isOfficial, canDelete: true };
  const own = answer.isOfficial && answer.userId === user.id;
  return { canEdit: own, canDelete: own };
}

function toQuestionRow(user: StaffUser, locale: LocaleCode, row: QuestionWithRelations): AdminQuestionRow {
  return {
    id: row.id,
    text: row.text,
    locale: fromDbLocale(row.locale),
    createdAt: row.createdAt.toISOString(),
    state: moderationStateOf(row),
    moderatedAt: row.moderatedAt?.toISOString() ?? null,
    author: toAuthor(user, row.user),
    product: toProduct(row.product, locale),
    answers: row.answers.map((answer) => ({
      id: answer.id,
      text: answer.text,
      isOfficial: answer.isOfficial,
      createdAt: answer.createdAt.toISOString(),
      author: { id: answer.user.id, name: answer.user.name },
      ...answerPermissions(user, answer),
    })),
    unanswered: row.isApproved && !row.answers.some((answer) => answer.isOfficial),
  };
}

function questionFilterWhere(user: StaffUser, locale: LocaleCode, filter: Omit<QuestionListFilter, "status" | "sort" | "page" | "pageSize">): Prisma.QuestionWhereInput {
  const and: Prisma.QuestionWhereInput[] = [questionScope(user)];
  if (filter.locale) and.push({ locale: toDbLocale(filter.locale) });
  if (filter.answered === true) and.push({ answers: { some: { isOfficial: true } } });
  if (filter.answered === false) and.push({ answers: { none: { isOfficial: true } } });
  if (filter.productId !== null) and.push({ productId: filter.productId });
  if (filter.q !== "") {
    const value = likeValue(filter.q);
    const or: Prisma.QuestionWhereInput[] = [
      { text: { contains: value } },
      { answers: { some: { text: { contains: value } } } },
      { product: { OR: productSearch(locale, filter.q) } },
      { user: { name: { contains: value } } },
    ];
    if (isAdmin(user)) or.push({ user: { email: { contains: value } } });
    if (/^\d{1,10}$/.test(filter.q)) or.push({ id: Number(filter.q) });
    and.push({ OR: or });
  }
  return { AND: and };
}

function questionTabWhere(tab: Exclude<QuestionTab, "all">): Prisma.QuestionWhereInput {
  return tab === "unanswered" ? UNANSWERED_WHERE : stateWhere(tab);
}

/** One page of questions in the user's scope, plus the count of every tab. */
export async function listAdminQuestions(user: StaffUser, locale: LocaleCode, filter: QuestionListFilter): Promise<QuestionListResult> {
  const base = questionFilterWhere(user, locale, filter);
  const tabs = ["pending", "unanswered", "approved", "hidden"] as const;
  const [pending, unanswered, approved, hidden] = await Promise.all(tabs.map((tab) => prisma.question.count({ where: { AND: [base, questionTabWhere(tab)] } })));
  const counts: Record<QuestionTab, number> = { pending, unanswered, approved, hidden, all: pending + approved + hidden };
  const where = filter.status === "all" ? base : { AND: [base, questionTabWhere(filter.status)] };
  const total = counts[filter.status];
  const pageCount = Math.max(1, Math.ceil(total / filter.pageSize));
  const page = Math.min(Math.max(1, filter.page), pageCount);
  const dir = filter.sort.desc ? "desc" : "asc";
  const rows = await prisma.question.findMany({
    where,
    orderBy: [{ createdAt: dir }, { id: dir }],
    skip: (page - 1) * filter.pageSize,
    take: filter.pageSize,
    include: questionInclude(locale),
  });
  return { rows: rows.map((row) => toQuestionRow(user, locale, row)), total, page, pageCount, counts };
}

/** One question in the user's scope (deep links and refreshes after answering), or null. */
export async function getAdminQuestion(user: StaffUser, locale: LocaleCode, id: number): Promise<AdminQuestionRow | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const row = await prisma.question.findFirst({ where: { AND: [{ id }, questionScope(user)] }, include: questionInclude(locale) });
  return row ? toQuestionRow(user, locale, row) : null;
}

export type QuestionModeration = "approve" | "hide";

/** ADMIN only: approves or hides questions (rows already in the target state are left alone). */
export async function moderateQuestions(user: StaffUser, ids: readonly number[], action: QuestionModeration): Promise<ModerationResult> {
  assertAdmin(user, `${action} questions`);
  const list = uniqueIds(ids).slice(0, MAX_MODERATION_BATCH);
  if (list.length === 0) throw new AdminAccessError("not_found", "no question ids");
  return prisma.$transaction(async (tx) => {
    // Locked read of the current states (id order) so the audit names exactly the rows that change.
    const states = await tx.$queryRaw<{ id: number; productId: number; isApproved: number | boolean; moderatedAt: Date | null }[]>`
      SELECT id, productId, isApproved, moderatedAt FROM \`Question\` WHERE id IN (${Prisma.join(list)}) ORDER BY id FOR UPDATE`;
    const found = states.length;
    if (found === 0) throw new AdminAccessError("not_found", "questions do not exist");
    const target: ModerationState = action === "approve" ? "approved" : "hidden";
    const now = new Date();
    const result =
      action === "approve"
        ? await tx.question.updateMany({ where: { id: { in: list }, isApproved: false }, data: { isApproved: true, moderatedAt: now } })
        : await tx.question.updateMany({
            where: { id: { in: list }, OR: [{ isApproved: true }, { moderatedAt: null }] },
            data: { isApproved: false, moderatedAt: now },
          });
    const entries = states
      .map((row) => ({ id: Number(row.id), productId: Number(row.productId), state: moderationStateOf({ isApproved: Boolean(Number(row.isApproved)), moderatedAt: row.moderatedAt }) }))
      .filter((row) => row.state !== target)
      .map((row) => ({
        action: `question.${action}`,
        entity: "question" as const,
        entityId: row.id,
        before: { productId: row.productId, state: row.state },
        after: { productId: row.productId, state: target },
      }));
    await writeAdminLogs(tx, user, entries);
    return { updated: result.count, found };
  });
}

/** ADMIN only: deletes questions with their answers. */
export async function deleteQuestions(user: StaffUser, ids: readonly number[]): Promise<{ deleted: number }> {
  assertAdmin(user, "delete questions");
  const list = uniqueIds(ids).slice(0, MAX_MODERATION_BATCH);
  if (list.length === 0) throw new AdminAccessError("not_found", "no question ids");
  return prisma.$transaction(async (tx) => {
    const doomed = await tx.question.findMany({
      where: { id: { in: list } },
      select: { id: true, productId: true, userId: true, text: true, locale: true, isApproved: true, moderatedAt: true, _count: { select: { answers: true } } },
    });
    const result = await tx.question.deleteMany({ where: { id: { in: list } } });
    if (result.count === 0) throw new AdminAccessError("not_found", "questions do not exist");
    await writeAdminLogs(
      tx,
      user,
      doomed.map((row) => ({
        action: "question.delete",
        entity: "question" as const,
        entityId: row.id,
        before: { productId: row.productId, userId: row.userId, locale: fromDbLocale(row.locale), state: moderationStateOf(row), answers: row._count.answers, text: compactText(row.text) },
        after: null,
      })),
    );
    return { deleted: result.count };
  });
}

/**
 * Answers a question on behalf of the store (isOfficial = true, written by the
 * staff user). Sellers: questions on their own products only. With `approve`
 * (ADMIN only) a pending or hidden question is approved in the same transaction.
 */
export async function createOfficialAnswer(user: StaffUser, questionId: number, text: string, options: { approve?: boolean } = {}): Promise<{ answerId: number; approved: boolean }> {
  if (options.approve) assertAdmin(user, "approve a question while answering");
  return prisma.$transaction(async (tx) => {
    const question = await tx.question.findFirst({
      where: { AND: [{ id: questionId }, questionScope(user)] },
      select: { id: true, productId: true, isApproved: true, moderatedAt: true },
    });
    if (!question) throw new AdminAccessError("not_found", `question ${questionId} not in scope of user ${user.id}`);
    const answer = await tx.answer.create({ data: { questionId, userId: user.id, text, isOfficial: true }, select: { id: true } });
    let approved = false;
    if (options.approve && !question.isApproved) {
      await tx.question.update({ where: { id: questionId }, data: { isApproved: true, moderatedAt: new Date() } });
      approved = true;
    }
    await writeAdminLogs(tx, user, [
      { action: "answer.create", entity: "answer", entityId: answer.id, before: null, after: { questionId, productId: question.productId, isOfficial: true, text: compactText(text) } },
      approved
        ? {
            action: "question.approve",
            entity: "question",
            entityId: questionId,
            before: { productId: question.productId, state: moderationStateOf(question) },
            after: { productId: question.productId, state: "approved" },
          }
        : null,
    ]);
    return { answerId: answer.id, approved };
  });
}

/** Where fragment of answers the user may edit (official; sellers: their own, on their products). */
function editableAnswerWhere(user: StaffUser, answerId: number): Prisma.AnswerWhereInput {
  return { AND: [{ id: answerId, isOfficial: true }, isAdmin(user) ? {} : { userId: user.id }, { question: questionScope(user) }] };
}

/** Edits an official answer (admins: any; sellers: their own on their products). */
export async function updateOfficialAnswer(user: StaffUser, answerId: number, text: string): Promise<void> {
  const where = editableAnswerWhere(user, answerId);
  await prisma.$transaction(async (tx) => {
    const current = await tx.answer.findFirst({ where, select: { questionId: true, text: true, question: { select: { productId: true } } } });
    const result = await tx.answer.updateMany({ where, data: { text } });
    if (result.count === 0 || !current) throw new AdminAccessError("not_found", `answer ${answerId} not editable by user ${user.id}`);
    if (current.text !== text) {
      await writeAdminLog(tx, user, {
        action: "answer.update",
        entity: "answer",
        entityId: answerId,
        before: { questionId: current.questionId, productId: current.question.productId, text: compactText(current.text) },
        after: { questionId: current.questionId, productId: current.question.productId, text: compactText(text) },
      });
    }
  });
}

/** Deletes an answer (admins: any answer; sellers: their own official answers on their products). */
export async function deleteAnswer(user: StaffUser, answerId: number): Promise<void> {
  const where: Prisma.AnswerWhereInput = isAdmin(user) ? { id: answerId } : editableAnswerWhere(user, answerId);
  await prisma.$transaction(async (tx) => {
    const current = await tx.answer.findFirst({ where, select: { questionId: true, userId: true, isOfficial: true, text: true, question: { select: { productId: true } } } });
    const result = await tx.answer.deleteMany({ where });
    if (result.count === 0 || !current) throw new AdminAccessError("not_found", `answer ${answerId} not deletable by user ${user.id}`);
    await writeAdminLog(tx, user, {
      action: "answer.delete",
      entity: "answer",
      entityId: answerId,
      before: { questionId: current.questionId, productId: current.question.productId, userId: current.userId, isOfficial: current.isOfficial, text: compactText(current.text) },
      after: null,
    });
  });
}

/** Name of a product in the user's scope for the "Product: …" filter chip; null when out of scope or missing. */
export async function getScopedProduct(user: StaffUser, locale: LocaleCode, id: number): Promise<ModerationProduct | null> {
  const row = await prisma.product.findFirst({ where: { AND: [{ id }, productScope(user)] }, select: productSelect(locale) });
  return row ? toProduct(row, locale) : null;
}

// ---------------------------------------------------------------------------
// Dashboard numbers
// ---------------------------------------------------------------------------

export interface ModerationCounts {
  pendingReviews: number;
  pendingQuestions: number;
  /** Approved questions without an official answer. */
  unansweredQuestions: number;
}

/**
 * Queue sizes in the user's scope (dashboard "Needs attention"). Links:
 * /admin/reviews?status=pending, /admin/questions?status=pending, /admin/questions?status=unanswered.
 */
export async function getModerationCounts(user: StaffUser): Promise<ModerationCounts> {
  const [pendingReviews, pendingQuestions, unansweredQuestions] = await Promise.all([
    prisma.review.count({ where: { AND: [reviewScope(user), stateWhere("pending")] } }),
    prisma.question.count({ where: { AND: [questionScope(user), stateWhere("pending")] } }),
    prisma.question.count({ where: { AND: [questionScope(user), UNANSWERED_WHERE] } }),
  ]);
  return { pendingReviews, pendingQuestions, unansweredQuestions };
}
