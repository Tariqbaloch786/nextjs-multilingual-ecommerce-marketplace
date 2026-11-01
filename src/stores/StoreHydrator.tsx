"use client";

import { useEffect } from "react";
import { useCityStore } from "@/stores/city";
import { useRecentStore } from "@/stores/recent";

/**
 * Rehydrates the session-independent persisted stores once on the client
 * (recently viewed, delivery city). Mounted in the root layout so they appear
 * right after hydration without a server/client mismatch (the first render
 * always shows the empty/default state).
 *
 * The cart and favorites are NOT hydrated here: which source they load from
 * (guest localStorage or the account in the database) depends on the session,
 * so <AuthSync /> (src/components/auth/account-sync.ts) hydrates them once the
 * session is known.
 */
export function StoreHydrator() {
  useEffect(() => {
    void useRecentStore.persist.rehydrate();
    useCityStore.getState().hydrate();
  }, []);
  return null;
}
