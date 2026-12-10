/**
 * npm run check:db-i18n [-- --expect-seed]
 *
 * Prints, per translatable entity type and per locale, how many database
 * entities have a missing translation and how many await review (the rules of
 * the admin Translations page; see scripts/db-i18n-coverage.ts). Read-only.
 *
 * Exit code:
 *   default        1 when any translation is missing (needs-review rows alone pass: the
 *                  text exists and the storefront shows it; reviewing is editorial work);
 *   --expect-seed  0 when the gaps are exactly the ones the demo seed leaves on purpose
 *                  (prisma/seed/verify-translations.ts), 1 otherwise. db:verify runs this check.
 */
import { compareWithSeedPlan } from "../prisma/seed/verify-translations";
import { prisma } from "../src/lib/prisma";
import { describeGap, formatCoverageTable, loadTranslationCoverage } from "./db-i18n-coverage";

const LIST_LIMIT = 50;

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => arg !== "--expect-seed");
  if (unknown.length > 0) {
    console.error(`unknown argument(s): ${unknown.join(" ")}\nusage: npm run check:db-i18n [-- --expect-seed]`);
    return 2;
  }
  const expectSeed = args.includes("--expect-seed");

  const coverage = await loadTranslationCoverage();
  console.log(formatCoverageTable(coverage));
  console.log("");

  const { missing, needsReview } = coverage;
  const list = (title: string, gaps: typeof missing) => {
    if (gaps.length === 0) return;
    console.log(`${title}:`);
    for (const gap of gaps.slice(0, LIST_LIMIT)) console.log(`  ${describeGap(gap)}`);
    if (gaps.length > LIST_LIMIT) console.log(`  … and ${gaps.length - LIST_LIMIT} more`);
  };
  list("missing", missing);
  list("needs review", needsReview);
  if (missing.length > 0 || needsReview.length > 0) console.log("");

  if (expectSeed) {
    const { problems, plannedMissing } = await compareWithSeedPlan(coverage);
    if (problems.length > 0) {
      console.error(`db-i18n FAILED (--expect-seed): the translations differ from the seed's plan.\n  ${problems.join("\n  ")}`);
      return 1;
    }
    console.log(
      `db-i18n OK (--expect-seed): ${missing.length} missing translation(s), exactly the ones the seed leaves out on purpose (${plannedMissing.join(", ")}); ` +
        `${needsReview.length} need review, as planned.`,
    );
    return 0;
  }

  if (missing.length > 0) {
    console.error(
      `db-i18n FAILED: ${missing.length} missing translation(s) — the storefront falls back to English for them. ` +
        `Translate them in the admin (Translations page). ${needsReview.length} more need review (does not fail the check).` +
        `\nOn the freshly seeded demo database this is expected: run with --expect-seed (as db:verify does) to accept exactly the planned gaps.`,
    );
    return 1;
  }
  console.log(
    needsReview.length > 0
      ? `db-i18n OK: nothing missing; ${needsReview.length} translation(s) need review (not a failure: mark them reviewed on the admin Translations page).`
      : "db-i18n OK: every translation is complete and reviewed.",
  );
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
