import { randomBytes } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  hashOtpCode,
  issueOtp,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_PER_IDENTIFIER_PER_HOUR,
  OTP_RESEND_COOLDOWN_SEC,
  OTP_TTL_SEC,
  OtpIdentifierConflictError,
  resolveOtpUser,
  verifyOtp,
} from "@/lib/auth/otp";
import type { Identifier } from "@/lib/identifier";
import { prisma } from "@/lib/prisma";

/**
 * One-time codes against the real OtpCode table. Every test uses its own
 * identifier (vitest-otp-…@example.test) and passes `ip: null`, so the per-IP
 * limits stay out of it; the rows and users it creates are deleted afterwards.
 * Times are passed explicitly (`now`) instead of waiting.
 */
const RUN = randomBytes(4).toString("hex");
let counter = 0;
const created: string[] = [];

function freshEmail(): Identifier {
  const value = `vitest-otp-${RUN}-${++counter}@example.test`;
  created.push(value);
  return { kind: "email", value };
}

const at = (base: Date, seconds: number) => new Date(base.getTime() + seconds * 1000);

async function issued(identifier: Identifier, now: Date) {
  const result = await issueOtp({ identifier, ip: null, now });
  if (!result.ok) throw new Error(`issueOtp was rate limited (${result.retryAfterSec} s)`);
  return result;
}

const wrongCode = (code: string) => (code === "111111" ? "222222" : "111111");

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await prisma.otpCode.deleteMany({ where: { identifier: { in: created } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: `vitest-otp-${RUN}-` } } });
});

