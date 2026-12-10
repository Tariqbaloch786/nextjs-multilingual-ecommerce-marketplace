"use server";

/**
 * Product-page server actions: reviews, questions and helpful votes.
 *
 *   loadReviews(...)                      → public, paginated list
 *   submitReview({ productId, rating, text, locale })   → login required, stored for moderation
 *   submitQuestion({ productId, text, locale })         → login required, stored for moderation
 *   voteHelpful({ reviewId, helpful? })   → login required, one vote per user (helpful=false removes it)
 *   getMyReviewVotes({ reviewIds })       → login required, ids the user already voted for
 *
 * Expected failures come back as `{ ok: false, error }`; a missing session is
 * `{ ok: false, error: "auth_required" }` (the client then opens the login dialog).
 */
import { z } from "zod";
import { isLocaleCode, type LocaleCode } from "@/config/site";
import { AuthRequiredError, requireSessionUser, type SessionUser } from "@/lib/auth/session";
import { getReviews, type ReviewList } from "@/lib/i18n-db";
import { consumeRateLimit } from "@/lib/rate-limit";
import {
  createUserQuestion,
  createUserReview,
  getUserReviewVotes,
  MAX_VOTE_LOOKUP,
  QUESTION_TEXT_MAX,
  QUESTION_TEXT_MIN,
  REVIEW_TEXT_MAX,
  REVIEW_TEXT_MIN,
  setReviewVote,
} from "@/lib/review-writes";

const localeSchema = z.custom<LocaleCode>((value) => typeof value === "string" && isLocaleCode(value));
const id = z.number().int().positive();

type AuthRequired = { ok: false; error: "auth_required" };

/** Per-user write limits (src/lib/rate-limit.ts: Redis when REDIS_URL is set, else per process). */
const REVIEW_LIMIT = { limit: 20, windowMs: 60 * 60 * 1000 };
const QUESTION_LIMIT = { limit: 10, windowMs: 10 * 60 * 1000 };

async function withUser<T>(fn: (user: SessionUser) => Promise<T>): Promise<T | AuthRequired> {
  let user: SessionUser;
  try {
    user = await requireSessionUser();
  } catch (error) {
    if (error instanceof AuthRequiredError) return { ok: false, error: "auth_required" };
    throw error;
  }
  return fn(user);
}

const submitReviewSchema = z.object({
  productId: id,
  rating: z.number().int().min(1).max(5),
  text: z.string().trim().min(REVIEW_TEXT_MIN).max(REVIEW_TEXT_MAX),
  locale: localeSchema,
});

export type SubmitReviewResult =
  | { ok: true }
  | AuthRequired
  | { ok: false; error: "invalid_input" | "not_found" | "already_reviewed" | "rate_limited" };

/** Stores the signed-in user's review for moderation (isApproved = false); one per product. */
export async function submitReview(input: unknown): Promise<SubmitReviewResult> {
  const parsed = submitReviewSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user): Promise<SubmitReviewResult> => {
    if (!(await consumeRateLimit(`review:${user.id}`, REVIEW_LIMIT)).allowed) return { ok: false, error: "rate_limited" };
    const result = await createUserReview(user.id, parsed.data);
    return result.ok ? { ok: true } : result;
  });
}

const submitQuestionSchema = z.object({
  productId: id,
  text: z.string().trim().min(QUESTION_TEXT_MIN).max(QUESTION_TEXT_MAX),
  locale: localeSchema,
});

export type SubmitQuestionResult =
  | { ok: true }
  | AuthRequired
  | { ok: false; error: "invalid_input" | "not_found" | "rate_limited" };

/** Stores the signed-in user's question for moderation (isApproved = false). */
export async function submitQuestion(input: unknown): Promise<SubmitQuestionResult> {
  const parsed = submitQuestionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user): Promise<SubmitQuestionResult> => {
    if (!(await consumeRateLimit(`question:${user.id}`, QUESTION_LIMIT)).allowed) return { ok: false, error: "rate_limited" };
    const result = await createUserQuestion(user.id, parsed.data);
    return result.ok ? { ok: true } : result;
  });
}

const voteSchema = z.object({ reviewId: id, helpful: z.boolean().default(true) });

export type VoteHelpfulResult =
  | { ok: true; helpfulCount: number; voted: boolean }
  | AuthRequired
  | { ok: false; error: "invalid_input" | "not_found" | "own_review" };

/**
 * Sets the signed-in user's "helpful" vote on a published review
 * (`helpful: false` withdraws it). Deduplicated per user with ReviewVote;
 * returns the review's new helpfulCount and whether the user now votes for it.
 */
export async function voteHelpful(input: unknown): Promise<VoteHelpfulResult> {
  const parsed = voteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser((user) => setReviewVote(user.id, parsed.data.reviewId, parsed.data.helpful));
}

const myVotesSchema = z.object({ reviewIds: z.array(id).max(MAX_VOTE_LOOKUP) });

/** Which of the given reviews the signed-in user has already voted helpful. */
export async function getMyReviewVotes(
  input: unknown,
): Promise<{ ok: true; ids: number[] } | AuthRequired | { ok: false; error: "invalid_input" }> {
  const parsed = myVotesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user) => ({ ok: true as const, ids: await getUserReviewVotes(user.id, parsed.data.reviewIds) }));
}

const loadReviewsSchema = z.object({
  productId: id,
  stars: z.number().int().min(1).max(5).optional(),
  withPhotos: z.boolean().optional(),
  sort: z.enum(["newest", "helpful"]).default("newest"),
  page: z.number().int().min(1).max(200).default(1),
});

export async function loadReviews(input: unknown): Promise<ReviewList> {
  const { productId, stars, withPhotos, sort, page } = loadReviewsSchema.parse(input);
  return getReviews(productId, { stars, withPhotos, sort, page });
}
