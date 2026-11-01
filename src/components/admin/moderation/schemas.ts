/**
 * Moderation input schemas and limits (ISOMORPHIC: the reply / answer forms and
 * src/actions/admin/moderation.ts validate with the same schemas). Messages are
 * admin.form.errors.* keys (F2's builders).
 */
import { z } from "zod";
import { idField, requiredText } from "@/components/admin/form/schema";

/** Store reply under a review (Review.storeReply is TEXT; the storefront review itself is ≤ 2000). */
export const STORE_REPLY_MAX = 2000;
/** Official answer to a question. */
export const ANSWER_TEXT_MAX = 2000;
/** One bulk action at most (a table page holds ≤ 100 rows). */
export const MODERATION_BATCH_MAX = 100;

export const replyFormSchema = z.object({ text: requiredText({ min: 2, max: STORE_REPLY_MAX }) });
export type ReplyFormValues = z.input<typeof replyFormSchema>;

export const answerFormSchema = z.object({
  text: requiredText({ min: 2, max: ANSWER_TEXT_MAX }),
  /** ADMIN only: approve a pending / hidden question together with the answer. */
  approve: z.boolean().optional(),
});
export type AnswerFormValues = z.input<typeof answerFormSchema>;

/** Editing an existing official answer (text only). */
export const answerEditSchema = z.object({ text: answerFormSchema.shape.text });

export const idsInputSchema = z.object({ ids: z.array(idField()).min(1).max(MODERATION_BATCH_MAX) });
