import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { cartAdd, cartRemove, cartSetPriceSeen, cartSetQuantity, cartSetSelected, getMyCart } from "@/actions/user-cart";
import type { DbCartItem } from "@/lib/cart-db";

/**
 * Shopping cart.
 *
 * - **Guest mode** (signed out): persisted to localStorage ("cart"). Only
 *   identifiers, quantities, the checkbox and a "price seen" snapshot are
 *   stored — totals are always computed from prices re-read from the DB.
 * - **User mode** (signed in): the database is the source of truth. Every
 *   change is applied locally first (optimistic), then sent to the matching
 *   server action in src/actions/user-cart.ts; the full cart it returns
 *   replaces the local copy (only the newest request's answer is applied).
 *   On failure the cart is re-fetched. localStorage is never written.
 *
 * Mode switches, the one-time guest merge on sign-in and hydration are driven
 * by src/components/auth/account-sync.ts (mounted through <AuthSync />).
 */
export interface CartItem {
  productId: number;
  variantId: number | null;
  quantity: number;
  /** Included in totals / checkout. */
  selected: boolean;
  /** Price at the time the item was added or last confirmed (for change notices only). */
  priceSeen: number | null;
}

export type StoreMode = "guest" | "user";

export const MAX_QUANTITY = 99;
/** Same caps as mergeGuestData / cartRemove on the server. */
const MAX_LINES = 200;
const MAX_PRICE = 10_000_000;
const STORAGE_KEY = "cart";

export const cartKey = (productId: number, variantId: number | null): string =>
  `${productId}:${variantId ?? 0}`;

/** Problems reported while talking to the server in user mode (shown as toasts by AuthSync). */
export type CartSyncIssue = "failed" | "unavailable" | "auth_required";

interface CartState {
  mode: StoreMode;
  items: Record<string, CartItem>;
  add: (productId: number, variantId: number | null, quantity?: number, price?: number | null) => void;
  setQuantity: (key: string, quantity: number) => void;
  remove: (key: string) => void;
  setSelected: (key: string, selected: boolean) => void;
  selectAll: (selected: boolean) => void;
  setPriceSeen: (key: string, price: number) => void;
  clear: () => void;
  /** Re-reads the signed-in user's cart from the database (call after placing or repeating an order). No-op for guests. */
  refreshFromServer: () => Promise<void>;
}

type PersistedV1 = { items?: Record<string, { productId: number; variantId: number | null; quantity: number }> };
type CartActionResult = Awaited<ReturnType<typeof cartAdd>>;
type LineKey = { productId: number; variantId: number | null };

// --- user-mode bookkeeping (module scope: shared by the store and the session wiring) ---
/**
 * When true the persist middleware does not write localStorage: in user mode,
 * and until the session is known (a stored guest cart must not be overwritten
 * before it has been loaded).
 */
let persistBlocked = true;
/**
 * Consulted only until the stored guest cart is loaded: true while every line
 * in memory was added on this page and never written (writes are blocked until
 * the session is known), so loading ADDS those lines to the stored quantities.
 * False once memory mirrors localStorage (a restored guest cart is written
 * before it is loaded), where adding would double the quantities.
 */
let memoryUnsaved = true;
/** Bumped on every mode switch; answers to requests from an older epoch are dropped. */
let epoch = 0;
/** Id of the newest server request; only its full-cart answer is applied. */
let lastRequest = 0;
let issueHandler: ((issue: CartSyncIssue) => void) | null = null;
/** Server requests still running, and callers waiting for them (see whenCartSynced). */
let inFlight = 0;
let idleWaiters: (() => void)[] = [];

const report = (issue: CartSyncIssue) => issueHandler?.(issue);

function track<T>(promise: Promise<T>): Promise<T> {
  inFlight += 1;
  return promise.finally(() => {
    inFlight -= 1;
    if (inFlight > 0) return;
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const resolve of waiters) resolve();
  });
}

/** True while cart changes are still on their way to the database (user mode). */
export function cartHasPendingChanges(): boolean {
  return inFlight > 0;
}

/**
 * Resolves once every cart change sent so far has been answered (or after
 * `timeoutMs`). Await it before opening a page that reads the cart from the
 * database (checkout): navigation is not queued behind server actions.
 */
