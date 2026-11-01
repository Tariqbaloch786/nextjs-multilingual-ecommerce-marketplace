"use client";

import { useEffect, useRef, type RefObject } from "react";
import { focusedElement, tabbableElements, trapTabKey } from "@/components/auth/focus-trap";

/**
 * Shared behaviour of every admin overlay (Modal, Drawer, ConfirmDialog):
 * a stack so only the top-most layer reacts to Escape / Tab, body scroll
 * lock (reference counted), initial focus and focus return.
 */

const stack: symbol[] = [];
let scrollLocks = 0;
let previousOverflow = "";

function lockScroll() {
  if (scrollLocks === 0) {
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  scrollLocks += 1;
}

function unlockScroll() {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) document.body.style.overflow = previousOverflow;
}

export interface DialogLayerOptions {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  /** Called on Escape when `dismissible`. */
  onDismiss: () => void;
  dismissible: boolean;
  /** Element to focus on open; default: the first tabbable element after the header, else the container. */
  initialFocusRef?: RefObject<HTMLElement | null>;
}

/** Wires the stack, Escape, focus trap, scroll lock and focus restore while `open`. */
export function useDialogLayer({ open, containerRef, onDismiss, dismissible, initialFocusRef }: DialogLayerOptions): void {
  const dismissRef = useRef(onDismiss);
  const dismissibleRef = useRef(dismissible);
  useEffect(() => {
    dismissRef.current = onDismiss;
    dismissibleRef.current = dismissible;
  });

  useEffect(() => {
    if (!open) return;
    const id = Symbol("dialog");
    const returnTo = focusedElement();
    stack.push(id);
    lockScroll();

    const frame = requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      const preferred = initialFocusRef?.current;
      if (preferred) {
        preferred.focus();
        return;
      }
      const candidates = tabbableElements(container).filter((element) => !element.hasAttribute("data-dialog-close"));
      (candidates[0] ?? container).focus();
    });

    function handleKeyDown(event: KeyboardEvent) {
      if (stack[stack.length - 1] !== id) return;
      if (event.key === "Escape") {
        if (event.defaultPrevented) return;
        event.preventDefault();
        if (dismissibleRef.current) dismissRef.current();
        return;
      }
      trapTabKey(event, containerRef.current);
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleKeyDown);
      const index = stack.indexOf(id);
      if (index >= 0) stack.splice(index, 1);
      unlockScroll();
      if (returnTo?.isConnected) returnTo.focus();
    };
  }, [open, containerRef, initialFocusRef]);
}
