import { describe, expect, it, vi } from "vitest";
import {
  MemoryRateLimiter,
  REDIS_CONSUME_SCRIPT,
  REDIS_PEEK_SCRIPT,
  RedisRateLimiter,
  retryAfterSeconds,
  type RedisRateLimitClient,
} from "@/lib/rate-limit";

/** A controllable clock. */
function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

/**
 * In-memory stand-in for Redis that understands the limiter's two scripts
 * (INCR + PEXPIRE on the first hit, GET + PTTL), with the same clock.
 */
class FakeRedis implements RedisRateLimitClient {
  readonly store = new Map<string, { count: number; expiresAt: number }>();
  readonly calls: { script: "consume" | "peek"; key: string; args: (string | number)[] }[] = [];
  failing = false;

  constructor(private readonly now: () => number) {}

  private live(key: string) {
    const entry = this.store.get(key);
    if (entry && entry.expiresAt <= this.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }

  async eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown> {
    if (this.failing) throw new Error("connect ECONNREFUSED 127.0.0.1:6379");
    expect(numKeys).toBe(1);
    const key = String(args[0]);
    if (script === REDIS_CONSUME_SCRIPT) {
      this.calls.push({ script: "consume", key, args });
      const windowMs = Number(args[1]);
      const entry = this.live(key);
      if (!entry) {
        this.store.set(key, { count: 1, expiresAt: this.now() + windowMs });
        return [1, windowMs];
      }
      entry.count += 1;
      return [entry.count, entry.expiresAt - this.now()];
    }
    if (script === REDIS_PEEK_SCRIPT) {
      this.calls.push({ script: "peek", key, args });
      const entry = this.live(key);
      return entry ? [entry.count, entry.expiresAt - this.now()] : [0, -2];
    }
    throw new Error("unknown script");
  }

  async del(key: string): Promise<number> {
    if (this.failing) throw new Error("connect ECONNREFUSED 127.0.0.1:6379");
    return this.store.delete(key) ? 1 : 0;
  }
}

describe("MemoryRateLimiter", () => {
  it("allows `limit` hits per window, then refuses until the window ends", async () => {
    const time = clock();
    const limiter = new MemoryRateLimiter({ now: time.now });
    const results = [];
    for (let i = 0; i < 4; i += 1) results.push(await limiter.consume("k", 3, 10_000));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results.map((r) => r.remaining)).toEqual([2, 1, 0, 0]);
    // The window is fixed at the first hit and never extended by later (or refused) hits.
    expect(new Set(results.map((r) => r.resetAt))).toEqual(new Set([time.now() + 10_000]));

    time.advance(9_999);
    expect((await limiter.consume("k", 3, 10_000)).allowed).toBe(false);
    time.advance(1);
    const fresh = await limiter.consume("k", 3, 10_000);
    expect(fresh).toEqual({ allowed: true, remaining: 2, resetAt: time.now() + 10_000 });
  });

  it("keeps keys independent", async () => {
    const limiter = new MemoryRateLimiter({ now: clock().now });
    expect((await limiter.consume("a", 1, 1_000)).allowed).toBe(true);
    expect((await limiter.consume("a", 1, 1_000)).allowed).toBe(false);
    expect((await limiter.consume("b", 1, 1_000)).allowed).toBe(true);
  });

  it("peek reports the state without counting a hit", async () => {
    const time = clock();
    const limiter = new MemoryRateLimiter({ now: time.now });
    expect(await limiter.peek("k", 2, 5_000)).toEqual({ allowed: true, remaining: 2, resetAt: time.now() });
    await limiter.consume("k", 2, 5_000);
    for (let i = 0; i < 5; i += 1) expect((await limiter.peek("k", 2, 5_000)).allowed).toBe(true);
    await limiter.consume("k", 2, 5_000);
    const exhausted = await limiter.peek("k", 2, 5_000);
    expect(exhausted).toEqual({ allowed: false, remaining: 0, resetAt: time.now() + 5_000 });
    time.advance(5_000);
    expect((await limiter.peek("k", 2, 5_000)).allowed).toBe(true);
  });

  it("reset closes the window", async () => {
    const limiter = new MemoryRateLimiter({ now: clock().now });
    await limiter.consume("k", 1, 60_000);
    expect((await limiter.consume("k", 1, 60_000)).allowed).toBe(false);
    await limiter.reset("k");
    expect((await limiter.consume("k", 1, 60_000)).allowed).toBe(true);
  });

  it("counts concurrent hits exactly (no lost updates)", async () => {
    const limiter = new MemoryRateLimiter({ now: clock().now });
    const results = await Promise.all(Array.from({ length: 100 }, () => limiter.consume("burst", 10, 60_000)));
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
    expect(results.filter((r) => !r.allowed)).toHaveLength(90);
  });

  it("sweeps expired buckets and caps the number of live ones", async () => {
    const time = clock();
    const limiter = new MemoryRateLimiter({ now: time.now, maxBuckets: 50 });
    for (let i = 0; i < 40; i += 1) await limiter.consume(`old-${i}`, 5, 1_000);
    time.advance(1_001);
    await limiter.consume("new", 5, 1_000);
    expect(limiter.size).toBe(1);
    for (let i = 0; i < 200; i += 1) await limiter.consume(`spray-${i}`, 5, 60_000);
    expect(limiter.size).toBeLessThanOrEqual(50);
    // The newest windows survive the cap.
    expect((await limiter.peek("spray-199", 5, 60_000)).remaining).toBe(4);
  });

  it("rejects invalid rules", async () => {
    const limiter = new MemoryRateLimiter();
    await expect(limiter.consume("k", -1, 1_000)).rejects.toThrow(RangeError);
    await expect(limiter.consume("k", 1.5, 1_000)).rejects.toThrow(RangeError);
    await expect(limiter.consume("k", 1, 0)).rejects.toThrow(RangeError);
    await expect(limiter.peek("k", 1, Number.NaN)).rejects.toThrow(RangeError);
  });

  it("limit 0 refuses every hit", async () => {
    const limiter = new MemoryRateLimiter();
    expect((await limiter.consume("k", 0, 1_000)).allowed).toBe(false);
    expect((await limiter.peek("k", 0, 1_000)).allowed).toBe(false);
  });
});

