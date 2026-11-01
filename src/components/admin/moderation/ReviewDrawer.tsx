"use client";

import { Check, ExternalLink, EyeOff, Pencil, Store, Trash2 } from "lucide-react";
import Image from "next/image";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { approveReviews, deleteReviewsAction, hideReviews, removeReviewReply, saveReviewReply } from "@/actions/admin/moderation";
import { AdminForm, useAdminForm } from "@/components/admin/form/AdminForm";
import { TextareaField } from "@/components/admin/form/fields";
import { useUnsavedChangesGuard } from "@/components/admin/form/FormActions";
import { DetailItem, DetailSection, ProductThumb, StateBadge } from "@/components/admin/moderation/moderation-ui";
import { replyFormSchema, STORE_REPLY_MAX, type ReplyFormValues } from "@/components/admin/moderation/schemas";
import { safeMediaUrl } from "@/components/admin/moderation/table-config";
import { useAdminStoreName } from "@/components/admin/settings/StoreNamesProvider";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { Drawer } from "@/components/admin/ui/Modal";
import { Stars } from "@/components/product/Stars";
import { getLocaleConfig } from "@/config/site";
import { Link } from "@/i18n/navigation";
import type { AdminReviewRow } from "@/lib/admin/moderation";

export interface ReviewDrawerProps {
  review: AdminReviewRow;
  /** ADMIN: approve / hide / delete (sellers only reply; the server enforces it too). */
  canModerate: boolean;
  /** Start with the reply form focused (row action "Reply as the store"). */
  focusReply: boolean;
  onClose: () => void;
  /** The review changed here (state, reply); the parent updates its copy and refreshes the list. */
  onChange: (review: AdminReviewRow) => void;
  onDeleted: (id: number) => void;
}

type Busy = "approve" | "hide" | "delete" | "removeReply" | null;

/**
 * Detail drawer of one review: product, author, rating, full text, photos, the
 * moderation actions (ADMIN) and the store reply (write, edit, remove — staff in scope).
 * Leaving with an unsaved reply asks first.
 */
