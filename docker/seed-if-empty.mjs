// Demo seed for `docker compose --profile demo up` (service "seed"): runs `npm run db:seed` only
// when the database has no categories yet, so starting the stack again never wipes data.
// To wipe and re-seed on purpose: docker compose run --rm seed npm run db:seed
import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
let categories;
try {
  categories = await prisma.category.count();
} finally {
  await prisma.$disconnect();
}

if (categories > 0) {
  console.log(`[seed] the database already has ${categories} categories; skipping the demo seed`);
  process.exit(0);
}

console.log("[seed] empty database: inserting the demo data");
const result = spawnSync("npm", ["run", "db:seed"], { stdio: "inherit" });
process.exit(result.status ?? 1);
