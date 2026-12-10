import { test as teardown } from "@playwright/test";
import { removeShoppers } from "./support/cleanup";
import { prisma } from "./support/db";
import { runId } from "./support/env";

/** Runs after every project: removes the shopper accounts and orders of this run (see support/cleanup.ts). */
teardown("remove the accounts and orders the suite created", async () => {
  try {
    const removed = await removeShoppers(runId());
    console.log(`e2e cleanup: ${removed.users} account(s), ${removed.orders} order(s) removed`);
  } finally {
    await prisma.$disconnect();
  }
});
