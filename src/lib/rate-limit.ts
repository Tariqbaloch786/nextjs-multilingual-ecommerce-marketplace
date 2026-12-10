/**
 * Fixed-window rate limiting behind one interface (server only).
 *
 *   getRateLimiter()                          → the process-wide limiter (see below)
 *   consumeRateLimit(key, { limit, windowMs }) → counts one hit; `allowed` while within the limit
 *   peekRateLimit(key, { limit, windowMs })    → the current state WITHOUT counting a hit
 *                                                (e.g. "block after N failures": peek first,
 *                                                consume only when the attempt failed)
 *   retryAfterSeconds(result)                  → whole seconds until the window resets (≥ 1)
 *
 * Implementations:
 *  - MemoryRateLimiter (default): buckets in this process's memory. Correct
 *    for a single Node instance; every instance counts on its own otherwise.
 *    The default instance lives on globalThis so every bundle in one process
 *    (route handlers, server actions) shares the same counters.
 *  - RedisRateLimiter: used when REDIS_URL is set. One key per bucket
 *    ("rl:<key>"), counted with an atomic Lua script (INCR + PEXPIRE on the
 *    first hit), so all instances share the limits. `ioredis` is imported
 *    lazily, only when REDIS_URL is set. When Redis cannot be reached (or a
 *    command fails or times out) the call falls back to the in-memory limiter
 *    and one warning is logged until Redis answers again: a Redis outage never
 *    fails a request, it only makes the limits per instance for a while.
 *
 * Window semantics (both implementations): the first hit opens a window of
 * `windowMs`; hits are counted until it ends, then the next hit opens a new
 * one. Hits beyond the limit are still counted but never extend the window.
 */

export interface RateLimitOptions {
  /** Hits allowed per window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

export interface RateLimitResult {
  /** consume: this hit is within the limit. peek: another hit would be within it. */
  allowed: boolean;
  /** Hits left in the current window (0 when exhausted). */
  remaining: number;
  /** Epoch milliseconds when the current window ends (now when no window is open). */
  resetAt: number;
}

export interface RateLimiter {
  /** "memory" | "redis" (diagnostics). */
  readonly name: string;
  /** Counts one hit for `key` and returns the state after it. */
  consume(key: string, limit: number, windowMs: number): Promise<RateLimitResult>;
  /** The state of `key` without counting a hit; `allowed` is false once `limit` hits were counted. */
  peek(key: string, limit: number, windowMs: number): Promise<RateLimitResult>;
  /** Forgets `key` (its window closes). */
  reset?(key: string): Promise<void>;
}

const assertValidRule = (limit: number, windowMs: number): void => {
  if (!Number.isInteger(limit) || limit < 0) throw new RangeError(`rate limit: invalid limit ${limit}`);
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new RangeError(`rate limit: invalid window ${windowMs}`);
};

const resultOf = (count: number, limit: number, resetAt: number, allowed: boolean): RateLimitResult => ({
  allowed,
  remaining: Math.max(0, limit - count),
  resetAt,
});

// ---------------------------------------------------------------------------
// Memory
// ---------------------------------------------------------------------------

interface Bucket {
  count: number;
  resetAt: number;
}

export interface MemoryRateLimiterOptions {
  /** Clock (tests). */
  now?: () => number;
  /** Most buckets kept; beyond it expired ones are swept, then the oldest are dropped. */
  maxBuckets?: number;
}

/** Fixed windows in process memory. */
export class MemoryRateLimiter implements RateLimiter {
  readonly name = "memory";
  private readonly buckets = new Map<string, Bucket>();
  private readonly now: () => number;
  private readonly maxBuckets: number;
  private lastSweep = 0;

  constructor(options: MemoryRateLimiterOptions = {}) {
    this.now = options.now ?? Date.now;
    this.maxBuckets = options.maxBuckets ?? 100_000;
  }

  /** Number of buckets held (tests, diagnostics). */
  get size(): number {
    return this.buckets.size;
  }

  private sweep(now: number, windowMs: number): void {
    const due = now - this.lastSweep > windowMs || this.buckets.size >= this.maxBuckets;
    if (!due) return;
    for (const [key, bucket] of this.buckets) if (bucket.resetAt <= now) this.buckets.delete(key);
    this.lastSweep = now;
    // Still full (many live keys, e.g. a key-spraying client): drop the oldest windows first.
    for (const key of this.buckets.keys()) {
      if (this.buckets.size < this.maxBuckets) break;
      this.buckets.delete(key);
    }
  }