export function whenCartSynced(timeoutMs = 8000): Promise<void> {
  if (inFlight === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, timeoutMs);
    idleWaiters.push(() => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

/** AuthSync registers the toast handler here (null to unregister). */
export function setCartSyncIssueHandler(handler: ((issue: CartSyncIssue) => void) | null): void {
  issueHandler = handler;
}

const isPositiveInt = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value > 0;

/** Validates one stored / incoming line (localStorage is user-editable). */
function sanitizeItem(raw: unknown): CartItem | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const variantId = record.variantId ?? null;
  if (!isPositiveInt(record.productId) || (variantId !== null && !isPositiveInt(variantId))) return null;
  if (typeof record.quantity !== "number" || !Number.isFinite(record.quantity)) return null;
  const quantity = Math.min(MAX_QUANTITY, Math.floor(record.quantity));
  if (quantity < 1) return null;
  const priceSeen =
    typeof record.priceSeen === "number" && Number.isFinite(record.priceSeen) && record.priceSeen >= 0 && record.priceSeen <= MAX_PRICE
      ? record.priceSeen
      : null;
  return { productId: record.productId, variantId, quantity, selected: record.selected !== false, priceSeen };
}

function sanitizeItems(value: unknown): Record<string, CartItem> {
  const items: Record<string, CartItem> = {};
  if (!value || typeof value !== "object") return items;
  let count = 0;
  for (const raw of Object.values(value as Record<string, unknown>)) {
    const item = sanitizeItem(raw);
    if (!item) continue;
    const key = cartKey(item.productId, item.variantId);
    if (!(key in items)) count += 1;
    items[key] = item;
    if (count >= MAX_LINES) break;
  }
  return items;
}

const toRecord = (items: readonly CartItem[]): Record<string, CartItem> =>
  Object.fromEntries(items.map((item) => [cartKey(item.productId, item.variantId), item]));

/**
 * Combines the stored guest cart with lines added on this page before it was
 * loaded (`unsaved`). The same line adds up (capped at 99), is selected when
 * either side is, and keeps the newer price seen; new lines are appended while
 * the cart stays within the line cap. Pure (exported for tests).
 */
export function addUnsavedLines(
  stored: Readonly<Record<string, CartItem>>,
  unsaved: Readonly<Record<string, CartItem>>,
): Record<string, CartItem> {
  const result: Record<string, CartItem> = { ...stored };
  let count = Object.keys(result).length;
  for (const [key, item] of Object.entries(unsaved)) {
    const existing = result[key];
    if (existing) {
      result[key] = {
        ...existing,
        quantity: Math.min(MAX_QUANTITY, existing.quantity + item.quantity),
        selected: existing.selected || item.selected,
        priceSeen: item.priceSeen ?? existing.priceSeen,
      };
    } else if (count < MAX_LINES) {
      result[key] = item;
      count += 1;
    }
  }
  return result;
}

const fromDbCart = (cart: readonly DbCartItem[]): Record<string, CartItem> =>
  toRecord(
    cart.map((line) => ({
      productId: line.productId,
      variantId: line.variantId,
      quantity: line.quantity,
      selected: line.selected,
      priceSeen: line.priceSeen,
    })),
  );

function lineOf(items: Record<string, CartItem>, key: string): LineKey | null {
  const item = items[key];
  if (item) return { productId: item.productId, variantId: item.variantId };
  const [product, variant] = key.split(":").map(Number);
  return isPositiveInt(product) ? { productId: product, variantId: isPositiveInt(variant) ? variant : null } : null;
}

const validPrice = (price: number | null | undefined): number | null =>
  typeof price === "number" && Number.isFinite(price) && price >= 0 && price <= MAX_PRICE ? price : null;

/**
 * localStorage wrapper for the persist middleware: writes are skipped in user
 * mode and storage errors (private mode, quota) are swallowed. On the server
 * it throws, which disables persistence there (zustand then omits `persist`).
 */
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
        // Storage full or blocked: the guest cart simply stays in memory.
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

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => {
      const applyIfCurrent = (requestEpoch: number, requestId: number, cart: DbCartItem[]) => {
        if (requestEpoch === epoch && requestId === lastRequest) set({ items: fromDbCart(cart) });
      };

      async function reload(requestEpoch: number): Promise<void> {
        const requestId = ++lastRequest;
        try {
          const result = await track(getMyCart());
          if (requestEpoch !== epoch) return;
          if (result.ok) applyIfCurrent(requestEpoch, requestId, result.cart);
          else report("auth_required");
        } catch {
          if (requestEpoch === epoch) report("failed");
        }
      }

      /** Sends one change to the server (user mode only) and reconciles with the full cart it returns. */
      function commit(request: () => Promise<CartActionResult>): void {
        if (get().mode !== "user") return;
        const requestEpoch = epoch;
        const requestId = ++lastRequest;
        track(request()).then(
          (result) => {
            if (requestEpoch !== epoch) return;
            if (result.ok) {
              applyIfCurrent(requestEpoch, requestId, result.cart);
              return;
            }
            if (result.error === "auth_required") {
              report("auth_required");
              return;
            }
            report(result.error === "out_of_stock" || result.error === "not_found" ? "unavailable" : "failed");
            if (requestId === lastRequest) void reload(requestEpoch);
          },
          () => {
            if (requestEpoch !== epoch) return;
            report("failed");
            if (requestId === lastRequest) void reload(requestEpoch);
          },
        );
      }

      return {
        mode: "guest",
        items: {},
        add: (productId, variantId, quantity = 1, price = null) => {
          const units = Math.max(1, Math.min(MAX_QUANTITY, Math.floor(Number.isFinite(quantity) ? quantity : 1)));
          const seen = validPrice(price);
          set((state) => {
            const key = cartKey(productId, variantId);
            const current = state.items[key];
            return {
              items: {
                ...state.items,
                [key]: {
                  productId,
                  variantId,
                  quantity: Math.min(MAX_QUANTITY, (current?.quantity ?? 0) + units),
                  selected: current?.selected ?? true,
                  priceSeen: seen ?? current?.priceSeen ?? null,
                },
              },
            };
          });
          commit(() => cartAdd({ productId, variantId, quantity: units, price: seen }));
        },
        setQuantity: (key, quantity) => {
          const line = lineOf(get().items, key);
          if (!get().items[key] || !line) return;
          const next = Math.max(0, Math.min(MAX_QUANTITY, Math.floor(Number.isFinite(quantity) ? quantity : 0)));
          set((state) => {
            const item = state.items[key];
            if (!item) return state;
            if (next <= 0) {
              const rest = { ...state.items };
              delete rest[key];
              return { items: rest };
            }
            return { items: { ...state.items, [key]: { ...item, quantity: next } } };
          });
          commit(() => cartSetQuantity({ ...line, quantity: next }));
        },
        remove: (key) => {
          const line = lineOf(get().items, key);
          set((state) => {
            if (!(key in state.items)) return state;
            const rest = { ...state.items };
            delete rest[key];
            return { items: rest };
          });
          if (line) commit(() => cartRemove({ items: [line] }));
        },
        setSelected: (key, selected) => {
          const item = get().items[key];
          if (!item) return;
          set((state) => {
            const current = state.items[key];
            return current ? { items: { ...state.items, [key]: { ...current, selected } } } : state;
          });
          commit(() => cartSetSelected({ items: [{ productId: item.productId, variantId: item.variantId }], selected }));
        },
        selectAll: (selected) => {
          set((state) => ({
            items: Object.fromEntries(Object.entries(state.items).map(([key, item]) => [key, { ...item, selected }])),
          }));
          commit(() => cartSetSelected({ all: true, selected }));
        },
        setPriceSeen: (key, price) => {
          const item = get().items[key];
          const seen = validPrice(price);
          if (!item || seen === null) return;
          set((state) => {
            const current = state.items[key];
            return current ? { items: { ...state.items, [key]: { ...current, priceSeen: seen } } } : state;
          });
          commit(() => cartSetPriceSeen({ productId: item.productId, variantId: item.variantId, price: seen }));
        },
        clear: () => {
          const lines = Object.values(get().items).map((item) => ({ productId: item.productId, variantId: item.variantId }));
          set({ items: {} });
          for (let start = 0; start < lines.length; start += MAX_LINES) {
            const chunk = lines.slice(start, start + MAX_LINES);
            commit(() => cartRemove({ items: chunk }));
          }
        },
        refreshFromServer: () => (get().mode === "user" ? reload(epoch) : Promise.resolve()),
      };
    },
    {
      name: STORAGE_KEY,
      version: 2,
      storage: createJSONStorage(guestStorage),
      partialize: (state) => ({ items: state.items }),
      migrate: (persisted, version) => {
        if (version < 2) {
          const old = (persisted as PersistedV1).items ?? {};
          return {
            items: Object.fromEntries(
              Object.entries(old).map(([key, item]) => [key, { ...item, selected: true, priceSeen: null }]),
            ),
          };
        }
        return persisted as { items: Record<string, CartItem> };
      },
      // User mode ignores localStorage entirely; guest data is validated before use. Lines added
      // in the first moments of the page (before loading) are added to the stored quantities;
      // a restored guest cart (already written) simply stays as it is.
      merge: (persisted, current) => {
        if (current.mode === "user") return current;
        const stored = persisted && typeof persisted === "object" ? (persisted as { items?: unknown }).items : undefined;
        if (stored === undefined) return current;
        const saved = sanitizeItems(stored);
        return { ...current, items: memoryUnsaved ? addUnsavedLines(saved, current.items) : { ...saved, ...current.items } };
      },
      // Rehydrated explicitly after mount, once the session is known (see account-sync.ts),
      // so server and client render the same empty state first — no hydration mismatch.
      skipHydration: true,
    },
  ),
);

