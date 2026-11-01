/**
 * Minimal in-memory fixed-window rate limiter (per process). Good enough for a
 * single Node instance; swap for Redis when the app runs on several instances.
 *
 *   rateLimit(key, { limit, windowMs })      → counts a hit; true while within the limit
 *   hitRateLimit(key, { limit, windowMs })   → the same, with count / remaining / retryAfterMs
 *   peekRateLimit(key, { limit, windowMs })  → the current state WITHOUT counting a hit
 *                                              (e.g. "block after N failures": peek first,
 *                                              hit only when the attempt failed)
 *
 * The buckets live on globalThis so every bundle that imports this module in
 * one process (route handlers, server actions) shares the same counters.
 */
interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
}

export interface RateLimitStatus {
  /** For hitRateLimit: this hit is within the limit. For peekRateLimit: another hit would be within it. */
  allowed: boolean;
  /** Hits counted in the current window. */
  count: number;
  /** Hits left in the current window (0 when exhausted). */
  remaining: number;
  /** Milliseconds until the window resets (0 when no window is open). */
  retryAfterMs: number;
}

interface LimiterState {
  buckets: Map<string, Bucket>;
  lastSweep: number;
}

const globalForRateLimit = globalThis as typeof globalThis & { __ecommerecRateLimit?: LimiterState };
const state: LimiterState = (globalForRateLimit.__ecommerecRateLimit ??= { buckets: new Map(), lastSweep: 0 });

function sweep(now: number, windowMs: number): void {
  if (now - state.lastSweep > windowMs) {
    for (const [k, bucket] of state.buckets) if (bucket.resetAt <= now) state.buckets.delete(k);
    state.lastSweep = now;
  }
}

function liveBucket(key: string, now: number): Bucket | null {
  const bucket = state.buckets.get(key);
  return bucket && bucket.resetAt > now ? bucket : null;
}

function statusOf(bucket: Bucket | null, options: RateLimitOptions, now: number, allowed: boolean): RateLimitStatus {
  const count = bucket?.count ?? 0;
  return {
    allowed,
    count,
    remaining: Math.max(0, options.limit - count),
    retryAfterMs: bucket ? Math.max(0, bucket.resetAt - now) : 0,
  };
}

/** Counts one hit for `key` and returns the state after it. */
export function hitRateLimit(key: string, options: RateLimitOptions): RateLimitStatus {
  const now = Date.now();
  sweep(now, options.windowMs);
  let bucket = liveBucket(key, now);
  if (!bucket) {
    bucket = { count: 1, resetAt: now + options.windowMs };
    state.buckets.set(key, bucket);
  } else {
    bucket.count += 1;
  }
  return statusOf(bucket, options, now, bucket.count <= options.limit);
}

/** The state of `key` without counting a hit; `allowed` is false once `limit` hits were counted. */
export function peekRateLimit(key: string, options: RateLimitOptions): RateLimitStatus {
  const now = Date.now();
  const bucket = liveBucket(key, now);
  return statusOf(bucket, options, now, (bucket?.count ?? 0) < options.limit);
}

/** Counts one hit; true while the key is within `limit` hits per window. */
export function rateLimit(key: string, options: RateLimitOptions): boolean {
  return hitRateLimit(key, options).allowed;
}
