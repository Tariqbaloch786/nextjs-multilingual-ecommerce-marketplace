"use client";

import { getSession, useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { enterGuestMode, sessionUserId, syncAccountData } from "@/components/auth/account-sync";
import { setCartSyncIssueHandler, type CartSyncIssue } from "@/stores/cart";
import { setFavoritesSyncIssueHandler, type FavoritesSyncIssue } from "@/stores/favorites";
import { useToastStore } from "@/stores/toast";

/** The same notice is not repeated within this window (several failing clicks in a row). */
const TOAST_THROTTLE_MS = 4000;

/**
 * Keeps the cart / favorites stores in step with the session (mounted once in
 * the root layout, inside <AuthProvider>):
 * - signed in → merge the guest data once and load the account's cart and favorites (user mode);
 * - signed out → guest mode (localStorage), emptied when this tab was signed in.
 * Also turns store sync problems into toasts and re-checks the session when
 * the server reports that it has expired.
 */
export function AuthSync() {
  const t = useTranslations("auth.sync");
  const showToast = useToastStore((state) => state.show);
  const { status, data } = useSession();
  const userId = status === "authenticated" ? sessionUserId(data?.user?.id) : null;
  const lastToast = useRef<{ message: string; at: number } | null>(null);
  const sessionCheck = useRef<Promise<unknown> | null>(null);

  useEffect(() => {
    function notify(message: string) {
      const now = Date.now();
      if (lastToast.current && lastToast.current.message === message && now - lastToast.current.at < TOAST_THROTTLE_MS) return;
      lastToast.current = { message, at: now };
      showToast(message);
    }
    function recheckSession() {
      // getSession() also tells the SessionProvider to refetch, which flips the status if the session is gone.
      sessionCheck.current ??= getSession()
        .catch(() => null)
        .finally(() => {
          sessionCheck.current = null;
        });
    }
    const handle = (issue: CartSyncIssue | FavoritesSyncIssue) => {
      if (issue === "auth_required") {
        notify(t("sessionExpired"));
        recheckSession();
      } else {
        notify(issue === "unavailable" ? t("itemUnavailable") : t("saveFailed"));
      }
    };
    setCartSyncIssueHandler(handle);
    setFavoritesSyncIssueHandler(handle);
    return () => {
      setCartSyncIssueHandler(null);
      setFavoritesSyncIssueHandler(null);
    };
  }, [showToast, t]);

  useEffect(() => {
    if (status === "loading") return;
    if (userId === null) {
      enterGuestMode();
      return;
    }
    let active = true;
    void syncAccountData(userId).then((result) => {
      // StrictMode re-runs this effect; the second run shares the promise and reports instead.
      if (!active) return;
      if (result === "failed") showToast(t("mergeFailed"));
      else if (result === "unconfirmed") showToast(t("mergeUnconfirmed"));
      else if (result === "auth_required") void getSession().catch(() => null);
    });
    return () => {
      active = false;
    };
  }, [status, userId, showToast, t]);

  return null;
}
