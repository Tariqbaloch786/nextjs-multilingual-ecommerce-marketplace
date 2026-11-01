"use client";

import { useCallback, useEffect, useId, useRef, useState, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";

/**
 * Disclosure popover state (filter menus, row action menus, the tree picker):
 * outside pointer-down closes, Escape closes and returns focus to the
 * trigger (and is marked handled so an enclosing Modal stays open).
 * Render the panel inside a `relative` wrapper next to the trigger.
 */
export function usePopover<TTrigger extends HTMLElement = HTMLButtonElement>() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<TTrigger>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const close = useCallback((returnFocus = true) => {
    setOpen(false);
    if (returnFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  /** Put on the panel (or wrapper) to close on Escape and when focus leaves both panel and trigger. */
  const panelKeyDown = useCallback(
    (event: ReactKeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    },
    [close],
  );

  const onBlurCapture = useCallback((event: ReactFocusEvent) => {
    const next = event.relatedTarget as Node | null;
    if (!next) return;
    if (panelRef.current?.contains(next) || triggerRef.current?.contains(next)) return;
    setOpen(false);
  }, []);

  return {
    open,
    setOpen,
    close,
    toggle: () => setOpen((value) => !value),
    triggerRef,
    panelRef,
    panelId,
    panelKeyDown,
    onBlurCapture,
  };
}
