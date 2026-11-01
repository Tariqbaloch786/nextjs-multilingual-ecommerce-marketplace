/**
 * db:verify checks for the admin demo data seeded by prisma/seed/admin.ts:
 * the seller account link, official answers, moderation states and queues,
 * translation rows flagged for review, image alt-text rows and the default
 * store settings.
 */
import { LOCALE_CODES } from "../../src/config/site";
import { toDbLocale } from "../../src/lib/i18n-db";
import { prisma } from "../../src/lib/prisma";
import { loadStoreSettings } from "../../src/lib/settings";
import { DEFAULT_STORE_SETTINGS, STORE_SETTING_KEYS, serializeSettingValue } from "../../src/lib/validation/settings";
import { DEMO_ACCOUNTS } from "../../src/config/demo-accounts";
import { findSellerWithMostProducts, scopedProductId } from "./admin";
import { CUSTOMER_EMAIL, NEEDS_REVIEW, PENDING_QUESTIONS, PENDING_REVIEWS, SELLER_EMAIL, type NeedsReviewTarget } from "./data";
import { loadDictionaries } from "./dictionary";

type Expect = (condition: boolean, message: string) => void;

const countBy = <T extends string>(items: readonly T[]): Map<T, number> => {
  const counts = new Map<T, number>();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  return counts;
};
const sortedJoin = (values: readonly string[]): string => [...values].sort().join(",");

