/**
 * Writes by signed-in shoppers on product pages: reviews and questions (both
 * stored for moderation) and "helpful" votes on reviews. Server only; called
 * from src/actions/reviews.ts after the session user is known. These
 * functions trust `userId` — never expose them as server actions directly.
 */
import { Prisma } from "@prisma/client";
import type { LocaleCode } from "@/config/site";
import { toDbLocale } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";

export const REVIEW_TEXT_MIN = 10;
export const REVIEW_TEXT_MAX = 2000;
export const QUESTION_TEXT_MIN = 5;
export const QUESTION_TEXT_MAX = 1000;
/** Upper bound for one "which of these did I vote for" lookup (a reviews page holds far fewer). */
export const MAX_VOTE_LOOKUP = 100;

type Db = typeof prisma | Prisma.TransactionClient;

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

async function activeProductExists(db: Db, productId: number): Promise<boolean> {
  const product = await db.product.findFirst({ where: { id: productId, isActive: true }, select: { id: true } });
  return product !== null;
}

/** Serialises concurrent writes of one user (double submits) on the User row; false when the user is gone. */
async function lockUser(tx: Prisma.TransactionClient, userId: number): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
  return rows.length > 0;
}

export type CreateReviewResult = { ok: true; reviewId: number } | { ok: false; error: "not_found" | "already_reviewed" };

/**
 * Stores a review for moderation (isApproved = false; product rating and
 * review counts only change when it is approved). One review per user and
 * product, pending or published.
 */
export async function createUserReview(
  userId: number,
  input: { productId: number; rating: number; text: string; locale: LocaleCode },
): Promise<CreateReviewResult> {
  if (!(await activeProductExists(prisma, input.productId))) return { ok: false, error: "not_found" };
  return prisma.$transaction(async (tx): Promise<CreateReviewResult> => {
    if (!(await lockUser(tx, userId))) return { ok: false, error: "not_found" };
    const existing = await tx.review.findFirst({ where: { userId, productId: input.productId }, select: { id: true } });
    if (existing) return { ok: false, error: "already_reviewed" };
    const review = await tx.review.create({
      data: {
        productId: input.productId,
        userId,
        rating: input.rating,
        text: input.text,
        locale: toDbLocale(input.locale),
        isApproved: false,
      },
      select: { id: true },
    });
    return { ok: true, reviewId: review.id };
  });
}

export type CreateQuestionResult = { ok: true; questionId: number } | { ok: false; error: "not_found" };

/** Stores a question for moderation (isApproved = false); it is listed once approved. */
export async function createUserQuestion(
  userId: number,
  input: { productId: number; text: string; locale: LocaleCode },
): Promise<CreateQuestionResult> {
  if (!(await activeProductExists(prisma, input.productId))) return { ok: false, error: "not_found" };
  const question = await prisma.question.create({
    data: { productId: input.productId, userId, text: input.text, locale: toDbLocale(input.locale), isApproved: false },
    select: { id: true },
  });
  return { ok: true, questionId: question.id };
}

export type SetVoteResult =
  | { ok: true; helpfulCount: number; voted: boolean }
  | { ok: false; error: "not_found" | "own_review" };

/**
 * Sets the user's "helpful" vote on a published review to `helpful`
 * (idempotent: voting twice counts once, un-voting twice removes once).
 * `Review.helpfulCount` moves together with the ReviewVote row in one
 * transaction that first locks the review row, so concurrent clicks are
 * serialised per review (no deadlock between the vote insert's foreign-key
 * lock and the counter update) and the counter cannot drift.
 */
export async function setReviewVote(userId: number, reviewId: number, helpful: boolean): Promise<SetVoteResult> {
  const review = await prisma.review.findFirst({
    where: { id: reviewId, isApproved: true, product: { isActive: true } },
    select: { userId: true },
  });
  if (!review) return { ok: false, error: "not_found" };
  if (review.userId === userId) return { ok: false, error: "own_review" };

  const write = () =>
    prisma.$transaction(async (tx): Promise<SetVoteResult> => {
      const locked = await tx.$queryRaw<{ helpfulCount: number }[]>`
        SELECT helpfulCount FROM \`Review\` WHERE id = ${reviewId} FOR UPDATE`;
      if (locked.length === 0) return { ok: false, error: "not_found" };
      const count = Number(locked[0].helpfulCount);
      const existing = await tx.reviewVote.findUnique({
        where: { reviewId_userId: { reviewId, userId } },
        select: { reviewId: true },
      });
      if (helpful) {
        if (existing) return { ok: true, helpfulCount: count, voted: true };
        await tx.reviewVote.create({ data: { reviewId, userId } });
        const updated = await tx.review.update({
          where: { id: reviewId },
          data: { helpfulCount: { increment: 1 } },
          select: { helpfulCount: true },
        });
        return { ok: true, helpfulCount: updated.helpfulCount, voted: true };
      }
      if (!existing) return { ok: true, helpfulCount: count, voted: false };
      await tx.reviewVote.delete({ where: { reviewId_userId: { reviewId, userId } } });
      // Never below zero, even if the denormalised counter was edited by hand.
      const next = Math.max(0, count - 1);
      if (next !== count) await tx.review.update({ where: { id: reviewId }, data: { helpfulCount: next } });
      return { ok: true, helpfulCount: next, voted: false };
    });

  try {
    return await write();
  } catch (error) {
    // A concurrent first vote by the same user can still collide on the primary key: re-read the outcome.
    if (isUniqueViolation(error)) return write();
    throw error;
  }
}

/** Which of the given reviews the user has voted helpful (input order kept, duplicates removed). */
export async function getUserReviewVotes(userId: number, reviewIds: number[]): Promise<number[]> {
  const unique = [...new Set(reviewIds)].slice(0, MAX_VOTE_LOOKUP);
  if (unique.length === 0) return [];
  const rows = await prisma.reviewVote.findMany({
    where: { userId, reviewId: { in: unique } },
    select: { reviewId: true },
  });
  const voted = new Set(rows.map((row) => row.reviewId));
  return unique.filter((id) => voted.has(id));
}