  private live(key: string, now: number): Bucket | null {
    const bucket = this.buckets.get(key);
    return bucket && bucket.resetAt > now ? bucket : null;
  }

  consumeSync(key: string, limit: number, windowMs: number): RateLimitResult {
    assertValidRule(limit, windowMs);
    const now = this.now();
    this.sweep(now, windowMs);
    let bucket = this.live(key, now);
    if (!bucket) {
      bucket = { count: 1, resetAt: now + windowMs };
      this.buckets.delete(key); // re-insert so Map order stays "oldest window first"
      this.buckets.set(key, bucket);
    } else {
      bucket.count += 1;
    }
    return resultOf(bucket.count, limit, bucket.resetAt, bucket.count <= limit);
  }

  peekSync(key: string, limit: number, windowMs: number): RateLimitResult {
    assertValidRule(limit, windowMs);
    const now = this.now();
    const bucket = this.live(key, now);
    const count = bucket?.count ?? 0;
    return resultOf(count, limit, bucket?.resetAt ?? now, count < limit);
  }

  async consume(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    return this.consumeSync(key, limit, windowMs);
  }

  async peek(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    return this.peekSync(key, limit, windowMs);
  }

  async reset(key: string): Promise<void> {
    this.buckets.delete(key);
  }
}

// ---------------------------------------------------------------------------
// Redis
// ---------------------------------------------------------------------------

