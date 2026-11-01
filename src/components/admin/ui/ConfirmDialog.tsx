"use client";

import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/admin/ui/Button";
import { Modal } from "@/components/admin/ui/Modal";

/**
 * Confirmation dialog (role="alertdialog"). For destructive actions the
 * Cancel button gets the initial focus, so Enter never deletes by accident.
 *
 * `onConfirm` may be async: the confirm button shows a spinner and the dialog
 * cannot be dismissed until it settles; then the dialog closes itself (calls
 * `onClose`) unless the promise resolves to `false` (keep it open, e.g. after
 * an error the caller showed).
 *
 * ```tsx
 * <ConfirmDialog open={open} onClose={() => setOpen(false)} destructive
 *   title={t("brands.deleteTitle")} description={t("brands.deleteText", { name })}
 *   confirmLabel={t("admin.common.delete")} onConfirm={async () => { await deleteBrand(id); }} />
 * ```
 * For imperative use see `useConfirm()` below.
 */
export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | boolean | Promise<void | boolean>;
  title: ReactNode;
  description?: ReactNode;
  /** Default: admin.common.confirm (or admin.common.delete when destructive). */
  confirmLabel?: string;
  /** Default: admin.common.cancel. */
  cancelLabel?: string;
  destructive?: boolean;
  /** External pending flag (in addition to the internal one for async onConfirm). */
  pending?: boolean;
  /** Extra content between the description and the buttons (e.g. a "also delete images" checkbox). */
  children?: ReactNode;
}

export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel, cancelLabel, destructive = false, pending = false, children }: ConfirmDialogProps) {
  const t = useTranslations("admin.common");
  const [running, setRunning] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const busy = running || pending;

  async function confirm() {
    if (busy) return;
    setRunning(true);
    try {
      const result = await onConfirm();
      if (result !== false) onClose();
    } finally {
      setRunning(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      role="alertdialog"
      size="sm"
      title={
        <span className="flex items-start gap-2">
          {destructive && <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-danger" />}
          <span>{title}</span>
        </span>
      }
      description={description}
      dismissible={!busy}
      hideCloseButton
      initialFocusRef={destructive ? cancelRef : confirmRef}
      footer={
        <>
          <Button ref={cancelRef} onClick={onClose} disabled={busy}>
            {cancelLabel ?? t("cancel")}
          </Button>
          <Button ref={confirmRef} variant={destructive ? "danger" : "primary"} loading={busy} onClick={() => void confirm()}>
            {confirmLabel ?? (destructive ? t("delete") : t("confirm"))}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}

export interface ConfirmOptions {
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

/**
 * Imperative confirmation: `const { confirm, dialog } = useConfirm();`, render
 * `{dialog}` once, then `if (await confirm({ title, destructive: true })) …`.
 * Resolves true on confirm, false on cancel / Escape.
 */
export function useConfirm(): { confirm: (options: ConfirmOptions) => Promise<boolean>; dialog: ReactNode } {
  const [request, setRequest] = useState<(ConfirmOptions & { resolve: (value: boolean) => void }) | null>(null);
  const confirmedRef = useRef(false);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        confirmedRef.current = false;
        setRequest({ ...options, resolve });
      }),
    [],
  );

  const dialog = (
    <ConfirmDialog
      open={request !== null}
      title={request?.title ?? ""}
      description={request?.description}
      confirmLabel={request?.confirmLabel}
      cancelLabel={request?.cancelLabel}
      destructive={request?.destructive}
      onConfirm={() => {
        confirmedRef.current = true;
      }}
      onClose={() => {
        request?.resolve(confirmedRef.current);
        setRequest(null);
      }}
    />
  );

  return { confirm, dialog };
}