export function ReviewDrawer({ review, canModerate, focusReply, onClose, onChange, onDeleted }: ReviewDrawerProps) {
  const t = useTranslations("admin.reviews");
  const tCommon = useTranslations("admin.common");
  const tForm = useTranslations("admin.form");
  const format = useFormatter();
  const storeName = useAdminStoreName();
  const notify = useAdminToast();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState<Busy>(null);
  const [editing, setEditing] = useState(focusReply || review.storeReply === null);
  const form = useAdminForm(replyFormSchema, { defaultValues: { text: review.storeReply ?? "" } });
  const dirty = form.formState.isDirty;
  const submitting = form.formState.isSubmitting;
  const { setFocus } = form;

  const askDiscard = () =>
    confirm({ title: tForm("discardTitle"), description: tForm("discardText"), confirmLabel: tForm("discard"), cancelLabel: tForm("keepEditing"), destructive: true });
  useUnsavedChangesGuard(dirty && !submitting, askDiscard);

  useEffect(() => {
    if (!focusReply) return;
    // After the drawer moved focus to its first control.
    const frame = requestAnimationFrame(() => setFocus("text"));
    return () => cancelAnimationFrame(frame);
  }, [focusReply, setFocus]);

  async function requestClose() {
    if (busy !== null || submitting) return;
    if (dirty && !(await askDiscard())) return;
    onClose();
  }

  async function moderate(action: "approve" | "hide") {
    setBusy(action);
    try {
      const result = await (action === "approve" ? approveReviews : hideReviews)({ ids: [review.id] });
      if (!result.ok) {
        notify.actionError(result.error);
        return;
      }
      notify.success(result.updated === 0 ? t("toast.unchanged") : t(action === "approve" ? "toast.approved" : "toast.hidden"));
      onChange({ ...review, state: action === "approve" ? "approved" : "hidden", moderatedAt: result.updated === 0 ? review.moderatedAt : new Date().toISOString() });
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
      const result = await deleteReviewsAction({ ids: [review.id] });
      if (!result.ok) {
        notify.actionError(result.error);
        return;
      }
      notify.success(t("toast.deleted"));
      onDeleted(review.id);
    } catch {
      notify.actionError("unknown");
    } finally {
      setBusy(null);
    }
  }

  async function submitReply(values: ReplyFormValues) {
    const hadReply = review.storeReply !== null;
    const result = await saveReviewReply({ id: review.id, text: values.text });
    if (result.ok) {
      notify.success(hadReply ? t("toast.replyUpdated") : t("toast.replySaved"));
      onChange({ ...review, storeReply: result.storeReply, storeReplyAt: result.storeReplyAt });
      setEditing(false);
    }
    return result;
  }

  async function removeReply() {
    const ok = await confirm({ title: t("confirm.removeReplyTitle"), description: t("confirm.removeReplyText"), confirmLabel: t("reply.remove"), destructive: true });
    if (!ok) return;
    setBusy("removeReply");
    try {
      const result = await removeReviewReply({ id: review.id });
      if (!result.ok) {
        notify.actionError(result.error);
        return;
      }
      notify.success(t("toast.replyRemoved"));
      onChange({ ...review, storeReply: null, storeReplyAt: null });
      form.reset({ text: "" });
      setEditing(true);
    } catch {
      notify.actionError("unknown");
    } finally {
      setBusy(null);
    }
  }

  async function cancelEdit() {
    if (dirty && !(await askDiscard())) return;
    form.reset({ text: review.storeReply ?? "" });
    setEditing(false);
  }

  const { product } = review;
  const productName = product.name || t("untitledProduct", { id: product.id });
  const authorName = review.author.name ?? t("unknownAuthor");
  const photos = review.photos.map((photo) => safeMediaUrl(photo)).filter((photo): photo is string => photo !== null);
  const dateTime = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const locked = busy !== null || submitting;

  const footer = canModerate ? (
    <>
      <Button variant="dangerGhost" icon={Trash2} loading={busy === "delete"} disabled={locked} onClick={() => void remove()} className="me-auto">
        {t("actions.delete")}
      </Button>
      {review.state !== "hidden" && (
        <Button icon={EyeOff} loading={busy === "hide"} disabled={locked} onClick={() => void moderate("hide")}>
          {t("actions.hide")}
        </Button>
      )}
      {review.state !== "approved" && (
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
        title={t("detail.title", { id: review.id })}
        description={<StateBadge state={review.state} label={t(`state.${review.state}`)} />}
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
                    href={`/p/${product.slug}#reviews`}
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
            <DetailItem label={t("detail.rating")}>
              <span className="inline-flex items-center gap-2">
                <Stars rating={review.rating} size="sm" />
                <span>{t("ratingLabel", { rating: review.rating })}</span>
              </span>
            </DetailItem>
            <DetailItem label={t("detail.author")}>
              <span className="block">{authorName}</span>
              {review.author.email && <span className="block text-xs text-muted-foreground">{review.author.email}</span>}
              {canModerate && (
                <Link href={`/admin/customers/${review.author.id}`} className="text-xs text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-700">
                  {t("actions.openCustomer")}
                </Link>
              )}
            </DetailItem>
            <DetailItem label={t("detail.written")}>{dateTime(review.createdAt)}</DetailItem>
            <DetailItem label={t("detail.language")}>
              <span lang={review.locale}>{getLocaleConfig(review.locale).nativeName}</span>
            </DetailItem>
            <DetailItem label={t("detail.moderated")}>{review.moderatedAt ? dateTime(review.moderatedAt) : t("detail.notModerated")}</DetailItem>
            <DetailItem label={t("columns.helpful")}>{t("detail.helpful", { count: review.helpfulCount })}</DetailItem>
          </dl>

          <DetailSection title={t("detail.text")}>
            {review.text ? (
              <p lang={review.locale} className="text-sm leading-relaxed whitespace-pre-line wrap-break-word">
                {review.text}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground italic">{t("noText")}</p>
            )}
          </DetailSection>

          {photos.length > 0 && (
            <DetailSection title={t("detail.photos")}>
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {photos.map((photo, index) => (
                  <li key={photo}>
                    <a
                      href={photo}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t("detail.openPhoto", { index: index + 1 })}
                      className="block overflow-hidden rounded-sm border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                    >
                      <Image src={photo} alt="" width={120} height={160} unoptimized className="aspect-[3/4] w-full object-cover" />
                    </a>
                  </li>
                ))}
              </ul>
            </DetailSection>
          )}

          <DetailSection title={t("detail.moderation")}>
            <p className="text-sm text-muted-foreground">{canModerate ? (review.state === "hidden" ? t("detail.hideHint") : t("detail.approveHint")) : t("sellerNote")}</p>
          </DetailSection>

          <DetailSection
            title={t("reply.heading")}
            actions={
              !editing && review.storeReply !== null ? (
                <div className="flex flex-wrap gap-1">
                  <Button size="sm" variant="ghost" icon={Pencil} disabled={locked} onClick={() => setEditing(true)}>
                    {t("reply.edit")}
                  </Button>
                  <Button size="sm" variant="dangerGhost" icon={Trash2} loading={busy === "removeReply"} disabled={locked} onClick={() => void removeReply()}>
                    {t("reply.remove")}
                  </Button>
                </div>
              ) : undefined
            }
          >
            {!editing && review.storeReply !== null ? (
              <div className="rounded-sm border-s-4 border-brand-300 bg-surface-muted px-3 py-2">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  <Store aria-hidden="true" className="size-3.5 shrink-0 text-brand-700" />
                  <span className="font-semibold text-foreground">{storeName}</span>
                  {review.storeReplyAt && <span>{t("reply.repliedAt", { date: dateTime(review.storeReplyAt) })}</span>}
                </p>
                <p lang={review.locale} className="mt-1 text-sm leading-relaxed whitespace-pre-line wrap-break-word">
                  {review.storeReply}
                </p>
                {review.state !== "approved" && <p className="mt-2 text-xs text-amber-800">{t("reply.hintNotApproved")}</p>}
              </div>
            ) : (
              <AdminForm form={form} onSubmit={submitReply} aria-label={t("reply.heading")}>
                <TextareaField
                  control={form.control}
                  name="text"
                  label={t("reply.label", { storeName })}
                  description={review.state === "approved" ? t("reply.hint") : t("reply.hintNotApproved")}
                  placeholder={t("reply.placeholder")}
                  rows={4}
                  maxLength={STORE_REPLY_MAX}
                  lang={review.locale}
                  required
                />
                <div className="flex flex-wrap justify-end gap-2">
                  {review.storeReply !== null && (
                    <Button disabled={locked} onClick={() => void cancelEdit()}>
                      {tCommon("cancel")}
                    </Button>
                  )}
                  <Button type="submit" variant="primary" icon={Store} loading={submitting} disabled={busy !== null}>
                    {review.storeReply !== null ? t("reply.update") : t("reply.publish")}
                  </Button>
                </div>
              </AdminForm>
            )}
          </DetailSection>
        </div>
      </Drawer>
      {dialog}
    </>
  );
}
