import { create } from "zustand";

/** Why the login dialog was opened; picks its heading (`auth.required.*`). */
export type AuthReason = "default" | "review" | "question" | "vote" | "checkout" | "account";

export interface OpenLoginOptions {
  /**
   * In-app path to open after signing in, e.g. "/checkout" or "/de/checkout".
   * Validated again with safeNextPath() before use. Without it the user stays
   * on the current page (which is refreshed).
   */
  next?: string;
  reason?: AuthReason;
  /** Runs after a successful sign-in, once the account's cart and favorites are loaded. */
  onSuccess?: () => void;
  /**
   * Where focus returns when the dialog closes. Defaults to the element that
   * has focus now; pass it when that element is about to disappear (e.g. a
   * button inside a drawer that closes as the dialog opens).
   */
  returnFocus?: HTMLElement | null;
}

interface AuthModalState {
  isOpen: boolean;
  next: string | null;
  reason: AuthReason;
  onSuccess: (() => void) | null;
  /** Element that had focus before the dialog opened; focus returns there on close. */
  returnFocus: HTMLElement | null;
  /** True while a sign-in started in the dialog is being finished (cart merge, navigation). */
  completing: boolean;
  open: (options?: OpenLoginOptions) => void;
  close: () => void;
  setCompleting: (completing: boolean) => void;
  /** Closes the dialog and hands back the pending continuation (used once, after sign-in). */
  takeContinuation: () => { next: string | null; onSuccess: (() => void) | null };
}

/** Global login dialog (rendered once by <LoginModal /> in the root layout). */
export const useAuthModalStore = create<AuthModalState>()((set, get) => ({
  isOpen: false,
  next: null,
  reason: "default",
  onSuccess: null,
  returnFocus: null,
  completing: false,
  open: (options = {}) =>
    set((state) => ({
      isOpen: true,
      next: options.next ?? null,
      reason: options.reason ?? "default",
      onSuccess: options.onSuccess ?? null,
      // Re-opening while open (e.g. a second login-required click) keeps the original trigger.
      returnFocus: state.isOpen
        ? state.returnFocus
        : (options.returnFocus ??
          (typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null)),
    })),
  close: () => set({ isOpen: false, next: null, reason: "default", onSuccess: null, completing: false }),
  setCompleting: (completing) => set({ completing }),
  takeContinuation: () => {
    const { next, onSuccess } = get();
    set({ isOpen: false, next: null, reason: "default", onSuccess: null, completing: false, returnFocus: null });
    return { next, onSuccess };
  },
}));