describe("RedisRateLimiter (fake client)", () => {
  function setup() {
    const time = clock();
    const redis = new FakeRedis(time.now);
    const fallback = new MemoryRateLimiter({ now: time.now });
    const warn = vi.fn();
    const limiter = new RedisRateLimiter({ client: redis, fallback, now: time.now, warn });
    return { time, redis, fallback, warn, limiter };
  }

  it("counts in Redis under the rl: prefix with the same window semantics", async () => {
    const { time, redis, limiter, fallback } = setup();
    const results = [];
    for (let i = 0; i < 3; i += 1) results.push(await limiter.consume("otp:1.2.3.4", 2, 15_000));
    expect(results.map((r) => r.allowed)).toEqual([true, true, false]);
    expect(results.map((r) => r.remaining)).toEqual([1, 0, 0]);
    expect(results[2].resetAt).toBe(time.now() + 15_000);
    expect(redis.calls.every((call) => call.key === "rl:otp:1.2.3.4")).toBe(true);
    expect(redis.calls[0].args).toEqual(["rl:otp:1.2.3.4", 15_000]);
    // Nothing went to the fallback.
    expect(fallback.size).toBe(0);

    time.advance(15_000);
    expect((await limiter.consume("otp:1.2.3.4", 2, 15_000)).allowed).toBe(true);
  });

  it("peek reads without counting; an absent key is an open slot", async () => {
    const { time, limiter } = setup();
    expect(await limiter.peek("k", 1, 1_000)).toEqual({ allowed: true, remaining: 1, resetAt: time.now() });
    await limiter.consume("k", 1, 1_000);
    expect((await limiter.peek("k", 1, 1_000)).allowed).toBe(false);
    expect((await limiter.peek("k", 1, 1_000)).allowed).toBe(false);
    time.advance(1_000);
    expect((await limiter.peek("k", 1, 1_000)).allowed).toBe(true);
  });

  it("reset deletes the Redis key", async () => {
    const { redis, limiter } = setup();
    await limiter.consume("k", 1, 60_000);
    expect(redis.store.has("rl:k")).toBe(true);
    await limiter.reset("k");
    expect(redis.store.has("rl:k")).toBe(false);
    expect((await limiter.consume("k", 1, 60_000)).allowed).toBe(true);
  });

  it("falls back to memory on Redis errors, warns once per outage, and recovers", async () => {
    const { redis, limiter, warn, fallback } = setup();
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      redis.failing = true;
      const during = [];
      for (let i = 0; i < 3; i += 1) during.push(await limiter.consume("k", 2, 60_000));
      // Never throws; the memory limiter enforces the limit meanwhile.
      expect(during.map((r) => r.allowed)).toEqual([true, true, false]);
      expect(fallback.size).toBe(1);
      expect(limiter.isDegraded).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      expect((await limiter.peek("k", 2, 60_000)).allowed).toBe(false);
      await expect(limiter.reset("other")).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);

      redis.failing = false;
      expect((await limiter.consume("k", 2, 60_000)).allowed).toBe(true); // Redis has its own count
      expect(limiter.isDegraded).toBe(false);
      expect(info).toHaveBeenCalledTimes(1);

      redis.failing = true;
      await limiter.consume("k", 2, 60_000);
      expect(warn).toHaveBeenCalledTimes(2); // a new outage warns again
    } finally {
      info.mockRestore();
    }
  });

  it("treats a malformed reply like a failure", async () => {
    const time = clock();
    const warn = vi.fn();
    const broken: RedisRateLimitClient = { eval: async () => "OK", del: async () => 0 };
    const limiter = new RedisRateLimiter({ client: broken, fallback: new MemoryRateLimiter({ now: time.now }), now: time.now, warn });
    expect((await limiter.consume("k", 1, 1_000)).allowed).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("creates the client lazily, once, and retries creation after a failure", async () => {
    const time = clock();
    const redis = new FakeRedis(time.now);
    let attempts = 0;
    const factory = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("cannot load ioredis");
      return redis;
    });
    const limiter = new RedisRateLimiter({ client: factory, fallback: new MemoryRateLimiter({ now: time.now }), now: time.now, warn: vi.fn() });
    expect(factory).not.toHaveBeenCalled();
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      expect((await limiter.consume("k", 5, 1_000)).allowed).toBe(true); // fallback
      expect(redis.calls).toHaveLength(0);
      await limiter.consume("k", 5, 1_000);
      await limiter.consume("k", 5, 1_000);
      expect(factory).toHaveBeenCalledTimes(2);
      expect(redis.calls).toHaveLength(2);
    } finally {
      info.mockRestore();
    }
  });

  it("serialises concurrent hits through the atomic script", async () => {
    const { limiter } = setup();
    const results = await Promise.all(Array.from({ length: 50 }, () => limiter.consume("burst", 7, 60_000)));
    expect(results.filter((r) => r.allowed)).toHaveLength(7);
  });
});

describe("retryAfterSeconds", () => {
  it("rounds up and is at least 1", () => {
    expect(retryAfterSeconds({ allowed: false, remaining: 0, resetAt: 10_500 }, 10_000)).toBe(1);
    expect(retryAfterSeconds({ allowed: false, remaining: 0, resetAt: 12_001 }, 10_000)).toBe(3);
    expect(retryAfterSeconds({ allowed: true, remaining: 3, resetAt: 10_000 }, 10_000)).toBe(1);
  });
});
