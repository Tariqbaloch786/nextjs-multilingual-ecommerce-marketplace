import { getMyCart, mergeGuestData } from "@/actions/user-cart";
import { getMyFavorites } from "@/actions/user-favorites";
import type { DbCartItem } from "@/lib/cart-db";
import {
  applyUserCart,
  beginUserCart,
  cartKey,
  resetCartToGuest,
  startGuestCart,
  takeGuestCart,
  useCartStore,
  type CartItem,
} from "@/stores/cart";
import {
  applyUserFavorites,
  beginUserFavorites,
  resetFavoritesToGuest,
  startGuestFavorites,
  takeGuestFavorites,
  useFavoritesStore,
} from "@/stores/favorites";

/**
 * Moves the cart and favorites stores between guest mode (localStorage) and
 * user mode (database) as the session changes. Client only; driven by
 * <AuthSync /> and awaited by the login form before it navigates on.
 *
 * Guest data is merged into the account at most once per sign-in: it is read
 * from localStorage and removed from it in one synchronous step before the
 * request is sent (so a reload or a second tab cannot merge it again), and the
 * stores are then REPLACED with the merged server state. Concurrent calls for
 * the same user share one promise, which also absorbs React StrictMode's
 * double effects.
 *
 * Merging adds quantities, so it must never run twice for the same guest cart.
 * When the merge request fails, how it failed decides what happens to the
 * guest copy:
 * - the server ANSWERED with an error (`merge_failed`, `invalid_input`,
 *   `auth_required`): the merge is all-or-nothing and nothing was written, so
 *   the guest cart and favorites go back to localStorage for a later retry;
 * - the request THREW (connection dropped, response cut off, proxy error, tab
 *   backgrounded): the merge may have been committed, so the guest cart is NOT
 *   put back. The account state is read again instead (retried with backoff)
 *   through a request that is safe to repeat: it re-sends only the favorites,
 *   which merge as a set union. If guest lines are missing from that cart, or
 *   it cannot be read, the result is "unconfirmed" and the shopper is asked to
 *   check the cart.
 */
export type AccountSyncResult = "synced" | "unconfirmed" | "failed" | "auth_required" | "superseded";

/** Numeric user id from `session.user.id` (a string in Auth.js), or null. */
export function sessionUserId(id: string | undefined | null): number | null {
  const value = Number(id);
  return Number.isInteger(value) && value > 0 ? value : null;
}

interface AccountState {
  cart: DbCartItem[];
  favorites: number[];
}

/** A server answer: the account state, or an error after which nothing was written. */
type Answer = { ok: true; state: AccountState } | { ok: false; error: "failed" | "auth_required" };

/** Pauses before the 2nd, 3rd and 4th attempt of a request that is safe to repeat. */
const RETRY_DELAYS_MS = [700, 2_000, 5_000] as const;

/** mergeGuestData accepts at most this many cart lines (favorites are capped at 500 by the store). */
const MAX_MERGE_LINES = 200;

let generation = 0;
let current: { userId: number; promise: Promise<AccountSyncResult> } | null = null;

/** Finishes the (skipped-on-mount) persist hydration so views waiting on it can render. */
function finishHydration(): void {
  for (const store of [useCartStore, useFavoritesStore] as const) {
    // `persist` is missing only on the server; this module runs in effects.
    if (store.persist && !store.persist.hasHydrated()) void store.persist.rehydrate();
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const mergePayloadCart = (items: readonly CartItem[]) =>
  items.slice(0, MAX_MERGE_LINES).map((item) => ({
    productId: item.productId,
    variantId: item.variantId,
    quantity: item.quantity,
    selected: item.selected,
    priceSeen: item.priceSeen,
  }));

/**
 * Guest lines the server cart does not contain (only used to decide whether to
 * warn). A line without a variant matches any variant of its product, because
 * the server stores it as the first in-stock variant.
 */
export function missingGuestLines(guest: readonly CartItem[], server: readonly DbCartItem[]): CartItem[] {
  const lines = new Set(server.map((line) => cartKey(line.productId, line.variantId)));
  const products = new Set(server.map((line) => line.productId));
  return guest.filter((item) =>
    item.variantId === null ? !products.has(item.productId) : !lines.has(cartKey(item.productId, item.variantId)),
  );
}

/** Reads the account's cart and favorites (no writes). */
async function readAccountState(): Promise<Answer> {
  const [cart, favorites] = await Promise.all([getMyCart(), getMyFavorites()]);
  if (!cart.ok || !favorites.ok) return { ok: false, error: "auth_required" };
  return { ok: true, state: { cart: cart.cart, favorites: favorites.ids } };
}

/** The merge itself: the server's answer, or "unknown" when the request failed without one (it may have been committed). */
async function mergeOnce(guestCart: readonly CartItem[], guestFavorites: readonly number[]): Promise<Answer | "unknown"> {
  let result: Awaited<ReturnType<typeof mergeGuestData>>;
  try {
    result = await mergeGuestData({ cart: mergePayloadCart(guestCart), favorites: [...guestFavorites] });
  } catch {
    return "unknown";
  }
  if (result.ok) return { ok: true, state: { cart: result.cart, favorites: result.favorites } };
  return { ok: false, error: result.error === "auth_required" ? "auth_required" : "failed" };
}

/**
 * Account state after a merge whose outcome is unknown. Safe to repeat: the
 * cart is only read, and the guest favorites are sent again (a set union on
 * the server, so a second copy changes nothing). The merge locks the user row,
 * so it also waits for the first request if that one is still running.
 */
async function recoverAccountState(guestFavorites: readonly number[]): Promise<Answer> {
  if (guestFavorites.length === 0) return readAccountState();
  const result = await mergeGuestData({ cart: [], favorites: [...guestFavorites] });
  if (result.ok) return { ok: true, state: { cart: result.cart, favorites: result.favorites } };
  if (result.error === "auth_required") return { ok: false, error: "auth_required" };
  // A database error (this request wrote nothing): treat it like a dropped request and try again.
  throw new Error(`guest favorites could not be re-sent: ${result.error}`);
}

/** Runs a request that is safe to repeat; a request that throws is retried after RETRY_DELAYS_MS. */
async function withRetries(
  request: () => Promise<Answer>,
  isCurrent: () => boolean,
): Promise<Answer | "unreachable" | "superseded"> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const answer = await request();
      return isCurrent() ? answer : "superseded";
    } catch {
      if (!isCurrent()) return "superseded";
      const pause = RETRY_DELAYS_MS[attempt];
      if (pause === undefined) return "unreachable";
      await wait(pause);
      if (!isCurrent()) return "superseded";
    }
  }
}

