"use client";

import { X } from "lucide-react";
import { useSession } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef } from "react";
import { sessionUserId, syncAccountData } from "@/components/auth/account-sync";
import { trapTabKey } from "@/components/auth/focus-trap";
import { LoginForm } from "@/components/auth/LoginForm";
import { safeNextPath, splitLocalePrefix } from "@/components/auth/safe-next";
import { usePathname, useRouter } from "@/i18n/navigation";
import { useAuthModalStore } from "@/stores/auth-modal";

/**
 * Global login dialog, opened by the header "Log in" button, the tab bar and
 * every login-required action (useRequireAuth). Mounted once in the root
 * layout. After signing in it runs the pending continuation (`onSuccess`),
 * then opens `next` or refreshes the current page.
 */
export function LoginModal() {
  const t = useTranslations("auth");
  const tCommon = useTranslations("common");
  const isOpen = useAuthModalStore((state) => state.isOpen);
  const reason = useAuthModalStore((state) => state.reason);
  const next = useAuthModalStore((state) => state.next);
  const completing = useAuthModalStore((state) => state.completing);
  const close = useAuthModalStore((state) => state.close);
  const setCompleting = useAuthModalStore((state) => state.setCompleting);
  const { status, data } = useSession();
  const userId = status === "authenticated" ? sessionUserId(data?.user?.id) : null;
  const router = useRouter();
  const locale = useLocale();
  const pathname = usePathname();
  const dialogRef = useRef<HTMLDivElement>(null);
  const completingRef = useRef(completing);
  completingRef.current = completing;
  const titleId = useId();
  const descriptionId = useId();

  /** Closes the dialog, runs the pending action and continues to `next` (or refreshes server components). */
  const finish = useCallback(() => {
    const continuation = useAuthModalStore.getState().takeContinuation();
    continuation.onSuccess?.();
    const safe = safeNextPath(continuation.next);
    if (safe) {
      const target = splitLocalePrefix(safe);
      router.push(target.path, { locale: target.locale ?? locale });
    } else {
      router.refresh();
    }
  }, [router, locale]);

  // Signed in without this form (another tab, or the first session check finished after opening): continue.
  useEffect(() => {
    if (!isOpen || completing || userId === null) return;
    setCompleting(true);
    void syncAccountData(userId).then(finish);
  }, [isOpen, completing, userId, setCompleting, finish]);

  // Navigating away (back button, a link elsewhere) closes the dialog. Only a change of path counts:
  // the dialog is loaded on first open (LazyLoginModal), so it mounts while already open.
  const shownPathname = useRef(pathname);
  useEffect(() => {
    if (shownPathname.current === pathname) return;
    shownPathname.current = pathname;
    const state = useAuthModalStore.getState();
    if (state.isOpen && !state.completing) state.close();
  }, [pathname]);

  useEffect(() => {
    if (!isOpen) return;
    const returnTo = useAuthModalStore.getState().returnFocus;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!completingRef.current) close();
        return;
      }
      trapTabKey(event, dialogRef.current);
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (returnTo?.isConnected) returnTo.focus();
    };
  }, [isOpen, close]);

  if (!isOpen) return null;

  const title = reason === "default" ? t("login.title") : t(`required.${reason}`);

  return (
    <div
      className="fixed inset-0 z-[55] flex items-start justify-center overflow-y-auto bg-black/40 px-3 py-4 sm:items-center sm:p-6"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !completingRef.current) close();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="relative w-full max-w-md min-w-0 rounded-lg border border-border bg-surface p-5 shadow-xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg leading-snug font-bold wrap-break-word sm:text-xl">
              {title}
            </h2>
            <p id={descriptionId} className="mt-1 text-sm text-muted-foreground">
              {t("login.subtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={close}
            disabled={completing}
            aria-label={tCommon("close")}
            className="-me-2 -mt-2 flex size-10 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700 disabled:opacity-50"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
        <div className="mt-4">
          <LoginForm next={next} autoFocus onSignedIn={finish} onBusyChange={setCompleting} />
        </div>
      </div>
    </div>
  );
}
