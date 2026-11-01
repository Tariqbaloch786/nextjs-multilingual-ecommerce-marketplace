"use client";

import { BadgeCheck, Check, ExternalLink, EyeOff, MessageSquareReply, Pencil, Trash2 } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  answerQuestion,
  approveQuestions,
  deleteAnswerAction,
  deleteQuestionsAction,
  hideQuestions,
  loadQuestion,
  updateAnswer,
} from "@/actions/admin/moderation";
import { AdminForm, useAdminForm } from "@/components/admin/form/AdminForm";
import { CheckboxField, TextareaField } from "@/components/admin/form/fields";
import { useUnsavedChangesGuard } from "@/components/admin/form/FormActions";
import { DetailItem, DetailSection, ProductThumb, StateBadge } from "@/components/admin/moderation/moderation-ui";
import { ANSWER_TEXT_MAX, answerEditSchema, answerFormSchema, type AnswerFormValues } from "@/components/admin/moderation/schemas";
import { useAdminStoreName } from "@/components/admin/settings/StoreNamesProvider";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { Drawer } from "@/components/admin/ui/Modal";
import { getLocaleConfig, type LocaleCode } from "@/config/site";
import { Link } from "@/i18n/navigation";
import type { AdminAnswerDto, AdminQuestionRow } from "@/lib/admin/moderation";

export interface QuestionDrawerProps {
  question: AdminQuestionRow;
  /** ADMIN: approve / hide / delete (sellers only answer; the server enforces it too). */
  canModerate: boolean;
  /** Focus the answer form at once (row action "Answer as the store"). */
  focusAnswer: boolean;
  onClose: () => void;
  onChange: (question: AdminQuestionRow) => void;
  onDeleted: (id: number) => void;
}

type Busy = "approve" | "hide" | "delete" | `answer-${number}` | null;

/**
 * Detail drawer of one question: product, author, text, moderation (ADMIN), the
 * answers (official ones editable by their author / admins) and the form that
 * answers as the store. After each answer change the question is reloaded so the
 * permissions and the "unanswered" state stay exact.
 */
