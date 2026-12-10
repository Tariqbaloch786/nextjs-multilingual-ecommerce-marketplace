/**
 * Smoke-test the seeded database through the real query layer.
 * Run: npm run db:verify   (prints counts and sample lookups, exit 1 on a problem)
 */
import { Prisma } from "@prisma/client";
import { LOCALE_CODES } from "../../src/config/site";
import {
  getBanners,
  getCategoryBySlug,
  getCategoryTree,
  getPickupPoints,
  getProductBySlug,
  getProductsByCategory,
  type CategoryNode,
} from "../../src/lib/i18n-db";
import { prisma } from "../../src/lib/prisma";
import { DEMO_ACCOUNTS } from "../../src/config/demo-accounts";
import { BANNERS, CUSTOMER_EMAIL, MISSING_TRANSLATIONS, PENDING_QUESTIONS, PENDING_REVIEWS, PRODUCT_TARGETS } from "./data";
import { verifyAdminData } from "./verify-admin";
import { verifyShopperData } from "./verify-shoppers";
import { verifyStoreData } from "./verify-store";
import { verifyTranslationCoverage } from "./verify-translations";

const problems: string[] = [];
const expect = (condition: boolean, message: string) => {
  if (!condition) problems.push(message);
};

const collectLeaves = (nodes: CategoryNode[], out: CategoryNode[] = []): CategoryNode[] => {
  for (const node of nodes) {
    if (node.children.length === 0) out.push(node);
    else collectLeaves(node.children, out);
  }
  return out;
};