// --- session wiring (used only by src/components/auth/account-sync.ts) ---

/** Opaque handle for a server snapshot requested when user mode started. */
export interface CartRequestTicket {
  readonly epoch: number;
  readonly id: number;
}

/**
 * Returns the guest cart that should be merged into the account and removes
 * it from localStorage in the same synchronous step (so neither a reload nor
 * another tab can merge it twice). Falls back to the in-memory cart when
 * localStorage is unavailable.
 */
export function takeGuestCart(): CartItem[] {
  persistBlocked = true;
  const state = useCartStore.getState();
  const memory = state.mode === "guest" ? state.items : {};
  // Before the stored cart was loaded, memory holds only lines added since the page opened:
  // they are added to the stored lines (same line → quantities add up).
  const unsaved = !useCartStore.persist.hasHydrated() && memoryUnsaved ? memory : {};
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    return Object.values(memory);
  }
  let stored: Record<string, CartItem> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    const persisted = parsed && typeof parsed === "object" ? (parsed as { state?: { items?: unknown } }).state : undefined;
    stored = sanitizeItems(persisted?.items);
  } catch {
    stored = {};
  }
  return Object.values(addUnsavedLines(stored, unsaved));
}

/** Signed-out page load: load the guest cart from localStorage (once) and start saving changes to it. */
export function startGuestCart(): void {
  if (useCartStore.getState().mode !== "guest") return;
  persistBlocked = false;
  if (useCartStore.persist.hasHydrated()) return;
  void Promise.resolve(useCartStore.persist.rehydrate()).then(() => {
    // rehydrate() does not write; save lines that were added before loading.
    if (!persistBlocked && useCartStore.getState().mode === "guest") useCartStore.setState((current) => ({ items: current.items }));
  });
}