describe("issueOtp", () => {
  it("stores only a salted HMAC of the code, valid for five minutes", async () => {
    const identifier = freshEmail();
    const now = new Date();
    const result = await issued(identifier, now);
    expect(result.code).toMatch(/^\d{6}$/);
    expect(result.expiresAt.getTime()).toBe(now.getTime() + OTP_TTL_SEC * 1000);

    const row = await prisma.otpCode.findUniqueOrThrow({ where: { id: result.id } });
    expect(row.identifier).toBe(identifier.value);
    expect(row.channel).toBe("EMAIL");
    expect(row.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(row.codeHash).not.toContain(result.code);
    expect(row.codeHash).toBe(hashOtpCode(result.code, row.salt));
    expect(row.attempts).toBe(0);
    expect(row.consumedAt).toBeNull();
    expect(row.ip).toBeNull();
  });

  it("waits 60 seconds between codes and invalidates the older one", async () => {
    const identifier = freshEmail();
    const t0 = new Date();
    const first = await issued(identifier, t0);

    const tooSoon = await issueOtp({ identifier, ip: null, now: at(t0, 20) });
    expect(tooSoon).toEqual({ ok: false, error: "rate_limited", retryAfterSec: OTP_RESEND_COOLDOWN_SEC - 20 });

    const second = await issued(identifier, at(t0, OTP_RESEND_COOLDOWN_SEC + 1));
    const old = await prisma.otpCode.findUniqueOrThrow({ where: { id: first.id } });
    expect(old.expiresAt.getTime()).toBeLessThanOrEqual(at(t0, OTP_RESEND_COOLDOWN_SEC + 1).getTime());

    // Only the newest code signs in.
    const checkAt = at(t0, OTP_RESEND_COOLDOWN_SEC + 2);
    if (first.code !== second.code) {
      expect(await verifyOtp({ identifier: identifier.value, code: first.code, ip: null, now: checkAt })).toEqual({ ok: false, error: "invalid_code" });
    }
    expect(await verifyOtp({ identifier: identifier.value, code: second.code, ip: null, now: checkAt })).toEqual({ ok: true, bypass: false });
  });

  it(`allows ${OTP_MAX_PER_IDENTIFIER_PER_HOUR} codes per hour per identifier`, async () => {
    const identifier = freshEmail();
    const t0 = new Date();
    const step = OTP_RESEND_COOLDOWN_SEC + 1;
    for (let i = 0; i < OTP_MAX_PER_IDENTIFIER_PER_HOUR; i++) await issued(identifier, at(t0, i * step));
    const sixth = await issueOtp({ identifier, ip: null, now: at(t0, OTP_MAX_PER_IDENTIFIER_PER_HOUR * step) });
    expect(sixth).toEqual({ ok: false, error: "rate_limited", retryAfterSec: 3600 - OTP_MAX_PER_IDENTIFIER_PER_HOUR * step });
    // An hour after the first one, the window has room again.
    const later = await issueOtp({ identifier, ip: null, now: at(t0, 3601) });
    expect(later.ok).toBe(true);
  });

  it("refuses identifiers that are not in normal form", async () => {
    await expect(issueOtp({ identifier: { kind: "email", value: " Someone@Example.test" }, ip: null })).rejects.toThrow(TypeError);
    await expect(issueOtp({ identifier: { kind: "phone", value: "0151 2345678" }, ip: null })).rejects.toThrow(TypeError);
  });
});

describe("verifyOtp", () => {
  it("accepts the right code exactly once", async () => {
    const identifier = freshEmail();
    const now = new Date();
    const { id, code } = await issued(identifier, now);
    expect(await verifyOtp({ identifier: identifier.value, code: ` ${code} `, ip: null, now: at(now, 5) })).toEqual({ ok: true, bypass: false });
    const row = await prisma.otpCode.findUniqueOrThrow({ where: { id } });
    expect(row.consumedAt).not.toBeNull();
    expect(row.attempts).toBe(1);
    expect(await verifyOtp({ identifier: identifier.value, code, ip: null, now: at(now, 6) })).toEqual({ ok: false, error: "expired" });
  });

  it("expires codes after five minutes, and tells only someone who has the code", async () => {
    const identifier = freshEmail();
    const now = new Date();
    const { code } = await issued(identifier, now);
    const late = at(now, OTP_TTL_SEC + 1);
    expect(await verifyOtp({ identifier: identifier.value, code: wrongCode(code), ip: null, now: late })).toEqual({ ok: false, error: "invalid_code" });
    expect(await verifyOtp({ identifier: identifier.value, code, ip: null, now: late })).toEqual({ ok: false, error: "expired" });
    // Still valid one second before the end.
    const fresh = freshEmail();
    const second = await issued(fresh, now);
    expect(await verifyOtp({ identifier: fresh.value, code: second.code, ip: null, now: at(now, OTP_TTL_SEC - 1) })).toEqual({ ok: true, bypass: false });
  });

  it(`locks the code after ${OTP_MAX_ATTEMPTS} wrong attempts`, async () => {
    const identifier = freshEmail();
    const now = new Date();
    const { id, code } = await issued(identifier, now);
    const wrong = wrongCode(code);
    for (let i = 1; i < OTP_MAX_ATTEMPTS; i++) {
      expect(await verifyOtp({ identifier: identifier.value, code: wrong, ip: null, now: at(now, i) })).toEqual({ ok: false, error: "invalid_code" });
    }
    expect(await verifyOtp({ identifier: identifier.value, code: wrong, ip: null, now: at(now, 10) })).toEqual({ ok: false, error: "too_many_attempts" });
    expect((await prisma.otpCode.findUniqueOrThrow({ where: { id } })).attempts).toBe(OTP_MAX_ATTEMPTS);
    // Locked: even the right code no longer works (and only it learns why).
    expect(await verifyOtp({ identifier: identifier.value, code, ip: null, now: at(now, 11) })).toEqual({ ok: false, error: "too_many_attempts" });
    expect(await verifyOtp({ identifier: identifier.value, code: wrong, ip: null, now: at(now, 12) })).toEqual({ ok: false, error: "invalid_code" });
    expect((await prisma.otpCode.findUniqueOrThrow({ where: { id } })).attempts).toBe(OTP_MAX_ATTEMPTS);
  });

  it("does not spend an attempt on malformed input or an unknown identifier", async () => {
    const identifier = freshEmail();
    const now = new Date();
    const { id } = await issued(identifier, now);
    for (const code of ["", "12345", "1234567", "12a456"]) {
      expect(await verifyOtp({ identifier: identifier.value, code, ip: null, now })).toEqual({ ok: false, error: "invalid_code" });
    }
    expect((await prisma.otpCode.findUniqueOrThrow({ where: { id } })).attempts).toBe(0);
    expect(await verifyOtp({ identifier: freshEmail().value, code: "123456", ip: null, now })).toEqual({ ok: false, error: "invalid_code" });
  });

  it("compares identifiers byte for byte, not by the database collation", async () => {
    const identifier = freshEmail();
    const now = new Date();
    const { code } = await issued(identifier, now);
    const upper = identifier.value.toUpperCase();
    expect(await verifyOtp({ identifier: upper, code, ip: null, now: at(now, 1) })).toEqual({ ok: false, error: "invalid_code" });
    expect(await verifyOtp({ identifier: identifier.value, code, ip: null, now: at(now, 2) })).toEqual({ ok: true, bypass: false });
  });

  it("accepts the development code only for the demo accounts, only in development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    // The bypass answers before any code row is read.
    expect(await verifyOtp({ identifier: "admin@example.com", code: "000000", ip: null })).toEqual({ ok: true, bypass: true });
    const identifier = freshEmail();
    const { code } = await issued(identifier, new Date());
    if (code !== "000000") {
      expect(await verifyOtp({ identifier: identifier.value, code: "000000", ip: null })).toEqual({ ok: false, error: "invalid_code" });
    }
  });
});

describe("resolveOtpUser", () => {
  it("creates the account on first sign-in and finds it afterwards", async () => {
    const identifier = freshEmail();
    const now = new Date();
    const user = await resolveOtpUser(identifier, "bn", now);
    expect(user).toMatchObject({ email: identifier.value, role: "CUSTOMER", isBlocked: false, phone: null });
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.preferredLocale).toBe("bn");
    expect(stored.emailVerified?.getTime()).toBe(now.getTime());
    expect((await resolveOtpUser(identifier, "en")).id).toBe(user.id);
  });

  it("never signs in to an account that matches only under the collation", async () => {
    // "ß" = "ss" in utf8mb4_unicode_ci: the stored address differs byte for byte.
    const local = `vitest-otp-${RUN}-${++counter}`;
    await prisma.user.create({ data: { email: `${local}-straße@example.test`, role: "CUSTOMER" } });
    await expect(resolveOtpUser({ kind: "email", value: `${local}-strasse@example.test` }, "de")).rejects.toBeInstanceOf(OtpIdentifierConflictError);
    expect(await prisma.user.count({ where: { email: { startsWith: local } } })).toBe(1);
  });
});
