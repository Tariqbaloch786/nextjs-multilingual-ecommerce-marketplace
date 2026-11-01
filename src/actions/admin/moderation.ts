"use server";

/**
 * Review and question moderation actions (Zod-parsed input, typed results).
 *
 * ADMIN only (sellers get `forbidden` before anything is looked up):
 *   approveReviews({ ids }) / hideReviews({ ids }) / deleteReviewsAction({ ids })   → ratings recomputed
 *   approveQuestions({ ids }) / hideQuestions({ ids }) / deleteQuestionsAction({ ids })
 * Staff in scope (sellers: their own products):
 *   saveReviewReply({ id, text }) / removeReviewReply({ id })
 *   answerQuestion({ questionId, text, approve? })     approve: ADMIN only
 *   updateAnswer({ answerId, text }) / deleteAnswerAction({ answerId })
 *   loadQuestion({ id, locale })                        → the refreshed row (answers with permissions)
 *
 * Failures: { ok: false, error: AdminActionError, fieldErrors? } — fieldErrors values are
 * admin.form.errors.* keys. Every write is audited in src/lib/admin/moderation.ts and
 * revalidates the affected products' storefront pages (ratings and review counts on cards
 * of the ISR home page; reviews, replies and Q&A on the product page).
 */
import { z } from "zod";
import { idField, parseAdminInput } from "@/components/admin/form/schema";
import { answerFormSchema, idsInputSchema, replyFormSchema } from "@/components/admin/moderation/schemas";
import { LOCALE_CODES } from "@/config/site";
import { requireAdminAction, requireStaffAction, runAdminAction, type AdminActionFailure } from "@/lib/admin/access";
import { planStorefrontRevalidation, revalidateStorefront } from "@/lib/admin/revalidate";
import {
  createOfficialAnswer,
  deleteAnswer,
  deleteQuestions,
  deleteReviews,
  getAdminQuestion,
  moderateQuestions,
  moderateReviews,
  productIdOfAnswer,
  productIdsOfQuestions,
  productIdsOfReviews,
  setReviewReply,
  updateOfficialAnswer,
  type AdminQuestionRow,
  type ModerationResult,
} from "@/lib/admin/moderation";

type Failure = AdminActionFailure;
type Result<T extends object> = ({ ok: true } & T) | Failure;

const validation = (fieldErrors: Record<string, string>): Failure => ({ ok: false, error: "validation", fieldErrors });

/** Storefront pages of the products the reviews / questions belong to. */
async function revalidateProducts(productIds: readonly number[]): Promise<void> {
  if (productIds.length > 0) await revalidateStorefront({ products: productIds });
}

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

async function runReviewModeration(input: unknown, action: "approve" | "hide"): Promise<Result<ModerationResult>> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(idsInputSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    const result = await moderateReviews(user, parsed.data.ids, action);
    if (result.updated > 0) await revalidateProducts(await productIdsOfReviews(parsed.data.ids));
    return { ok: true as const, ...result };
  });
}

/** ADMIN: approve reviews (they appear on the product page and count in the rating). */
export async function approveReviews(input: unknown): Promise<Result<ModerationResult>> {
  return runReviewModeration(input, "approve");
}

/** ADMIN: hide reviews (removed from the product page and the rating). */
export async function hideReviews(input: unknown): Promise<Result<ModerationResult>> {
  return runReviewModeration(input, "hide");
}

/** ADMIN: delete reviews for good. */
export async function deleteReviewsAction(input: unknown): Promise<Result<{ deleted: number }>> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(idsInputSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    // Resolve the products before the reviews are gone.
    const revalidate = await planStorefrontRevalidation({ products: await productIdsOfReviews(parsed.data.ids) });
    const result = await deleteReviews(user, parsed.data.ids);
    revalidate();
    return { ok: true as const, ...result };
  });
}

const replyInputSchema = replyFormSchema.extend({ id: idField() });