export async function verifyAdminData(expect: Expect): Promise<void> {
  // --- Seller account link: seller@example.com manages the seller with the most products; nobody else is linked.
  const best = await findSellerWithMostProducts();
  const sellerUser = await prisma.user.findUnique({ where: { email: SELLER_EMAIL }, select: { id: true, role: true, sellerId: true } });
  expect(sellerUser?.role === "SELLER" && sellerUser.sellerId === best.sellerId, `${SELLER_EMAIL} must be a SELLER linked to seller ${best.sellerId}, got ${sellerUser?.role}/${sellerUser?.sellerId}`);
  const linkedUsers = await prisma.user.count({ where: { sellerId: { not: null } } });
  expect(linkedUsers === 1, `exactly one user should be linked to a seller, got ${linkedUsers}`);
  expect((await prisma.user.count({ where: { isBlocked: true } })) === 0, "no seeded user is blocked");
  const sellerName = await prisma.sellerTranslation.findFirst({ where: { sellerId: best.sellerId, locale: "en" }, select: { name: true } });
  console.log(`seller account: ${SELLER_EMAIL} → seller ${best.sellerId} "${sellerName?.name}" (${best.products} products)`);

  // --- Answers: every seeded answer is by the demo seller account and official.
  const answers = await prisma.answer.findMany({ select: { userId: true, isOfficial: true } });
  expect(answers.length > 0 && answers.every((a) => a.isOfficial && a.userId === sellerUser?.id), "every seeded answer must be official and by the seller account");

  // --- Moderation states (pending = !isApproved && moderatedAt null; hidden = !isApproved && moderatedAt set).
  const approvedReviews = await prisma.review.findMany({ where: { isApproved: true }, select: { createdAt: true, moderatedAt: true } });
  expect(approvedReviews.every((r) => r.moderatedAt !== null && r.moderatedAt.getTime() >= r.createdAt.getTime()), "approved reviews need moderatedAt ≥ createdAt");
  const approvedQuestions = await prisma.question.findMany({ where: { isApproved: true }, select: { createdAt: true, moderatedAt: true } });
  expect(approvedQuestions.every((q) => q.moderatedAt !== null && q.moderatedAt.getTime() >= q.createdAt.getTime()), "approved questions need moderatedAt ≥ createdAt");
  expect((await prisma.review.count({ where: { isApproved: false, moderatedAt: { not: null } } })) === 0, "no review is seeded as hidden");
  expect((await prisma.question.count({ where: { isApproved: false, moderatedAt: { not: null } } })) === 0, "no question is seeded as hidden");

  const demoEmails = new Set<string>(DEMO_ACCOUNTS.map((a) => a.email));
  const linkedProductIds = new Set((await prisma.product.findMany({ where: { sellerId: best.sellerId }, select: { id: true } })).map((p) => p.id));
  const inScope = (scope: "linked" | "other", productId: number) => (scope === "linked") === linkedProductIds.has(productId);
  // Category keys equal the composed English slugs ("clothing-women-dresses"), so a product is in the
  // subtree of key K when its category or an ancestor has the English slug K.
  const categories = await prisma.category.findMany({ select: { id: true, parentId: true, translations: { where: { locale: "en" }, select: { slug: true } } } });
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const productCategory = new Map((await prisma.product.findMany({ select: { id: true, categoryId: true } })).map((p) => [p.id, p.categoryId]));
  const inCategory = (productId: number, key: string): boolean => {
    for (let current = categoryById.get(productCategory.get(productId) ?? -1); current; current = current.parentId ? categoryById.get(current.parentId) : undefined) {
      if (current.translations[0]?.slug === key) return true;
    }
    return false;
  };
  const dicts = loadDictionaries();

  const pendingReviews = await prisma.review.findMany({
    where: { isApproved: false },
    select: { id: true, productId: true, userId: true, locale: true, rating: true, text: true, photos: true, moderatedAt: true, user: { select: { email: true } } },
  });
  const catalogPending = pendingReviews.filter((r) => !demoEmails.has(r.user.email ?? ""));
  const shopperPending = pendingReviews.filter((r) => demoEmails.has(r.user.email ?? ""));
  expect(pendingReviews.length === PENDING_REVIEWS.length + 1, `expected ${PENDING_REVIEWS.length + 1} pending reviews, got ${pendingReviews.length}`);
  expect(shopperPending.length === 1 && shopperPending[0].user.email === CUSTOMER_EMAIL, `exactly one pending review by a demo shopper (${CUSTOMER_EMAIL}) expected`);
  expect(catalogPending.length === PENDING_REVIEWS.length, `expected ${PENDING_REVIEWS.length} pending catalog reviews, got ${catalogPending.length}`);
  expect(sortedJoin(catalogPending.map((r) => r.locale)) === sortedJoin(PENDING_REVIEWS.map((p) => toDbLocale(p.locale))), "pending review locales differ from PENDING_REVIEWS");
  for (const plan of PENDING_REVIEWS) {
    const text = dicts[plan.locale].reviews[plan.kind][plan.textIndex];
    const match = catalogPending.find(
      (r) => r.locale === toDbLocale(plan.locale) && inScope(plan.scope, r.productId) && inCategory(r.productId, plan.category) && r.text === text,
    );
    expect(match !== undefined, `pending ${plan.locale} ${plan.kind} review on a ${plan.scope} ${plan.category} product missing`);
    if (match) {
      const duplicates = await prisma.review.count({ where: { productId: match.productId, userId: match.userId } });
      expect(duplicates === 1, `pending review ${match.id}: its author already reviewed product ${match.productId}`);
      expect(match.rating === (plan.kind === "negative" ? 2 : 3), `pending review ${match.id}: rating ${match.rating}`);
      expect(Array.isArray(match.photos) === (plan.kind === "negative"), `pending review ${match.id}: photos`);
    }
  }
  const linkedPendingReviews = pendingReviews.filter((r) => linkedProductIds.has(r.productId)).length;
  expect(linkedPendingReviews >= 1, "the seller's moderation queue must have a pending review");

  const pendingQuestions = await prisma.question.findMany({
    where: { isApproved: false },
    select: { productId: true, locale: true, text: true, moderatedAt: true, _count: { select: { answers: true } } },
  });
  expect(pendingQuestions.length === PENDING_QUESTIONS.length, `expected ${PENDING_QUESTIONS.length} pending questions, got ${pendingQuestions.length}`);
  expect(pendingQuestions.every((q) => q._count.answers === 0), "pending questions must be unanswered");
  expect(sortedJoin(pendingQuestions.map((q) => q.locale)) === sortedJoin(PENDING_QUESTIONS.map((p) => toDbLocale(p.locale))), "pending question locales differ from PENDING_QUESTIONS");
  for (const plan of PENDING_QUESTIONS) {
    const text = dicts[plan.locale].reviews.questions[plan.textIndex];
    expect(
      pendingQuestions.some((q) => q.locale === toDbLocale(plan.locale) && inScope(plan.scope, q.productId) && inCategory(q.productId, plan.category) && q.text === text),
      `pending ${plan.locale} question on a ${plan.scope} ${plan.category} product missing`,
    );
  }
  console.log(
    `moderation: ${pendingReviews.length} pending reviews (${linkedPendingReviews} on the seller's products), ` +
      `${pendingQuestions.length} pending questions (${pendingQuestions.filter((q) => linkedProductIds.has(q.productId)).length} on the seller's products), ` +
      `${answers.length} official answers`,
  );

  // --- needsReview flags: exactly the planned rows, never English.
  const flagged = {
    product: await prisma.productTranslation.findMany({ where: { needsReview: true }, select: { locale: true, productId: true } }),
    productImage: await prisma.productImageTranslation.findMany({ where: { needsReview: true }, select: { locale: true, imageId: true } }),
    category: await prisma.categoryTranslation.findMany({ where: { needsReview: true }, select: { locale: true } }),
    brand: await prisma.brandTranslation.findMany({ where: { needsReview: true }, select: { locale: true } }),
    seller: await prisma.sellerTranslation.findMany({ where: { needsReview: true }, select: { locale: true } }),
    attribute: await prisma.attributeTranslation.findMany({ where: { needsReview: true }, select: { locale: true } }),
    attributeValue: await prisma.attributeValueTranslation.findMany({ where: { needsReview: true }, select: { locale: true } }),
    banner: await prisma.bannerTranslation.findMany({ where: { needsReview: true }, select: { locale: true } }),
    pickupPoint: await prisma.pickupPointTranslation.findMany({ where: { needsReview: true }, select: { locale: true } }),
    store: await prisma.storeProfileTranslation.findMany({ where: { needsReview: true }, select: { locale: true } }),
  } satisfies Record<NeedsReviewTarget["entity"], { locale: string }[]>;
  const planned = countBy(NEEDS_REVIEW.map((t) => `${t.entity}:${toDbLocale(t.locale)}`));
  const actual = countBy(Object.entries(flagged).flatMap(([entity, rows]) => rows.map((row) => `${entity}:${row.locale}`)));
  expect(sortedJoin([...planned].map(([k, v]) => `${k}=${v}`)) === sortedJoin([...actual].map(([k, v]) => `${k}=${v}`)), `needsReview rows ${sortedJoin([...actual].map(([k, v]) => `${k}=${v}`))} ≠ plan`);
  expect(![...actual.keys()].some((key) => key.endsWith(":en")), "English rows must never be flagged for review");
  const total = [...actual.values()].reduce((a, b) => a + b, 0);
  expect(total === NEEDS_REVIEW.length, `expected ${NEEDS_REVIEW.length} needsReview rows, got ${total}`);
  for (const target of NEEDS_REVIEW) {
    if (target.entity === "product") {
      const expectedId = await scopedProductId(target.scope, target.nth);
      const row = flagged.product.find((r) => r.locale === toDbLocale(target.locale) && r.productId === expectedId);
      expect(row !== undefined && inScope(target.scope, row.productId), `needsReview product row (${target.scope}#${target.nth}, ${target.locale}) is on the wrong product`);
    }
  }
  expect(total > 10, `the Translations page needs more than the Phase 6 set of flagged rows, got ${total}`);

  // --- Image alt-text rows: one image, every locale, only the planned one flagged.
  const altRows = await prisma.productImageTranslation.findMany({ select: { imageId: true, locale: true, altText: true, image: { select: { productId: true } } } });
  const imageIds = new Set(altRows.map((r) => r.imageId));
  const imagePlans = NEEDS_REVIEW.filter((t) => t.entity === "productImage").length;
  expect(imageIds.size === imagePlans && altRows.length === imagePlans * LOCALE_CODES.length, `expected alt rows for ${imagePlans} image(s) in ${LOCALE_CODES.length} locales, got ${altRows.length}`);
  expect(altRows.every((r) => r.altText.trim().length > 0), "alt texts must not be empty");
  for (const target of NEEDS_REVIEW) {
    if (target.entity !== "productImage") continue;
    expect(altRows.some((r) => inScope(target.scope, r.image.productId)), `alt rows must be on a ${target.scope} product`);
  }
  console.log(`needsReview: ${[...actual].map(([k, v]) => `${k}${v > 1 ? `×${v}` : ""}`).join(", ")}; alt rows: ${altRows.length}`);

  // --- Settings: one row per key with the default value.
  const settingRows = await prisma.setting.findMany();
  expect(sortedJoin(settingRows.map((r) => r.key)) === sortedJoin(STORE_SETTING_KEYS), `settings rows ${sortedJoin(settingRows.map((r) => r.key))}`);
  for (const key of STORE_SETTING_KEYS) {
    const row = settingRows.find((r) => r.key === key);
    expect(row?.value === serializeSettingValue(key, DEFAULT_STORE_SETTINGS[key]), `setting ${key} = ${row?.value}`);
  }
  const settings = await loadStoreSettings();
  expect(JSON.stringify(settings) === JSON.stringify(DEFAULT_STORE_SETTINGS), `loadStoreSettings ${JSON.stringify(settings)}`);
  console.log(`settings: ${JSON.stringify(settings)}`);
}
