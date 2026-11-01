"use client";

import { RotateCcw, Save } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, type ReactNode } from "react";
import { useFormState, type Control, type FieldValues } from "react-hook-form";
import { useUnsavedChangesGuard } from "@/components/admin/form/FormActions";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { Spinner } from "@/components/admin/ui/Spinner";

export type EditorLoad<D> = { status: "loading" } | { status: "ready"; data: D } | { status: "error"; notFound: boolean };

/** Loading / failed / not-found body of an editor drawer. */
export function EditorLoadState({
  load,
  loadingText,
  failedText,
  notFoundText,
  onRetry,
}: {
  load: EditorLoad<unknown>;
  loadingText: string;
  failedText: string;
  notFoundText: string;
  onRetry: () => void;
}) {
  const tCommon = useTranslations("admin.common");
  if (load.status === "loading") {
    return (
      <p role="status" className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Spinner /> {loadingText}
      </p>
    );
  }
  if (load.status === "error") {
    return (
      <div role="alert">
        <EmptyState
          compact
          title={load.notFound ? notFoundText : failedText}
          action={
            load.notFound ? undefined : (
              <Button icon={RotateCcw} onClick={onRetry}>
                {tCommon("retry")}
              </Button>
            )
          }
        />
      </div>
    );
  }
  return null;
}

/**
 * Close guard of an editor drawer: `requestClose()` asks before discarding unsaved
 * changes; link clicks and reloads are guarded while the form is dirty.
 */
export function useEditorCloseGuard<TValues extends FieldValues>(control: Control<TValues>, onClose: () => void): { requestClose: () => Promise<void>; dialog: ReactNode; isDirty: boolean; isSubmitting: boolean } {
  const t = useTranslations("admin.categories.shared");
  const { isDirty, isSubmitting } = useFormState({ control });
  const { confirm, dialog } = useConfirm();
  const ask = useCallback(
    () => confirm({ title: t("discardTitle"), description: t("discardText"), confirmLabel: t("discard"), cancelLabel: t("keepEditing"), destructive: true }),
    [confirm, t],
  );
  useUnsavedChangesGuard(isDirty && !isSubmitting, ask);
  const requestClose = useCallback(async () => {
    if (isSubmitting) return;
    if (isDirty && !(await ask())) return;
    onClose();
  }, [ask, isDirty, isSubmitting, onClose]);
  return { requestClose, dialog, isDirty, isSubmitting };
}

/** Footer of an editor drawer: extra actions (delete) on the start, unsaved hint, Cancel, Save (submits `formId`). */
export function EditorFooter({ formId, isDirty, isSubmitting, onCancel, extra, saveLabel }: { formId: string; isDirty: boolean; isSubmitting: boolean; onCancel: () => void; extra?: ReactNode; saveLabel?: string }) {
  const tCommon = useTranslations("admin.common");
  const tForm = useTranslations("admin.form");
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      {extra}
      <p className="me-auto min-w-0 text-xs text-muted-foreground" aria-live="polite">
        {isDirty ? tForm("unsaved") : ""}
      </p>
      <Button onClick={onCancel} disabled={isSubmitting}>
        {tCommon("cancel")}
      </Button>
      <Button type="submit" form={formId} variant="primary" icon={Save} loading={isSubmitting}>
        {saveLabel ?? tCommon("save")}
      </Button>
    </div>
  );
}

/** Titled block inside an editor drawer. */
export function EditorSection({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-md border border-border bg-surface p-4">
      <div>
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {description && <div className="mt-0.5 text-xs text-muted-foreground">{description}</div>}
      </div>
      {children}
    </section>
  );
}
