import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export const MAX_RECENT = 12;

/** Recently viewed product ids (newest first), persisted to localStorage. */
interface RecentState {
  ids: number[];
  add: (productId: number) => void;
}

export const useRecentStore = create<RecentState>()(
  persist(
    (set) => ({
      ids: [],
      add: (productId) =>
        set((state) => ({ ids: [productId, ...state.ids.filter((id) => id !== productId)].slice(0, MAX_RECENT) })),
    }),
    {
      name: "recently-viewed",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
    },
  ),
);