async function main(): Promise<void> {
  const totalProducts = Object.values(PRODUCT_TARGETS).reduce((a, b) => a + b, 0);
  const counts = {
    categories: await prisma.category.count(),
    categoryTranslations: await prisma.categoryTranslation.count(),
    brands: await prisma.brand.count(),
    sellers: await prisma.seller.count(),
    attributes: await prisma.attribute.count(),
    attributeValues: await prisma.attributeValue.count(),
    products: await prisma.product.count(),
    productTranslations: await prisma.productTranslation.count(),
    images: await prisma.productImage.count(),
    variants: await prisma.productVariant.count(),
    variantImages: await prisma.variantImage.count(),
    productAttributes: await prisma.productAttribute.count(),
    banners: await prisma.banner.count(),
    bannerTranslations: await prisma.bannerTranslation.count(),
    pickupPoints: await prisma.pickupPoint.count(),
    users: await prisma.user.count(),
    reviews: await prisma.review.count(),
    questions: await prisma.question.count(),
  };
  console.log("counts:", counts);
  expect(counts.products === totalProducts, `expected ${totalProducts} products, got ${counts.products}`);
  // Every product has a translation per locale except the rows MISSING_TRANSLATIONS leaves out on purpose (checked in verify-store.ts).
  expect(
    counts.productTranslations === counts.products * LOCALE_CODES.length - MISSING_TRANSLATIONS.length,
    `expected ${counts.products * LOCALE_CODES.length - MISSING_TRANSLATIONS.length} product translations (${MISSING_TRANSLATIONS.length} left out on purpose), got ${counts.productTranslations}`,
  );
  expect(counts.categoryTranslations === counts.categories * LOCALE_CODES.length, "every category needs a translation per locale");
  expect(counts.bannerTranslations === counts.banners * LOCALE_CODES.length, "every banner needs a translation per locale");
  expect(counts.attributes === 10, `expected 10 attributes, got ${counts.attributes}`);

  const imageCounts = (await prisma.productImage.groupBy({ by: ["productId"], _count: { _all: true } })).map((g) => g._count._all);
  expect(Math.min(...imageCounts) >= 3 && Math.max(...imageCounts) <= 5, "products must have 3–5 images");
  const variantGroups = await prisma.productVariant.groupBy({ by: ["productId"], _count: { _all: true } });
  const variantCounts = variantGroups.map((g) => g._count._all);
  expect(Math.min(...variantCounts) >= 2 && Math.max(...variantCounts) <= 4, "products must have 2–4 variants");
  expect(variantGroups.length === counts.products, "every product needs variants");

  // Filterable attributes as requested: color, size, storage, ram.
  const filterable = (await prisma.attribute.findMany({ where: { filterable: true }, select: { key: true } })).map((a) => a.key).sort();
  expect(filterable.join(",") === ["color", "ram", "size", "storage"].join(","), `filterable attributes are ${filterable.join(",")}`);

  // Every leaf category must have at least one product, resolvable in every locale.
  let leafCount = 0;
  for (const locale of LOCALE_CODES) {
    const tree = await getCategoryTree(locale);
    expect(tree.length === 2, `${locale}: expected 2 root categories, got ${tree.length}`);
    const leaves = collectLeaves(tree);
    leafCount = leaves.length;
    for (const leaf of leaves) {
      const detail = await getCategoryBySlug(locale, leaf.slug);
      expect(detail !== null && detail.id === leaf.id, `${locale}: getCategoryBySlug(${leaf.slug}) failed`);
      const list = await getProductsByCategory(locale, leaf.id, {}, "popular", 1, 1);
      expect(list.total >= 1, `${locale}: leaf category "${leaf.name}" (${leaf.slug}) has no products`);
      if (list.items[0]) {
        const product = await getProductBySlug(locale, list.items[0].slug);
        expect(product !== null && product.id === list.items[0].id, `${locale}: getProductBySlug(${list.items[0].slug}) failed`);
      }
    }
    const roots = await Promise.all(tree.map(async (root) => `${root.name}=${(await getProductsByCategory(locale, root.id, {}, "popular", 1, 1)).total}`));
    console.log(`${locale.padEnd(5)} | ${leaves.length} leaves all stocked | ${roots.join(", ")}`);
  }

  // Products per root match the targets.
  const tree = await getCategoryTree("en");
  for (const root of tree) {
    const total = (await getProductsByCategory("en", root.id, {}, "popular", 1, 1)).total;
    expect(total === PRODUCT_TARGETS[root.slug], `${root.slug}: expected ${PRODUCT_TARGETS[root.slug]} products, got ${total}`);
  }

  // Sample product pages across locales (one clothing, one electronics with storage variants).
  const phones = await prisma.productTranslation.findFirst({ where: { locale: "en", slug: { contains: "-smartphone-" } }, select: { productId: true } });
  const dresses = await prisma.productTranslation.findFirst({ where: { locale: "en", slug: { contains: "-dress-" } }, select: { productId: true } });
  for (const id of [dresses?.productId, phones?.productId]) {
    if (!id) continue;
    for (const locale of LOCALE_CODES) {
      // A locale without a row (MISSING_TRANSLATIONS) resolves through the English slug.
      const t =
        (await prisma.productTranslation.findUnique({ where: { productId_locale: { productId: id, locale: locale.replace("-", "_") as never } } })) ??
        (await prisma.productTranslation.findUnique({ where: { productId_locale: { productId: id, locale: "en" } } }));
      const product = t ? await getProductBySlug(locale, t.slug) : null;
      expect(product !== null, `${locale}: product ${id} not resolvable`);
      if (product) {
        const axes = product.variants.map((v) => [v.color?.label, v.size?.label].filter(Boolean).join("/")).join(", ");
        console.log(`  ${locale.padEnd(5)} ${product.name} — ${product.price} | variants: ${axes} | ${product.attributes.map((a) => `${a.name}=${a.values.map((v) => v.label).join("/")}`).join("; ")}`);
      }
    }
  }

  // Filters and sorting.
  const electronics = tree.find((c) => c.slug === "electronics");
  if (electronics) {
    const cheapFirst = await getProductsByCategory("en", electronics.id, {}, "price_asc", 1, 50);
    const prices = cheapFirst.items.map((p) => p.price);
    expect(prices.every((p, i) => i === 0 || p >= prices[i - 1]), "price_asc must be sorted ascending");
    // Cross-attribute filter (AND across attributes): take a real product's storage + RAM values
    // and check the filter finds that product.
    const sample = await prisma.productAttribute.findFirst({
      where: { attribute: { key: "ram" } },
      select: { productId: true, valueId: true },
    });
    const storageOfSample = sample
      ? await prisma.productAttribute.findFirst({
          where: { productId: sample.productId, attribute: { key: "storage" } },
          select: { valueId: true },
        })
      : null;
    if (sample && storageOfSample) {
      const filtered = await getProductsByCategory(
        "en",
        electronics.id,
        { attributeValueIds: [storageOfSample.valueId, sample.valueId] },
        "popular",
        1,
        100,
      );
      expect(filtered.items.some((p) => p.id === sample.productId), "storage + RAM filter did not return the sampled product");
      console.log(`electronics + storage/RAM filter: ${filtered.total} products (includes sampled product ${sample.productId})`);
    }
    const onSale = await getProductsByCategory("en", electronics.id, { onSale: true, priceMax: 100 }, "discount", 1, 50);
    expect(onSale.items.every((p) => (p.discountPercent ?? 0) > 0 && p.price <= 100), "onSale + priceMax filter broken");
    console.log(`electronics: ${cheapFirst.total} products, cheapest ${prices[0]} → ${prices[prices.length - 1]}; on sale ≤ 100: ${onSale.total}`);
  }

  // Reviews and Q&A. Catalog reviewers write 3–12 approved reviews per product;
  // the demo shoppers add their own on top (one of them still pending).
  const demoUserIds = (await prisma.user.findMany({ where: { email: { in: DEMO_ACCOUNTS.map((a) => a.email) } }, select: { id: true } })).map((u) => u.id);
  const reviewGroups = await prisma.review.groupBy({ by: ["productId"], where: { isApproved: true }, _count: { _all: true }, _avg: { rating: true } });
  const catalogReviewGroups = await prisma.review.groupBy({ by: ["productId"], where: { isApproved: true, userId: { notIn: demoUserIds } }, _count: { _all: true } });
  const reviewCounts = catalogReviewGroups.map((g) => g._count._all);
  expect(reviewGroups.length === counts.products, "every product needs reviews");
  expect(Math.min(...reviewCounts) >= 3 && Math.max(...reviewCounts) <= 12, "products must have 3–12 catalog reviews");
  // Pending reviews: Alex's own + the admin moderation queue (PENDING_REVIEWS); details in verify-admin.ts.
  const unapprovedRows = await prisma.review.findMany({ where: { isApproved: false }, select: { user: { select: { email: true } } } });
  expect(
    unapprovedRows.length === PENDING_REVIEWS.length + 1 && unapprovedRows.filter((r) => r.user.email === CUSTOMER_EMAIL).length === 1,
    `expected ${PENDING_REVIEWS.length + 1} pending reviews (one by ${CUSTOMER_EMAIL}), found ${unapprovedRows.length}`,
  );
  const withPhotos = await prisma.review.count({ where: { photos: { not: Prisma.DbNull } } });
  const totalReviews = await prisma.review.count();
  const photoShare = withPhotos / totalReviews;
  expect(photoShare > 0.1 && photoShare < 0.3, `reviews with photos should be ~20%, got ${Math.round(photoShare * 100)}%`);
  const reviewLocales = await prisma.review.groupBy({ by: ["locale"], _count: { _all: true } });
  expect(reviewLocales.length === LOCALE_CODES.length, `reviews should span all ${LOCALE_CODES.length} locales, got ${reviewLocales.length}`);
  const products = await prisma.product.findMany({ select: { id: true, rating: true, reviewsCount: true } });
  const statsById = new Map(reviewGroups.map((g) => [g.productId, g]));
  for (const product of products) {
    const stat = statsById.get(product.id);
    const expectedRating = Math.round((stat?._avg.rating ?? 0) * 10) / 10;
    expect(product.reviewsCount === (stat?._count._all ?? 0), `product ${product.id}: reviewsCount not recomputed`);
    expect(Math.abs(Number(product.rating) - expectedRating) < 0.051, `product ${product.id}: rating ${product.rating} ≠ avg ${expectedRating}`);
  }
  const avgRating = products.reduce((sum, p) => sum + Number(p.rating), 0) / products.length;
  expect(avgRating >= 3.8 && avgRating <= 4.8, `average rating should be skewed to 4–5, got ${avgRating.toFixed(2)}`);
  const questionGroups = await prisma.question.groupBy({ by: ["productId"], _count: { _all: true } });
  expect(Math.max(0, ...questionGroups.map((g) => g._count._all)) <= 4, "products must have at most 4 questions");
  const questions = await prisma.question.count();
  const pendingQuestionCount = await prisma.question.count({ where: { isApproved: false } });
  expect(pendingQuestionCount === PENDING_QUESTIONS.length, `expected ${PENDING_QUESTIONS.length} pending questions (admin queue), got ${pendingQuestionCount}`);
  const answers = await prisma.answer.count();
  console.log(`reviews: ${totalReviews} (${Math.round(photoShare * 100)}% with photos, avg rating ${avgRating.toFixed(2)}), questions: ${questions}, answers: ${answers}`);

  // Every seller storefront (/seller/{id}) must list products.
  const sellers = await prisma.seller.findMany({ select: { id: true, _count: { select: { products: true } } } });
  for (const seller of sellers) expect(seller._count.products > 0, `seller ${seller.id} has no products`);
  console.log(`sellers: ${sellers.map((s) => s._count.products).join(" / ")} products`);

  const banners = await getBanners("ru");
  expect(banners.length === BANNERS.length, `expected ${BANNERS.length} hero banners, got ${banners.length}`);
  const points = await getPickupPoints("zh-CN");
  expect(points.length === 3, `expected 3 pickup points, got ${points.length}`);
  console.log("banner (ru):", banners[0]?.title, "|", banners[0]?.linkUrl);
  console.log("pickup (zh-CN):", points[0]?.name, "|", points[0]?.address, "|", points[0]?.hours);
  console.log(`leaf categories: ${leafCount}`);

  // Product names never repeat the brand (cards render "Brand / Name").
  const nameRows = await prisma.productTranslation.findMany({
    select: {
      locale: true,
      name: true,
      metaTitle: true,
      productId: true,
      product: { select: { brand: { select: { translations: { select: { locale: true, name: true } } } } } },
    },
  });
  let brandInName = 0;
  let brandlessMetaTitles = 0;
  for (const row of nameRows) {
    const brandNames = row.product.brand?.translations.filter((t) => t.locale === row.locale || t.locale === "en").map((t) => t.name.toLowerCase()) ?? [];
    if (brandNames.some((brand) => row.name.toLowerCase().includes(brand))) {
      brandInName += 1;
      if (brandInName <= 5) problems.push(`${row.locale}: product ${row.productId} name "${row.name}" contains its brand`);
    }
    // The SEO title carries the brand instead.
    if (brandNames.length > 0 && !brandNames.some((brand) => (row.metaTitle ?? "").toLowerCase().includes(brand))) brandlessMetaTitles += 1;
  }
  expect(brandInName === 0, `${brandInName} product names contain their brand name`);
  expect(brandlessMetaTitles === 0, `${brandlessMetaTitles} product meta titles lack the brand name`);
  console.log(`product names without brand: ${nameRows.length - brandInName}/${nameRows.length}`);

  // Demo accounts, promos, addresses, orders, cart, favorites (prisma/seed/shoppers.ts).
  await verifyShopperData(expect);

  // Seller account link, moderation queues, needsReview rows, settings (prisma/seed/admin.ts).
  await verifyAdminData(expect);

  // Currencies, store profile, strip / sidebar banners, meta texts, the missing translation (Phase 6.1).
  await verifyStoreData(expect);

  // Translation coverage (npm run check:db-i18n -- --expect-seed): exactly the gaps the seed leaves on purpose.
  await verifyTranslationCoverage(expect);

  if (problems.length > 0) {
    console.error("VERIFY FAILED:\n  " + problems.join("\n  "));
    process.exitCode = 1;
  } else {
    console.log("VERIFY OK");
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
