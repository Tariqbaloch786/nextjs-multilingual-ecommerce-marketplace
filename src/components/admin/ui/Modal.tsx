"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useDialogLayer } from "@/components/admin/ui/dialog-layer";

/**
 * Accessible overlays for the admin: `Modal` (centered dialog) and `Drawer`
 * (side panel from the inline end, full width on phones). Both:
 * - render into document.body (portal) only while `open`;
 * - set role="dialog" (or "alertdialog") + aria-modal, labelled by the title
 *   and described by `description`;
 * - trap Tab, close on Escape and on a backdrop click (unless `dismissible`
 *   is false, e.g. while saving), lock page scroll, focus `initialFocusRef`
 *   or the first control, and return focus to the opener on close;
 * - stack: nested overlays (a ConfirmDialog over a Drawer) only let the
 *   top-most react to Escape.
 *
 * ```tsx
 * <Modal open={open} onClose={() => setOpen(false)} title={t("brands.edit")}
 *   footer={<><Button onClick={close}>{t("admin.common.cancel")}</Button><Button variant="primary" type="submit" form="brand-form">…</Button></>}>
 *   <form id="brand-form">…</form>
 * </Modal>
 * ```
 */
export interface OverlayProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Sticky footer (actions). */
  footer?: ReactNode;
  /** Escape / backdrop / close button allowed (default true). */
  dismissible?: boolean;
  /** Element to focus first (e.g. a name input, or the safe button of a confirmation). */
  initialFocusRef?: RefObject<HTMLElement | null>;
  role?: "dialog" | "alertdialog";
  /** Hide the × button (the footer must offer a way out). */
  hideCloseButton?: boolean;
  className?: string;
}

export interface ModalProps extends OverlayProps {
  size?: "sm" | "md" | "lg" | "xl";
}

export interface DrawerProps extends OverlayProps {
  /** Edge it slides from (logical): "end" (default) or "start". */
  side?: "start" | "end";
  size?: "md" | "lg" | "xl";
}

const MODAL_WIDTH: Record<NonNullable<ModalProps["size"]>, string> = {
  sm: "max-w-sm",
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
};

const DRAWER_WIDTH: Record<NonNullable<DrawerProps["size"]>, string> = {
  md: "sm:max-w-md",
  lg: "sm:max-w-xl",
  xl: "sm:max-w-3xl",
};

const subscribeNoop = () => () => {};
/** False during SSR and hydration, true afterwards (portals need document.body). */
function useIsClient(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
}

function OverlayHeader({ titleId, descriptionId, title, description, onClose, dismissible, hideCloseButton }: {
  titleId: string;
  descriptionId: string;
  title: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  dismissible: boolean;
  hideCloseButton: boolean;
}) {
  const t = useTranslations("admin.common");
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
      <div className="min-w-0">
        <h2 id={titleId} className="text-base leading-snug font-semibold wrap-break-word sm:text-lg">
          {title}
        </h2>
        {description && (
          <div id={descriptionId} className="mt-0.5 text-sm text-muted-foreground">
            {description}
          </div>
        )}
      </div>
      {!hideCloseButton && (
        <button
          type="button"
          data-dialog-close=""
          onClick={onClose}
          disabled={!dismissible}
          aria-label={t("close")}
          className="-me-2 flex size-9 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700 disabled:opacity-40"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      )}
    </div>
  );
}

function Overlay({
  variant,
  open,
  onClose,
  title,
  description,
  children,
  footer,
  dismissible = true,
  initialFocusRef,
  role = "dialog",
  hideCloseButton = false,
  className,
  panelClassName,
}: OverlayProps & { variant: "modal" | "drawer"; panelClassName: string }) {
  const isClient = useIsClient();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useDialogLayer({ open, containerRef: panelRef, onDismiss: onClose, dismissible, initialFocusRef });

  if (!open || !isClient) return null;

  return createPortal(
    <div
      className={
        variant === "modal"
          ? "fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/40 px-3 py-4 sm:items-center sm:p-6"
          : "fixed inset-0 z-[70] flex bg-black/40"
      }
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && dismissible) onClose();
      }}
    >
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`${panelClassName} ${className ?? ""} focus:outline-none`}
      >
        <OverlayHeader
          titleId={titleId}
          descriptionId={descriptionId}
          title={title}
          description={description}
          onClose={onClose}
          dismissible={dismissible}
          hideCloseButton={hideCloseButton}
        />
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
          {children}
        </div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3 sm:px-5">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Modal({ size = "md", ...props }: ModalProps) {
  return (
    <Overlay
      {...props}
      variant="modal"
      panelClassName={`relative flex max-h-[calc(100dvh-2rem)] w-full min-w-0 flex-col rounded-lg border border-border bg-surface shadow-xl sm:max-h-[calc(100dvh-3rem)] ${MODAL_WIDTH[size]}`}
    />
  );
}

export function Drawer({ side = "end", size = "lg", ...props }: DrawerProps) {
  return (
    <Overlay
      {...props}
      variant="drawer"
      panelClassName={`relative flex h-full w-full min-w-0 flex-col bg-surface shadow-xl ${DRAWER_WIDTH[size]} ${side === "end" ? "ms-auto border-s border-border" : "me-auto border-e border-border"}`}
    />
  );
}
