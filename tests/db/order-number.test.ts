import type { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { formatOrderNumber, nextOrderNumber, orderNumberSequence } from "@/lib/orders";
import { prisma } from "@/lib/prisma";

/**
 * nextOrderNumber against the real OrderSequence table, always inside a
 * transaction that is rolled back at the end, so the counters and orders of
 * the database stay untouched.
 */
class Rollback<T> extends Error {
  constructor(readonly value: T) {
    super("rollback");
  }
}

async function inRolledBackTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    await prisma.$transaction(async (tx) => {
      throw new Rollback(await run(tx));
    });
  } catch (error) {
    if (error instanceof Rollback) return error.value as T;
    throw error;
  }
  throw new Error("the transaction was not rolled back");
}

describe("nextOrderNumber", () => {
  it("numbers a new year from 000001 upwards", async () => {
    const year = 2999;
    const now = new Date(Date.UTC(year, 5, 1));
    const numbers = await inRolledBackTransaction(async (tx) => [await nextOrderNumber(tx, now), await nextOrderNumber(tx, now), await nextOrderNumber(tx, now)]);
    expect(numbers).toEqual([formatOrderNumber(year, 1), formatOrderNumber(year, 2), formatOrderNumber(year, 3)]);
    expect(await prisma.orderSequence.findUnique({ where: { year } })).toBeNull();
  });

  it("uses the UTC year of the order", async () => {
    const now = new Date("2998-12-31T23:30:00-05:00"); // already 2999 in UTC
    expect(await inRolledBackTransaction((tx) => nextOrderNumber(tx, now))).toBe(formatOrderNumber(2999, 1));
  });

  it("continues the sequence of the year", async () => {
    const year = 2026;
    const now = new Date(Date.UTC(year, 5, 1));
    const before = await prisma.orderSequence.findUnique({ where: { year } });
    const number = await inRolledBackTransaction((tx) => nextOrderNumber(tx, now));
    expect(number).toMatch(/^2026-\d{6,}$/);
    expect(orderNumberSequence(number, year)).toBeGreaterThan(before?.last ?? 0);
    expect(await prisma.order.findUnique({ where: { number }, select: { id: true } })).toBeNull();
    expect(await prisma.orderSequence.findUnique({ where: { year } })).toEqual(before);
  });

  it("skips numbers that orders inserted without the sequence already use", async () => {
    const year = 2026;
    const now = new Date(Date.UTC(year, 5, 1));
    const latest = await prisma.order.findFirst({ where: { number: { startsWith: `${year}-` } }, orderBy: { number: "desc" }, select: { number: true } });
    if (!latest) throw new Error("the demo data has no 2026 orders (npm run db:seed)");
    const highest = orderNumberSequence(latest.number, year);
    const before = await prisma.orderSequence.findUnique({ where: { year } });

    const result = await inRolledBackTransaction(async (tx) => {
      // As if the counter had been lost: the next number from it (000001) is taken.
      await tx.orderSequence.upsert({ where: { year }, create: { year, last: 0 }, update: { last: 0 } });
      const number = await nextOrderNumber(tx, now);
      const counter = await tx.orderSequence.findUniqueOrThrow({ where: { year } });
      return { number, last: counter.last };
    });
    expect(result).toEqual({ number: formatOrderNumber(year, highest + 1), last: highest + 1 });
    expect(await prisma.orderSequence.findUnique({ where: { year } })).toEqual(before);
  });
});
