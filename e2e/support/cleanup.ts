import { E2E_EMAIL_DOMAIN, E2E_EMAIL_PREFIX } from "./env";
import { prisma } from "./db";

/**
 * Removes the shopper accounts of e2e runs and everything they placed, so the
 * seeded database stays the fixture:
 *   - orders: the ordered units go back to the variant stock and
 *     Product.soldCount (and a used promo code gets its use back) unless the
 *     order was cancelled, which already did that; then the order is deleted
 *     (items and events cascade) and OrderSequence is lowered to the highest
 *     remaining number of its year (removed when none is left), as after a seed;
 *   - the accounts' one-time codes, then the accounts (cart, favorites,
 *     addresses, reviews cascade).
 * Only CUSTOMER accounts named e2e-…@example.test are touched: those of the
 * given run, and leftovers of earlier runs older than `staleAfterMs`.
 * Seeded rows, the audit log and staff accounts are never deleted.
 */
export async function removeShoppers(runId: string, staleAfterMs = 2 * 60 * 60 * 1000): Promise<{ users: number; orders: number }> {
  const candidates = await prisma.user.findMany({
    where: {
      role: "CUSTOMER",
      email: { startsWith: E2E_EMAIL_PREFIX, endsWith: E2E_EMAIL_DOMAIN },
      OR: [{ email: { contains: `-${runId}-` } }, { createdAt: { lt: new Date(Date.now() - staleAfterMs) } }],
    },
    select: { id: true, email: true },
  });
  // The column compares case- and accent-insensitively; keep exactly the suite's own addresses.
  const users = candidates.filter((user) => user.email !== null && /^e2e-[a-z0-9]+-[a-z0-9-]+@example\.test$/.test(user.email));
  if (users.length === 0) return { users: 0, orders: 0 };
  const userIds = users.map((user) => user.id);
  const emails = users.map((user) => user.email as string);

  const orders = await prisma.order.findMany({
    where: { userId: { in: userIds } },
    select: { id: true, number: true, status: true, promoId: true, items: { select: { productId: true, variantId: true, quantity: true } } },
  });

  await prisma.$transaction(
    async (tx) => {
      for (const order of orders) {
        if (order.status === "CANCELLED") continue;
        for (const item of order.items) {
          if (item.quantity <= 0) continue;
          if (item.variantId !== null) await tx.$executeRaw`UPDATE \`ProductVariant\` SET stock = stock + ${item.quantity} WHERE id = ${item.variantId}`;
          await tx.$executeRaw`UPDATE \`Product\` SET soldCount = GREATEST(soldCount - ${item.quantity}, 0) WHERE id = ${item.productId}`;
        }
        if (order.promoId !== null) await tx.$executeRaw`UPDATE \`Promo\` SET usedCount = GREATEST(usedCount - 1, 0) WHERE id = ${order.promoId}`;
      }
      if (orders.length > 0) await tx.order.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } });

      const years = new Set(orders.map((order) => Number.parseInt(order.number.slice(0, 4), 10)).filter(Number.isFinite));
      for (const year of years) {
        const latest = await tx.order.findFirst({ where: { number: { startsWith: `${year}-` } }, orderBy: { number: "desc" }, select: { number: true } });
        const highest = latest ? Number.parseInt(latest.number.slice(`${year}-`.length), 10) || 0 : 0;
        if (highest === 0) await tx.orderSequence.deleteMany({ where: { year } });
        else await tx.orderSequence.updateMany({ where: { year, last: { gt: highest } }, data: { last: highest } });
      }

      await tx.otpCode.deleteMany({ where: { identifier: { in: emails } } });
      await tx.user.deleteMany({ where: { id: { in: userIds } } });
    },
    { timeout: 60_000 },
  );
  return { users: users.length, orders: orders.length };
}