async function run(runGeneration: number): Promise<AccountSyncResult> {
  const isCurrent = () => runGeneration === generation;
  // Read + clear the guest copies, then switch to user mode — all before the first await.
  const guestCart = takeGuestCart();
  const guestFavorites = takeGuestFavorites();
  const cartTicket = beginUserCart();
  const favoritesTicket = beginUserFavorites();

  const showAccount = (state: AccountState) => {
    applyUserCart(cartTicket, state.cart);
    applyUserFavorites(favoritesTicket, state.favorites);
    finishHydration();
  };
  const backToGuest = (cart: readonly CartItem[], favorites: readonly number[]) => {
    resetCartToGuest(cart);
    resetFavoritesToGuest(favorites);
    finishHydration();
  };

  // Nothing to merge: reading has no side effects, so a request that fails is simply repeated.
  if (guestCart.length === 0 && guestFavorites.length === 0) {
    const answer = await withRetries(readAccountState, isCurrent);
    if (answer === "superseded") return "superseded";
    if (answer !== "unreachable" && answer.ok) {
      showAccount(answer.state);
      return "synced";
    }
    backToGuest([], []);
    return answer === "unreachable" ? "failed" : answer.error;
  }

  const merged = await mergeOnce(guestCart, guestFavorites);
  if (!isCurrent()) return "superseded";
  if (merged !== "unknown") {
    if (merged.ok) {
      showAccount(merged.state);
      return "synced";
    }
    // The server answered and wrote nothing: keep the guest data so the next load can retry.
    backToGuest(guestCart, guestFavorites);
    return merged.error;
  }

  // No answer: the merge may have been committed. Never put the guest cart back (a retry would
  // add its quantities a second time); read the account instead.
  const recovered = await withRetries(() => recoverAccountState(guestFavorites), isCurrent);
  if (recovered === "superseded") return "superseded";
  if (recovered !== "unreachable" && recovered.ok) {
    showAccount(recovered.state);
    return missingGuestLines(guestCart, recovered.state.cart).length === 0 ? "synced" : "unconfirmed";
  }
  // Still no account state: guest mode WITHOUT the guest cart. Favorites merge as a set union,
  // so restoring them for the next attempt is safe.
  backToGuest([], guestFavorites);
  return recovered === "unreachable" ? "unconfirmed" : recovered.error;
}

/**
 * Signed-in user `userId`: merges the guest cart/favorites (once) and loads
 * the account's cart and favorites into the stores. Safe to call repeatedly;
 * calls for the same user share one result until it is anything but "synced".
 */
export function syncAccountData(userId: number): Promise<AccountSyncResult> {
  if (current && current.userId === userId) return current.promise;
  generation += 1;
  const promise = run(generation);
  const entry = { userId, promise };
  current = entry;
  void promise.then((result) => {
    // Allow a retry on the next session change / page load. Only guest data the server
    // confirmed it did not write is still in localStorage, so a retry cannot merge twice.
    if (result !== "synced" && current === entry) current = null;
  });
  return promise;
}

/** Signed out: empty guest stores (localStorage is overwritten with the empty state). */
export function resetAccountData(): void {
  generation += 1;
  current = null;
  resetCartToGuest();
  resetFavoritesToGuest();
  finishHydration();
}

/** Signed-out page load: load the guest stores from localStorage, or clear them if this tab was signed in. */
export function enterGuestMode(): void {
  if (useCartStore.getState().mode === "user" || useFavoritesStore.getState().mode === "user" || current !== null) {
    resetAccountData();
    return;
  }
  startGuestCart();
  startGuestFavorites();
}
