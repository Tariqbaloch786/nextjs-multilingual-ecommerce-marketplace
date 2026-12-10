/**
 * Translation coverage of the seeded database against the seed's plan (used by
 * db:verify and by `npm run check:db-i18n -- --expect-seed`).
 *
 * The seed leaves these translations out on purpose, so the admin Translations
 * page has real "missing" work:
 *   - MISSING_TRANSLATIONS (data.ts): one product's bn row;
 *   - the store name (StoreProfile): only English is seeded (store.ts), plus the
 *     locales a NEEDS_REVIEW "store" target adds as a flagged copy (admin.ts);
 *     every other locale is missing and falls back to English.
 * and flags exactly one row per NEEDS_REVIEW target as needsReview.
 * Anything else missing or flagged is a problem.
 */
import { LOCALE_CODES, type LocaleCode } from "../../src/config/site";
import { SOURCE_LOCALE } from "../../src/lib/admin/translatable";
import { prisma } from "../../src/lib/prisma";
import { countByTypeAndLocale, describeGap, formatCoverageTable, loadTranslationCoverage, type TranslationCoverage } from "../../scripts/db-i18n-coverage";
import { scopedProductId } from "./admin";
import { MISSING_TRANSLATIONS, NEEDS_REVIEW } from "./data";

type Expect = (condition: boolean, message: string) => void;

const gapKey = (type: string, id: number, locale: LocaleCode): string => `${type} #${id} ${locale}`;

/** The (entity, locale) pairs the seed leaves untranslated on purpose, as "type #id locale". */
async function plannedMissing(): Promise<{ keys: string[]; problems: string[] }> {
  const keys: string[] = [];
  const problems: string[] = [];
  for (const plan of MISSING_TRANSLATIONS) {
    const id = await scopedProductId(plan.scope, plan.nth);
    if (id === undefined) problems.push(`planned missing translation: product ${plan.scope}#${plan.nth} does not exist`);
    else keys.push(gapKey(plan.entity, id, plan.locale));
  }
  const profile = await prisma.storeProfile.findFirst({ orderBy: { id: "asc" }, select: { id: true } });
  if (!profile) {
    problems.push("no StoreProfile row (the seed creates one with the English store name)");
  } else {
    const flagged = new Set<LocaleCode>(NEEDS_REVIEW.flatMap((target) => (target.entity === "store" ? [target.locale] : [])));
    for (const locale of LOCALE_CODES) if (locale !== SOURCE_LOCALE && !flagged.has(locale)) keys.push(gapKey("store", profile.id, locale));
  }
  return { keys: keys.sort(), problems };
}

const formatCounts = (counts: Map<string, number>): string =>
  [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, n]) => `${key}=${n}`)
    .join(", ") || "none";

/** Differences between the coverage and the seed plan (empty = exactly as seeded). */
export async function compareWithSeedPlan(coverage: TranslationCoverage): Promise<{ problems: string[]; plannedMissing: string[] }> {
  const plan = await plannedMissing();
  const problems = [...plan.problems];
  const actual = coverage.missing.map((gap) => gapKey(gap.type, gap.id, gap.locale)).sort();
  const expected = new Set(plan.keys);
  const unexpected = coverage.missing.filter((gap) => !expected.has(gapKey(gap.type, gap.id, gap.locale)));
  const absent = plan.keys.filter((key) => !actual.includes(key));
  if (unexpected.length > 0) {
    problems.push(
      `${unexpected.length} missing translation(s) the seed does not plan: ${unexpected.slice(0, 20).map(describeGap).join("; ")}${unexpected.length > 20 ? "; …" : ""}`,
    );
  }
  if (absent.length > 0) problems.push(`planned missing translation(s) not missing: ${absent.join("; ")}`);
  const plannedReview = countByTypeAndLocale(NEEDS_REVIEW.map((target) => ({ type: target.entity, id: 0, locale: target.locale, editHref: null })));
  const actualReview = countByTypeAndLocale(coverage.needsReview);
  if (formatCounts(plannedReview) !== formatCounts(actualReview)) {
    problems.push(`needs-review translations ${formatCounts(actualReview)} ≠ the seed's NEEDS_REVIEW plan ${formatCounts(plannedReview)}`);
  }
  return { problems, plannedMissing: plan.keys };
}

/** db:verify step: prints the coverage table and expects exactly the seed's planned gaps. */
export async function verifyTranslationCoverage(expect: Expect): Promise<void> {
  const coverage = await loadTranslationCoverage();
  console.log(`translation coverage (missing/needs review):\n${formatCoverageTable(coverage)}`);
  const { problems, plannedMissing } = await compareWithSeedPlan(coverage);
  for (const problem of problems) expect(false, `translations: ${problem}`);
  if (problems.length === 0) {
    console.log(`translations: ${coverage.missing.length} missing (exactly the seed's plan: ${plannedMissing.join(", ")}), ${coverage.needsReview.length} need review (NEEDS_REVIEW)`);
  }
}