/** Staff in scope: sets the store's public reply under a review. */
export async function saveReviewReply(input: unknown): Promise<Result<{ storeReply: string | null; storeReplyAt: string | null }>> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    const parsed = parseAdminInput(replyInputSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    const reply = await setReviewReply(user, parsed.data.id, parsed.data.text);
    await revalidateProducts(await productIdsOfReviews([parsed.data.id]));
    return { ok: true as const, ...reply };
  });
}

const idInputSchema = z.object({ id: idField() });

/** Staff in scope: removes the store reply. */
export async function removeReviewReply(input: unknown): Promise<Result<{ storeReply: null; storeReplyAt: null }>> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    const parsed = parseAdminInput(idInputSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    await setReviewReply(user, parsed.data.id, null);
    await revalidateProducts(await productIdsOfReviews([parsed.data.id]));
    return { ok: true as const, storeReply: null, storeReplyAt: null };
  });
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

async function runQuestionModeration(input: unknown, action: "approve" | "hide"): Promise<Result<ModerationResult>> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(idsInputSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    const result = await moderateQuestions(user, parsed.data.ids, action);
    if (result.updated > 0) await revalidateProducts(await productIdsOfQuestions(parsed.data.ids));
    return { ok: true as const, ...result };
  });
}

/** ADMIN: approve questions (listed on the product page). */
export async function approveQuestions(input: unknown): Promise<Result<ModerationResult>> {
  return runQuestionModeration(input, "approve");
}

/** ADMIN: hide questions. */
export async function hideQuestions(input: unknown): Promise<Result<ModerationResult>> {
  return runQuestionModeration(input, "hide");
}

/** ADMIN: delete questions with their answers. */
export async function deleteQuestionsAction(input: unknown): Promise<Result<{ deleted: number }>> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    const parsed = parseAdminInput(idsInputSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    const revalidate = await planStorefrontRevalidation({ products: await productIdsOfQuestions(parsed.data.ids) });
    const result = await deleteQuestions(user, parsed.data.ids);
    revalidate();
    return { ok: true as const, ...result };
  });
}

const answerInputSchema = answerFormSchema.extend({ questionId: idField() });

/** Staff in scope: answers as the store (official answer). `approve: true` is ADMIN only. */
export async function answerQuestion(input: unknown): Promise<Result<{ answerId: number; approved: boolean }>> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    const parsed = parseAdminInput(answerInputSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    const result = await createOfficialAnswer(user, parsed.data.questionId, parsed.data.text, { approve: parsed.data.approve === true });
    await revalidateProducts(await productIdsOfQuestions([parsed.data.questionId]));
    return { ok: true as const, ...result };
  });
}

const updateAnswerSchema = z.object({ answerId: idField(), text: answerFormSchema.shape.text });

/** Staff: edits an official answer (admins any, sellers their own). */
export async function updateAnswer(input: unknown): Promise<Result<object>> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    const parsed = parseAdminInput(updateAnswerSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    await updateOfficialAnswer(user, parsed.data.answerId, parsed.data.text);
    const productId = await productIdOfAnswer(parsed.data.answerId);
    if (productId !== null) await revalidateProducts([productId]);
    return { ok: true as const };
  });
}

const answerIdSchema = z.object({ answerId: idField() });

/** Staff: deletes an answer (admins any answer, sellers their own official answers). */
export async function deleteAnswerAction(input: unknown): Promise<Result<object>> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    const parsed = parseAdminInput(answerIdSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    const productId = await productIdOfAnswer(parsed.data.answerId);
    await deleteAnswer(user, parsed.data.answerId);
    if (productId !== null) await revalidateProducts([productId]);
    return { ok: true as const };
  });
}

const loadQuestionSchema = z.object({ id: idField(), locale: z.enum(LOCALE_CODES) });

/** Staff in scope: the question with its answers (the drawer reloads it after answer changes). */
export async function loadQuestion(input: unknown): Promise<Result<{ question: AdminQuestionRow }>> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    const parsed = parseAdminInput(loadQuestionSchema, input);
    if (!parsed.ok) return validation(parsed.fieldErrors);
    const question = await getAdminQuestion(user, parsed.data.locale, parsed.data.id);
    if (!question) return { ok: false as const, error: "not_found" as const };
    return { ok: true as const, question };
  });
}