/** Switches to user mode now (keeping what is on screen) and reserves the request slot for the initial server snapshot. */
export function beginUserCart(): CartRequestTicket {
  epoch += 1;
  persistBlocked = true;
  useCartStore.setState({ mode: "user" });
  lastRequest += 1;
  return { epoch, id: lastRequest };
}

/** Applies the initial server snapshot unless a newer change (whose answer will reconcile) was made meanwhile. */
export function applyUserCart(ticket: CartRequestTicket, cart: DbCartItem[]): void {
  if (ticket.epoch === epoch && ticket.id === lastRequest) useCartStore.setState({ items: fromDbCart(cart) });
}

/**
 * Back to the guest cart (empty after sign-out, or the restored guest lines
 * when the server confirmed that a merge wrote nothing). The lines are written
 * to localStorage right away, so a later load must not add them again.
 */
export function resetCartToGuest(items: readonly CartItem[] = []): void {
  epoch += 1;
  persistBlocked = false;
  memoryUnsaved = false;
  useCartStore.setState({ mode: "guest", items: toRecord(items) });
}

/** Total number of units in the cart (for the header badge). */
export const selectCartCount = (state: CartState): number =>
  Object.values(state.items).reduce((sum, item) => sum + item.quantity, 0);

/** Quantity of one product in the cart, summed over its variants. */
export const selectProductQuantity = (productId: number) => (state: CartState): number =>
  Object.values(state.items)
    .filter((item) => item.productId === productId)
    .reduce((sum, item) => sum + item.quantity, 0);

export const selectCartItems = (state: CartState): CartItem[] => Object.values(state.items);
