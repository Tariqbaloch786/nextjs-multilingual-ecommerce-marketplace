"use client";

import { useEffect, useState } from "react";

interface PersistApi {
  hasHydrated: () => boolean;
  onFinishHydration: (listener: () => void) => () => void;
}

/**
 * True once a persisted Zustand store (skipHydration, rehydrated by
 * StoreHydrator) has loaded from localStorage. Starts false on the server and
 * on the first client render so markup matches. On the server zustand omits
 * the persist API entirely because there is no storage, hence the guard.
 */
export function usePersistHydrated(store: { persist?: PersistApi }): boolean {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    const api = store.persist;
    if (!api) return;
    if (api.hasHydrated()) setHydrated(true);
    return api.onFinishHydration(() => setHydrated(true));
  }, [store]);
  return hydrated;
}
