"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { saveOrderNoteAction } from "@/actions/admin/orders";
import { AdminForm, useAdminForm, type AdminSubmitResult } from "@/components/admin/form/AdminForm";
import { TextareaField } from "@/components/admin/form/fields";
import { FormActions } from "@/components/admin/form/FormActions";
import { INTERNAL_NOTE_MAX, orderNoteFormSchema } from "@/components/admin/orders/order-rules";

/**
 * ADMIN editor of the order's staff-only note. Saving sends the note the form
 * was loaded with, so a note another admin changed meanwhile is not
 * overwritten (conflict → message, nothing saved).
 */
export function OrderNoteForm({ number, note }: { number: string; note: string | null }) {
  const t = useTranslations("admin.orders.note");
  const [saved, setSaved] = useState<string | null>(note);
  const form = useAdminForm(orderNoteFormSchema, { defaultValues: { note: note ?? "" } });

  async function submit(values: { note: string }): Promise<AdminSubmitResult> {
    const result = await saveOrderNoteAction({ number, note: values.note, previous: saved });
    if (result.ok) {
      setSaved(result.note);
      return { ok: true };
    }
    if (result.error === "conflict") return { ok: false, error: "conflict", message: "admin.orders.note.conflict" };
    return { ok: false, error: result.error, fieldErrors: "fieldErrors" in result ? result.fieldErrors : undefined };
  }

  return (
    <AdminForm form={form} onSubmit={submit} successMessage={t("saved")} aria-label={t("title")}>
      <TextareaField
        control={form.control}
        name="note"
        label={t("label")}
        hideLabel
        description={t("hint")}
        placeholder={t("placeholder")}
        rows={4}
        maxLength={INTERNAL_NOTE_MAX}
      />
      <FormActions sticky={false} saveLabel={t("save")} className="mt-0" />
    </AdminForm>
  );
}
