import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { favoriteAdd, favoriteRemoveMany, getMyFavorites } from "@/actions/user-favorites";
import type { StoreMode } from "@/stores/cart";

/**
 * Favorite product ids.
 *
 * - **Guest mode**: persisted to localStorage ("favorites").
 * - **User mode**: the database is the source of truth. Changes apply locally
 *   first, then go to src/actions/user-favorites.ts as explicit add / remove
 *   calls (idempotent, unlike a server-side toggle); the full id list each
 *   call returns replaces the local copy (newest request wins). On failure the
 *   list is re-fetched. localStorage is never written in this mode.
 *
 * Mode switches and hydration are driven by src/components/auth/account-sync.ts.
 */
export type FavoritesSyncIssue = "failed" | "auth_required";

interface FavoritesState {
  mode: StoreMode;
  ids: number[];
  toggle: (productId: number) => void;
  /** Idempotent add (cart "move to favorites" must never un-favorite). */
  add: (productId: number) => void;
  /** Drops ids the server no longer returns (deleted or deactivated products). */
  removeMany: (productIds: number[]) => void;
  has: (productId: number) => boolean;
  clear: () => void;
  /** Re-reads the signed-in user's favorites from the database. No-op for guests. */
  refreshFromServer: () => Promise<void>;
}

type FavoritesActionResult = Awaited<ReturnType<typeof favoriteAdd>>;

const STORAGE_KEY = "favorites";
/** Same caps as mergeGuestData / favoriteRemoveMany on the server. */
const MAX_IDS = 500;

/** No localStorage writes in user mode, nor before the session is known (see stores/cart.ts). */
let persistBlocked = true;
let epoch = 0;
let lastRequest = 0;
let issueHandler: ((issue: FavoritesSyncIssue) => void) | null = null;

const report = (issue: FavoritesSyncIssue) => issueHandler?.(issue);

/** AuthSync registers the toast handler here (null to unregister). */
export function setFavoritesSyncIssueHandler(handler: ((issue: FavoritesSyncIssue) => void) | null): void {
  issueHandler = handler;
}

const isPositiveInt = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value > 0;

function sanitizeIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isPositiveInt))].slice(0, MAX_IDS);
}