/** The part of an ioredis client the limiter uses (a fake in unit tests). */
export interface RedisRateLimitClient {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

/**
 * KEYS[1] bucket, ARGV[1] window ms → { count, ttl ms }. The first hit (or a
 * key that somehow lost its TTL) starts the window.
 */
export const REDIS_CONSUME_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if count == 1 or ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { count, ttl }`;

/** KEYS[1] bucket → { count (0 when absent), ttl ms (negative when absent) }. */
export const REDIS_PEEK_SCRIPT = `
local count = tonumber(redis.call('GET', KEYS[1]) or '0') or 0
return { count, redis.call('PTTL', KEYS[1]) }`;

const REDIS_KEY_PREFIX = "rl:";

/** [count, ttl] from a script reply; throws on anything else (treated like a Redis failure). */
function parseReply(reply: unknown): [number, number] {
  if (!Array.isArray(reply) || reply.length !== 2) throw new Error("unexpected Redis reply");
  const count = Number(reply[0]);
  const ttl = Number(reply[1]);
  if (!Number.isFinite(count) || !Number.isFinite(ttl)) throw new Error("unexpected Redis reply");
  return [count, ttl];
}

export interface RedisRateLimiterOptions {
  /** The client, or a function that creates it on first use (lazy import + connect). */
  client: RedisRateLimitClient | (() => Promise<RedisRateLimitClient>);
  /** Used while Redis is unavailable. */
  fallback: RateLimiter;
  now?: () => number;
  /** Receives the "Redis unavailable" warning (default console.warn); called once per outage. */
  warn?: (message: string, error: unknown) => void;
}

/** Fixed windows in Redis, shared by every instance; falls back to `fallback` on any Redis error. */
export class RedisRateLimiter implements RateLimiter {
  readonly name = "redis";
  private clientPromise: Promise<RedisRateLimitClient> | null = null;
  private readonly createClient: () => Promise<RedisRateLimitClient>;
  private readonly fallback: RateLimiter;
  private readonly now: () => number;
  private readonly warn: (message: string, error: unknown) => void;
  private degraded = false;

  constructor(options: RedisRateLimiterOptions) {
    const { client } = options;
    this.createClient = typeof client === "function" ? client : async () => client;
    this.fallback = options.fallback;
    this.now = options.now ?? Date.now;
    this.warn = options.warn ?? ((message, error) => console.warn(message, error instanceof Error ? error.message : error));
  }

  /** True while calls are answered by the fallback (diagnostics, tests). */
  get isDegraded(): boolean {
    return this.degraded;
  }

  private client(): Promise<RedisRateLimitClient> {
    this.clientPromise ??= this.createClient().catch((error: unknown) => {
      this.clientPromise = null; // try to create it again on a later call
      throw error;
    });
    return this.clientPromise;
  }

  private async run(redisCall: (client: RedisRateLimitClient) => Promise<RateLimitResult>, fallbackCall: () => Promise<RateLimitResult>): Promise<RateLimitResult> {
    try {
      const result = await redisCall(await this.client());
      if (this.degraded) {
        this.degraded = false;
        console.info("[rate-limit] Redis is reachable again; limits are shared across instances.");
      }
      return result;
    } catch (error) {
      if (!this.degraded) {
        this.degraded = true;
        this.warn("[rate-limit] Redis unavailable; using the in-memory limiter (limits are per instance until it is back).", error);
      }
      return fallbackCall();
    }
  }

  async consume(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    assertValidRule(limit, windowMs);
    const window = Math.max(1, Math.ceil(windowMs));
    return this.run(
      async (client) => {
        const [count, ttl] = parseReply(await client.eval(REDIS_CONSUME_SCRIPT, 1, REDIS_KEY_PREFIX + key, window));
        return resultOf(count, limit, this.now() + Math.max(0, ttl), count <= limit);
      },
      () => this.fallback.consume(key, limit, windowMs),
    );
  }

  async peek(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    assertValidRule(limit, windowMs);
    return this.run(
      async (client) => {
        const [rawCount, ttl] = parseReply(await client.eval(REDIS_PEEK_SCRIPT, 1, REDIS_KEY_PREFIX + key));
        // An absent key (ttl -2) means no open window.
        const count = ttl > 0 ? rawCount : 0;
        return resultOf(count, limit, this.now() + Math.max(0, ttl), count < limit);
      },
      () => this.fallback.peek(key, limit, windowMs),
    );
  }

  async reset(key: string): Promise<void> {
    await this.fallback.reset?.(key);
    try {
      await (await this.client()).del(REDIS_KEY_PREFIX + key);
    } catch {
      // Nothing to reset while Redis is down; the bucket expires with its window.
    }
  }
}

/** Connection settings that keep a Redis outage from stalling requests. */
const REDIS_CONNECT_TIMEOUT_MS = 2_000;
const REDIS_COMMAND_TIMEOUT_MS = 1_000;

/** Lazily imports ioredis and connects (waits at most REDIS_CONNECT_TIMEOUT_MS for the first connection). */
async function connectRedis(url: string): Promise<RedisRateLimitClient> {
  const { default: Redis } = await import("ioredis");
  const redis = new Redis(url, {
    lazyConnect: true,
    // Fail fast instead of queueing commands while disconnected: the limiter falls back to memory.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
    commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
    // Keep reconnecting in the background (every 0.5 s … 5 s).
    retryStrategy: (times) => Math.min(times * 500, 5_000),
  });
  // Without a listener an "error" event would crash the process; the limiter reports outages itself.
  redis.on("error", () => undefined);
  await Promise.race([
    redis.connect().catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, REDIS_CONNECT_TIMEOUT_MS)),
  ]);
  return {
    eval: (script, numKeys, ...args) => redis.eval(script, numKeys, ...args),
    del: (key) => redis.del(key),
  };
}

// ---------------------------------------------------------------------------
// Process-wide limiter
// ---------------------------------------------------------------------------

interface LimiterRegistry {
  memory?: MemoryRateLimiter;
  limiter?: RateLimiter;
}

const globalForRateLimit = globalThis as typeof globalThis & { __ecommerecRateLimiters?: LimiterRegistry };
const registry: LimiterRegistry = (globalForRateLimit.__ecommerecRateLimiters ??= {});

/** The in-memory limiter of this process (also the Redis fallback). */
export function getMemoryRateLimiter(): MemoryRateLimiter {
  return (registry.memory ??= new MemoryRateLimiter());
}

/** RedisRateLimiter when REDIS_URL is set, else the in-memory limiter. Chosen once per process. */
export function getRateLimiter(): RateLimiter {
  if (!registry.limiter) {
    const url = process.env.REDIS_URL?.trim();
    const memory = getMemoryRateLimiter();
    registry.limiter = url ? new RedisRateLimiter({ client: () => connectRedis(url), fallback: memory }) : memory;
  }
  return registry.limiter;
}

/** Counts one hit for `key` on the process-wide limiter. */
export function consumeRateLimit(key: string, options: RateLimitOptions): Promise<RateLimitResult> {
  return getRateLimiter().consume(key, options.limit, options.windowMs);
}

/** The state of `key` on the process-wide limiter, without counting a hit. */
export function peekRateLimit(key: string, options: RateLimitOptions): Promise<RateLimitResult> {
  return getRateLimiter().peek(key, options.limit, options.windowMs);
}

/** Whole seconds until `result`'s window ends, at least 1 (for Retry-After / "try again in …"). */
export function retryAfterSeconds(result: RateLimitResult, now: number = Date.now()): number {
  return Math.max(1, Math.ceil((result.resetAt - now) / 1000));
}
