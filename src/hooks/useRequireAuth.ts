"use client";

import { useSession } from "next-auth/react";
import { useCallback, useEffect, useRef } from "react";
import { useAuthModalStore, type OpenLoginOptions } from "@/stores/auth-modal";

/**
 * Gate for login-required actions (write a review, ask a question, helpful
 * votes, proceed to checkout):
 *
 *   const requireAuth = useRequireAuth();
 *   if (!requireAuth({ reason: "review", onSuccess: () => setWriteOpen(true) })) return;
 *
 * Returns true when the user is signed in. Otherwise it opens the login dialog
 * and returns false; after signing in the dialog runs `onSuccess` and/or opens
 * `next`. Continuations should call the underlying action directly rather
 * than going through the gate again. While a known session is being
 * refreshed (`update()`), the user still counts as signed in.
 */
export function useRequireAuth(): (options?: OpenLoginOptions) => boolean {
  const { data } = useSession();
  const signedIn = Boolean(data?.user?.id);
  const signedInRef = useRef(signedIn);
  const openLogin = useAuthModalStore((state) => state.open);

  useEffect(() => {
    signedInRef.current = signedIn;
  }, [signedIn]);

  // Stable identity; reads the latest session state even from a callback created before sign-in.
  return useCallback(
    (options?: OpenLoginOptions) => {
      if (signedInRef.current) return true;
      openLogin(options);
      return false;
    },
    [openLogin],
  );
}