/** localStorage for the persist middleware; writes are skipped in user mode. Throws on the server (no persistence there). */
function guestStorage(): StateStorage {
  if (typeof window === "undefined") throw new Error("No storage on the server");
  let storage: Storage | null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  return {
    getItem: (name) => {
      try {
        return storage?.getItem(name) ?? null;
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      if (persistBlocked) return;
      try {
        storage?.setItem(name, value);
      } catch {
        // Storage full or blocked: favorites stay in memory.
      }
    },
    removeItem: (name) => {
      try {
        storage?.removeItem(name);
      } catch {
        // ignore
      }
    },
  };
}

export const useFavoritesStore = create<FavoritesState>()(
  persist(
    (set, get) => {
      const applyIfCurrent = (requestEpoch: number, requestId: number, ids: number[]) => {
        if (requestEpoch === epoch && requestId === lastRequest) set({ ids });
      };

      async function reload(requestEpoch: number): Promise<void> {
        const requestId = ++lastRequest;
        try {
          const result = await getMyFavorites();
          if (requestEpoch !== epoch) return;
          if (result.ok) applyIfCurrent(requestEpoch, requestId, result.ids);
          else report("auth_required");
        } catch {
          if (requestEpoch === epoch) report("failed");
        }
      }

      function commit(request: () => Promise<FavoritesActionResult>): void {
        if (get().mode !== "user") return;
        const requestEpoch = epoch;
        const requestId = ++lastRequest;
        request().then(
          (result) => {
            if (requestEpoch !== epoch) return;
            if (result.ok) {
              applyIfCurrent(requestEpoch, requestId, result.ids);
              return;
            }
            report(result.error === "auth_required" ? "auth_required" : "failed");
            if (result.error !== "auth_required" && requestId === lastRequest) void reload(requestEpoch);
          },
          () => {
            if (requestEpoch !== epoch) return;
            report("failed");
            if (requestId === lastRequest) void reload(requestEpoch);
          },
        );
      }

      const addId = (productId: number) => {
        if (!isPositiveInt(productId)) return;
        set((state) => (state.ids.includes(productId) ? state : { ids: [...state.ids, productId] }));
        commit(() => favoriteAdd({ productId }));
      };

      const removeIds = (productIds: number[]) => {
        const drop = sanitizeIds(productIds);
        if (drop.length === 0) return;
        const dropSet = new Set(drop);
        set((state) => {
          const ids = state.ids.filter((id) => !dropSet.has(id));
          return ids.length === state.ids.length ? state : { ids };
        });
        commit(() => favoriteRemoveMany({ productIds: drop }));
      };

      return {
        mode: "guest",
        ids: [],
        toggle: (productId) => (get().ids.includes(productId) ? removeIds([productId]) : addId(productId)),
        add: addId,
        removeMany: removeIds,
        has: (productId) => get().ids.includes(productId),
        clear: () => removeIds(get().ids),
        refreshFromServer: () => (get().mode === "user" ? reload(epoch) : Promise.resolve()),
      };
    },
    {
      name: STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(guestStorage),
      partialize: (state) => ({ ids: state.ids }),
      merge: (persisted, current) => {
        if (current.mode === "user") return current;
        const stored = persisted && typeof persisted === "object" ? (persisted as { ids?: unknown }).ids : undefined;
        // Ids added before loading (first moments of the page) are kept.
        return stored === undefined ? current : { ...current, ids: sanitizeIds([...sanitizeIds(stored), ...current.ids]) };
      },
      skipHydration: true,
    },
  ),
);

// --- session wiring (used only by src/components/auth/account-sync.ts) ---

export interface FavoritesRequestTicket {
  readonly epoch: number;
  readonly id: number;
}

/** Returns the guest favorites to merge and removes them from localStorage in the same step (memory fallback when storage is unavailable). */
export function takeGuestFavorites(): number[] {
  persistBlocked = true;
  const state = useFavoritesStore.getState();
  const memory = state.mode === "guest" ? state.ids : [];
  // Before the stored list was loaded, memory holds only ids added since the page opened.
  const unsaved = useFavoritesStore.persist.hasHydrated() ? [] : memory;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    return [...memory];
  }
  let stored: number[] = [];
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    const persisted = parsed && typeof parsed === "object" ? (parsed as { state?: { ids?: unknown } }).state : undefined;
    stored = sanitizeIds(persisted?.ids);
  } catch {
    stored = [];
  }
  return sanitizeIds([...stored, ...unsaved]);
}

/** Signed-out page load: load the guest favorites from localStorage (once) and start saving changes. */
export function startGuestFavorites(): void {
  if (useFavoritesStore.getState().mode !== "guest") return;
  persistBlocked = false;
  if (useFavoritesStore.persist.hasHydrated()) return;
  void Promise.resolve(useFavoritesStore.persist.rehydrate()).then(() => {
    if (!persistBlocked && useFavoritesStore.getState().mode === "guest") useFavoritesStore.setState((current) => ({ ids: current.ids }));
  });
}

export function beginUserFavorites(): FavoritesRequestTicket {
  epoch += 1;
  persistBlocked = true;
  useFavoritesStore.setState({ mode: "user" });
  lastRequest += 1;
  return { epoch, id: lastRequest };
}

export function applyUserFavorites(ticket: FavoritesRequestTicket, ids: number[]): void {
  if (ticket.epoch === epoch && ticket.id === lastRequest) useFavoritesStore.setState({ ids: sanitizeIds(ids) });
}

export function resetFavoritesToGuest(ids: readonly number[] = []): void {
  epoch += 1;
  persistBlocked = false;
  useFavoritesStore.setState({ mode: "guest", ids: sanitizeIds([...ids]) });
}

export const selectFavoritesCount = (state: FavoritesState): number => state.ids.length;
export const selectIsFavorite = (productId: number) => (state: FavoritesState): boolean =>
  state.ids.includes(productId);
