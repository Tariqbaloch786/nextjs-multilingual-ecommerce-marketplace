"use client";

import { Save } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, type ReactNode } from "react";
import { useFormState } from "react-hook-form";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { splitLocalePrefix } from "@/components/auth/safe-next";
import { useRouter } from "@/i18n/navigation";

/**
 * Save / Cancel bar for an <AdminForm> (reads the form state from context).
 * - Save is a submit button with a spinner while submitting; "Unsaved
 *   changes" is shown while the form is dirty.
 * - Cancel goes to `cancelHref` (or calls `onCancel`), asking first when dirty.
 * - With `guardDirty` (default true) leaving the page while dirty asks for
 *   confirmation: in-app link clicks get the admin dialog, reloads / tab
 *   closes get the browser's own prompt. (The browser back button is not
 *   intercepted.)
 * - `sticky` (default true) keeps the bar at the bottom of the viewport.
 */
export interface FormActionsProps {
  saveLabel?: string;
  cancelLabel?: string;
  cancelHref?: string;
  onCancel?: () => void;
  guardDirty?: boolean;
  sticky?: boolean;
  /** Disable Save until something changed (default false). */
  requireDirty?: boolean;
  /** Extra actions on the inline start (e.g. a Delete button). */
  extra?: ReactNode;
  className?: string;
}

/**
 * Warns before leaving while `active`: beforeunload + interception of
 * same-origin link clicks (capture phase, before Next's Link handles them).
 * `ask()` is awaited; the navigation continues only when it resolves true.
 */
export function useUnsavedChangesGuard(active: boolean, ask: () => Promise<boolean>): void {
  const router = useRouter();
  const locale = useLocale();
  const askRef = useRef(ask);
  useEffect(() => {
    askRef.current = ask;
  });

  useEffect(() => {
    if (!active) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return; // same page (hash links)
      event.preventDefault();
      event.stopPropagation();
      void askRef.current().then((leave) => {
        if (!leave) return;
        const target = splitLocalePrefix(`${url.pathname}${url.search}${url.hash}`);
        router.push(target.path, { locale: target.locale ?? locale });
      });
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [active, router, locale]);
}

export function FormActions({ saveLabel, cancelLabel, cancelHref, onCancel, guardDirty = true, sticky = true, requireDirty = false, extra, className }: FormActionsProps) {
  const t = useTranslations("admin.form");
  const tCommon = useTranslations("admin.common");
  const { isDirty, isSubmitting } = useFormState();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();

  const askDiscard = () =>
    confirm({ title: t("discardTitle"), description: t("discardText"), confirmLabel: t("discard"), cancelLabel: t("keepEditing"), destructive: true });

  useUnsavedChangesGuard(guardDirty && isDirty && !isSubmitting, askDiscard);

  async function cancel() {
    if (isDirty && !(await askDiscard())) return;
    if (onCancel) onCancel();
    else if (cancelHref) router.push(cancelHref);
  }

  return (
    <div
      className={`${sticky ? "sticky bottom-0 z-20 rounded-md border border-border bg-surface/95 px-4 py-3 shadow-sm backdrop-blur" : "pt-2"} mt-6 flex flex-wrap items-center gap-2 ${className ?? ""}`}
    >
      {extra && <div className="flex flex-wrap items-center gap-2">{extra}</div>}
      <p className="me-auto text-xs text-muted-foreground" aria-live="polite">
        {isDirty ? t("unsaved") : ""}
      </p>
      {(cancelHref || onCancel) && (
        <Button onClick={() => void cancel()} disabled={isSubmitting}>
          {cancelLabel ?? tCommon("cancel")}
        </Button>
      )}
      <Button type="submit" variant="primary" icon={Save} loading={isSubmitting} disabled={requireDirty && !isDirty}>
        {saveLabel ?? tCommon("save")}
      </Button>
      {dialog}
    </div>
  );
}