export function QuestionDrawer({ question, canModerate, focusAnswer, onClose, onChange, onDeleted }: QuestionDrawerProps) {
  const t = useTranslations("admin.questions");
  const tForm = useTranslations("admin.form");
  const format = useFormatter();
  const adminLocale = useLocale() as LocaleCode;
  const storeName = useAdminStoreName();
  const notify = useAdminToast();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState<Busy>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDirty, setEditDirty] = useState(false);
  const approveByDefault = canModerate && question.state !== "approved";
  const form = useAdminForm(answerFormSchema, { defaultValues: { text: "", approve: approveByDefault } });
  const { setFocus } = form;
  const submitting = form.formState.isSubmitting;
  const dirty = form.formState.dirtyFields.text === true || editDirty;

  const askDiscard = () =>
    confirm({ title: tForm("discardTitle"), description: tForm("discardText"), confirmLabel: tForm("discard"), cancelLabel: tForm("keepEditing"), destructive: true });
  useUnsavedChangesGuard(dirty && !submitting, askDiscard);

  useEffect(() => {
    if (!focusAnswer) return;
    const frame = requestAnimationFrame(() => setFocus("text"));
    return () => cancelAnimationFrame(frame);
  }, [focusAnswer, setFocus]);

  const locked = busy !== null || submitting;

  async function requestClose() {
    if (locked) return;
    if (dirty && !(await askDiscard())) return;
    onClose();
  }

  /** Reloads the question (answers, permissions, state) after a change. */
  async function reload(): Promise<AdminQuestionRow | null> {
    try {
      const result = await loadQuestion({ id: question.id, locale: adminLocale });
      if (result.ok) {
        onChange(result.question);
        return result.question;
      }
      notify.actionError(result.error);
    } catch {
      notify.actionError("unknown");
    }
    return null;
  }

  async function moderate(action: "approve" | "hide") {
    setBusy(action);
    try {
      const result = await (action === "approve" ? approveQuestions : hideQuestions)({ ids: [question.id] });
      if (!result.ok) {
        notify.actionError(result.error);
        return;
      }
      notify.success(result.updated === 0 ? t("toast.unchanged") : t(action === "approve" ? "toast.approved" : "toast.hidden"));
      const fresh = await reload();
      if (fresh) form.setValue("approve", canModerate && fresh.state !== "approved");
    } catch {
      notify.actionError("unknown");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    const ok = await confirm({ title: t("confirm.deleteTitle"), description: t("confirm.deleteText"), confirmLabel: t("actions.delete"), destructive: true });
    if (!ok) return;
    setBusy("delete");
    try {
      const result = await deleteQuestionsAction({ ids: [question.id] });
      if (!result.ok) {
        notify.actionError(result.error);
        return;
      }
      notify.success(t("toast.deleted"));
      onDeleted(question.id);
    } catch {
      notify.actionError("unknown");
    } finally {
      setBusy(null);
    }
  }

  async function submitAnswer(values: AnswerFormValues) {
    const approve = canModerate && question.state !== "approved" && values.approve === true;
    const result = await answerQuestion({ questionId: question.id, text: values.text, approve });
    if (result.ok) {
      notify.success(result.approved ? t("toast.answerPublishedApproved") : t("toast.answerPublished"));
      const fresh = await reload();
      form.reset({ text: "", approve: canModerate && (fresh ?? question).state !== "approved" && !result.approved });
    }
    return result;
  }

  async function removeAnswer(answer: AdminAnswerDto) {
    const ok = await confirm({ title: t("confirm.deleteAnswerTitle"), description: t("confirm.deleteAnswerText"), confirmLabel: t("answer.delete"), destructive: true });
    if (!ok) return;
    setBusy(`answer-${answer.id}`);
    try {
      const result = await deleteAnswerAction({ answerId: answer.id });
      if (!result.ok) {
        notify.actionError(result.error);
        return;
      }
      notify.success(t("toast.answerDeleted"));
      await reload();
    } catch {
      notify.actionError("unknown");
    } finally {
      setBusy(null);
    }
  }

  const { product } = question;
  const productName = product.name || t("untitledProduct", { id: product.id });
  const dateTime = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });

  const footer = canModerate ? (
    <>
      <Button variant="dangerGhost" icon={Trash2} loading={busy === "delete"} disabled={locked} onClick={() => void remove()} className="me-auto">
        {t("actions.delete")}
      </Button>
      {question.state !== "hidden" && (
        <Button icon={EyeOff} loading={busy === "hide"} disabled={locked} onClick={() => void moderate("hide")}>
          {t("actions.hide")}
        </Button>
      )}
      {question.state !== "approved" && (
        <Button variant="primary" icon={Check} loading={busy === "approve"} disabled={locked} onClick={() => void moderate("approve")}>
          {t("actions.approve")}
        </Button>
      )}
    </>
  ) : undefined;

  return (
    <>
      <Drawer
        open
        onClose={() => void requestClose()}
        title={t("detail.title", { id: question.id })}
        description={<StateBadge state={question.state} label={t(`state.${question.state}`)} />}
        dismissible={!locked}
        size="lg"
        footer={footer}
      >
        <div className="space-y-5">
          <div className="flex min-w-0 items-start gap-3">
            <ProductThumb product={product} size={56} />
            <div className="min-w-0 flex-1">
              <p lang={product.name ? product.nameLocale : undefined} className="font-medium wrap-break-word">
                {productName}
              </p>
              <p className="font-mono text-xs text-muted-foreground">{product.sku}</p>
              <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <Link href={`/admin/products/${product.id}`} className="text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-700">
                  {t("actions.editProduct")}
                </Link>
                {product.isActive && product.slug && (
                  <Link
                    href={`/p/${product.slug}#questions`}
                    target="_blank"
                    rel="noopener"
                    className="inline-flex items-center gap-1 text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-700"
                  >
                    {t("actions.viewOnStore")}
                    <ExternalLink aria-hidden="true" className="size-3.5" />
                  </Link>
                )}
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-1 gap-x-4 gap-y-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
            <DetailItem label={t("detail.author")}>
              <span className="block">{question.author.name ?? t("unknownAuthor")}</span>
              {question.author.email && <span className="block text-xs text-muted-foreground">{question.author.email}</span>}
              {canModerate && (
                <Link href={`/admin/customers/${question.author.id}`} className="text-xs text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-700">
                  {t("actions.openCustomer")}
                </Link>
              )}
            </DetailItem>
            <DetailItem label={t("detail.asked")}>{dateTime(question.createdAt)}</DetailItem>
            <DetailItem label={t("detail.language")}>
              <span lang={question.locale}>{getLocaleConfig(question.locale).nativeName}</span>
            </DetailItem>
            <DetailItem label={t("detail.moderated")}>{question.moderatedAt ? dateTime(question.moderatedAt) : t("detail.notModerated")}</DetailItem>
          </dl>

          <DetailSection title={t("detail.text")}>
            <p lang={question.locale} className="text-sm leading-relaxed whitespace-pre-line wrap-break-word">
              {question.text}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">{canModerate ? t("detail.approveHint") : t("sellerNote")}</p>
          </DetailSection>

          <DetailSection title={t("detail.answers")}>
            {question.answers.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("detail.noAnswers")}</p>
            ) : (
              <ul className="space-y-3">
                {question.answers.map((answer) => (
                  <li
                    key={answer.id}
                    className={`rounded-sm px-3 py-2 ${answer.isOfficial ? "border-s-4 border-brand-300 bg-surface-muted" : "border border-border bg-surface"}`}
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      {answer.isOfficial ? (
                        <span className="inline-flex items-center gap-1 rounded-sm bg-brand-50 px-1.5 py-0.5 font-semibold text-brand-800">
                          <BadgeCheck aria-hidden="true" className="size-3.5 shrink-0" />
                          {t("detail.official")}
                        </span>
                      ) : (
                        <span className="font-medium text-foreground">{t("detail.customerAnswer")}</span>
                      )}
                      <span>
                        {t("detail.answeredAt", {
                          name: answer.isOfficial ? `${storeName} (${answer.author.name ?? t("detail.staff")})` : (answer.author.name ?? t("unknownAuthor")),
                          date: dateTime(answer.createdAt),
                        })}
                      </span>
                      {editingId !== answer.id && (answer.canEdit || answer.canDelete) && (
                        <span className="ms-auto flex gap-1">
                          {answer.canEdit && (
                            <Button size="sm" variant="ghost" icon={Pencil} disabled={locked || editingId !== null} onClick={() => setEditingId(answer.id)}>
                              {t("answer.edit")}
                            </Button>
                          )}
                          {answer.canDelete && (
                            <Button
                              size="sm"
                              variant="dangerGhost"
                              icon={Trash2}
                              loading={busy === `answer-${answer.id}`}
                              disabled={locked || editingId !== null}
                              onClick={() => void removeAnswer(answer)}
                            >
                              {t("answer.delete")}
                            </Button>
                          )}
                        </span>
                      )}
                    </div>
                    {editingId === answer.id ? (
                      <AnswerEditForm
                        answer={answer}
                        lang={question.locale}
                        onDirtyChange={setEditDirty}
                        onCancel={async () => {
                          if (editDirty && !(await askDiscard())) return;
                          setEditDirty(false);
                          setEditingId(null);
                        }}
                        onSaved={async () => {
                          setEditDirty(false);
                          setEditingId(null);
                          notify.success(t("toast.answerUpdated"));
                          await reload();
                        }}
                      />
                    ) : (
                      <p lang={question.locale} className="mt-1 text-sm leading-relaxed whitespace-pre-line wrap-break-word">
                        {answer.text}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </DetailSection>

          <DetailSection title={t("actions.answer")}>
            <AdminForm form={form} onSubmit={submitAnswer} resetOnSuccess={false} aria-label={t("actions.answer")}>
              <TextareaField
                control={form.control}
                name="text"
                label={t("answer.label", { storeName })}
                description={question.state === "approved" ? t("answer.hint") : t("answer.hintNotApproved")}
                placeholder={t("answer.placeholder")}
                rows={4}
                maxLength={ANSWER_TEXT_MAX}
                lang={question.locale}
                required
              />
              {canModerate && question.state !== "approved" && <CheckboxField control={form.control} name="approve" label={t("answer.approveToo")} />}
              <div className="flex justify-end">
                <Button type="submit" variant="primary" icon={MessageSquareReply} loading={submitting} disabled={busy !== null || editingId !== null}>
                  {t("answer.publish")}
                </Button>
              </div>
            </AdminForm>
          </DetailSection>
        </div>
      </Drawer>
      {dialog}
    </>
  );
}

/** Inline editor of one official answer. */
function AnswerEditForm({
  answer,
  lang,
  onDirtyChange,
  onCancel,
  onSaved,
}: {
  answer: AdminAnswerDto;
  lang: LocaleCode;
  onDirtyChange: (dirty: boolean) => void;
  onCancel: () => void | Promise<void>;
  onSaved: () => void | Promise<void>;
}) {
  const t = useTranslations("admin.questions");
  const form = useAdminForm(answerEditSchema, { defaultValues: { text: answer.text } });
  const dirty = form.formState.isDirty;
  const submitting = form.formState.isSubmitting;
  const { setFocus } = form;

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => {
    setFocus("text");
  }, [setFocus]);

  return (
    <div className="mt-2">
      <AdminForm
        form={form}
        aria-label={t("answer.edit")}
        onSubmit={async (values) => {
          const result = await updateAnswer({ answerId: answer.id, text: values.text });
          if (result.ok) await onSaved();
          return result;
        }}
      >
        <TextareaField control={form.control} name="text" label={t("answer.edit")} hideLabel rows={4} maxLength={ANSWER_TEXT_MAX} lang={lang} required />
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" disabled={submitting} onClick={() => void onCancel()}>
            {t("answer.cancelEdit")}
          </Button>
          <Button size="sm" type="submit" variant="primary" loading={submitting}>
            {t("answer.save")}
          </Button>
        </div>
      </AdminForm>
    </div>
  );
}
