import { describe, expect, it } from "vitest";
import { formatOrderNumber, orderNumberSequence } from "@/lib/orders";

describe("order numbers", () => {
  it("format as YYYY-NNNNNN", () => {
    expect(formatOrderNumber(2026, 1)).toBe("2026-000001");
    expect(formatOrderNumber(2026, 42)).toBe("2026-000042");
    expect(formatOrderNumber(2027, 999_999)).toBe("2027-999999");
    expect(formatOrderNumber(2026, 123)).toMatch(/^\d{4}-\d{6}$/);
  });

  it("keep growing past six digits instead of wrapping", () => {
    expect(formatOrderNumber(2026, 1_000_000)).toBe("2026-1000000");
  });

  it("sort like their sequence within a year (the collision fallback relies on it)", () => {
    const numbers = [7, 120, 3, 99_999, 45].map((n) => formatOrderNumber(2026, n));
    expect([...numbers].sort()).toEqual([3, 7, 45, 120, 99_999].map((n) => formatOrderNumber(2026, n)));
  });

  it("read the sequence back for the same year only", () => {
    expect(orderNumberSequence("2026-000042", 2026)).toBe(42);
    expect(orderNumberSequence(formatOrderNumber(2026, 999_999), 2026)).toBe(999_999);
    expect(orderNumberSequence("2025-000042", 2026)).toBe(0);
    expect(orderNumberSequence("2026-", 2026)).toBe(0);
    expect(orderNumberSequence("2026-abc", 2026)).toBe(0);
    for (const n of [1, 9, 10, 4711, 123_456]) expect(orderNumberSequence(formatOrderNumber(2031, n), 2031)).toBe(n);
  });
});
