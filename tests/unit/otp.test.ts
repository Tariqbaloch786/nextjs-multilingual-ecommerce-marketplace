import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// generateOtpCode draws from node:crypto's randomInt; let one test pin the draw.
const forcedDraw = vi.hoisted(() => ({ value: null as number | null }));
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, randomInt: (min: number, max: number) => forcedDraw.value ?? actual.randomInt(min, max) };
});

import { resolveAuthSecret } from "@/auth.config";
import { generateOtpCode, hashOtpCode, OTP_CODE_LENGTH, OTP_MAX_ATTEMPTS, OTP_RESEND_COOLDOWN_SEC, OTP_TTL_SEC, otpDigestsEqual } from "@/lib/auth/otp";

afterEach(() => {
  forcedDraw.value = null;
  vi.unstubAllEnvs();
});

describe("one-time code hashing", () => {
  const salt = "0123456789abcdef0123456789abcdef";

  it("is HMAC-SHA256(secret, salt + code) in hex", () => {
    const secret = resolveAuthSecret();
    expect(secret).toBeTruthy();
    const expected = createHmac("sha256", secret as string).update(`${salt}123456`).digest("hex");
    expect(hashOtpCode("123456", salt)).toBe(expected);
    expect(hashOtpCode("123456", salt)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("never contains the code and depends on the salt, the code and the secret", () => {
    const hash = hashOtpCode("424242", salt);
    expect(hash).not.toContain("424242");
    expect(hashOtpCode("424242", "ffffffffffffffffffffffffffffffff")).not.toBe(hash);
    expect(hashOtpCode("424243", salt)).not.toBe(hash);
    vi.stubEnv("AUTH_SECRET", "another-secret-for-this-test-only");
    expect(hashOtpCode("424242", salt)).not.toBe(hash);
  });

  it("refuses to hash without a secret in production", () => {
    vi.stubEnv("AUTH_SECRET", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(() => hashOtpCode("123456", salt)).toThrow(/AUTH_SECRET/);
  });

  it("compares digests in constant time, only equal non-empty hex", () => {
    const hash = hashOtpCode("111111", salt);
    expect(otpDigestsEqual(hash, hashOtpCode("111111", salt))).toBe(true);
    expect(otpDigestsEqual(hash, hashOtpCode("111112", salt))).toBe(false);
    expect(otpDigestsEqual(hash, hash.slice(0, 62))).toBe(false);
    expect(otpDigestsEqual("", "")).toBe(false);
  });
});

describe("one-time code generation", () => {
  it("draws six digits", () => {
    expect(OTP_CODE_LENGTH).toBe(6);
    const codes = Array.from({ length: 500 }, () => generateOtpCode());
    for (const code of codes) expect(code).toMatch(/^\d{6}$/);
    expect(new Set(codes).size).toBeGreaterThan(450);
  });

  it("keeps leading zeros", () => {
    forcedDraw.value = 42;
    expect(generateOtpCode()).toBe("000042");
    forcedDraw.value = 0;
    expect(generateOtpCode()).toBe("000000");
    forcedDraw.value = 999_999;
    expect(generateOtpCode()).toBe("999999");
  });

  it("uses the documented limits", () => {
    expect(OTP_TTL_SEC).toBe(300);
    expect(OTP_MAX_ATTEMPTS).toBe(5);
    expect(OTP_RESEND_COOLDOWN_SEC).toBe(60);
  });
});
