import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { BadgeCheck } from "lucide-react";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { RichText } from "@/components/RichText";
import { DeferRender } from "@/components/product/DeferRender";
import { DeliveryBox } from "@/components/product/DeliveryBox";
import { ProductBuyBox } from "@/components/product/ProductBuyBox";
import { ProductGallery } from "@/components/product/ProductGallery";
import { ProductSelectionProvider } from "@/components/product/product-context";
import { ProductStrip } from "@/components/product/ProductStrip";
import { QuestionsSection } from "@/components/product/QuestionsSection";
import { RecentlyViewed } from "@/components/product/RecentlyViewed";
import { ReviewsSection } from "@/components/product/ReviewsSection";
import { SpecsTable } from "@/components/product/SpecsTable";
import { Stars } from "@/components/product/Stars";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { getMoney } from "@/lib/currency";
import {
  getProductBySlug,
  getProductSlugs,
  getQuestions,
  getReviewSummary,
  getReviews,
  getSimilarProducts,
  type ProductDetails,
} from "@/lib/i18n-db";
import { jsonLdScript } from "@/lib/json-ld";
import { richTextToPlainText } from "@/lib/rich-text";
import { truncateDescription } from "@/lib/seo/metadata";
import { pageMetadata } from "@/lib/seo/page-metadata";
import { localizedUrl, slugPaths } from "@/lib/seo/urls";
import { breadcrumbJsonLd, catalogBreadcrumbs, productJsonLd } from "@/lib/seo/structured-data";
import { productForRoute } from "./product-route";

type Props = {
  params: Promise<{ locale: string; slug: string }>;
};

/**
 * ISR: nothing is prerendered at build time; each product page is rendered on its first
 * request and cached for 5 minutes (admin changes revalidate it at once through
 * revalidateStorefront). The server tree reads no cookies, headers or session: the
 * signed-in parts (cart, favorites, review votes, the login dialog) are client-side.
 */
export const revalidate = 300;

export function generateStaticParams(): { slug: string }[] {
  return [];
}

const KEY_SPECS = 5;
/** Images offered to Open Graph / Twitter. */
const SOCIAL_IMAGES = 4;

/** Plain-text summary for meta / JSON-LD: the short description, else the description without Markdown. */
function summaryOf(product: ProductDetails): string | undefined {
  return truncateDescription(product.shortDescription?.trim() || richTextToPlainText(product.description));
}

/** The product page in this locale: /p/{the locale's slug, or the English one when the product has no row here}. */
const productPath = (product: ProductDetails) => `/p/${encodeURIComponent(product.slug)}`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const product = await getProductBySlug(locale, slug);
  if (!product) return {};
  const slugs = await getProductSlugs(product.id);
  return pageMetadata({
    locale,
    path: productPath(product),
    paths: slugPaths("/p", slugs),
    // Meta title (seeded ones start with the brand) or "Brand Name"; the layout's "%s | {storeName}" template adds the
    // locale's store name (admin Settings) — meta titles never contain it. The admin SEO previews show the same.
    title: product.metaTitle || (product.brand ? `${product.brand.name} ${product.name}` : product.name),
    description: truncateDescription(product.metaDescription) ?? summaryOf(product),
    robots: "index",
    images: product.images.slice(0, SOCIAL_IMAGES).map((url) => ({ url, alt: product.imageAlts[url] ?? product.name })),
  });
}

/**
 * Product page (marketplace layout): gallery on the left, sticky buy box on
 * the right; description, specifications, reviews, Q&A, similar and recently
 * viewed products below. The second variant axis is always labelled by its
 * attribute's translated name.
 *
 * URLs, redirects and 404s: see productForRoute (./product-route.ts), which the
 * segment layout runs first so they keep their status codes despite loading.tsx.
 */
export default async function ProductPage({ params }: Props) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const product = await productForRoute(locale, slug);

  const [summary, reviews, questions, similar, t, format, money] = await Promise.all([
    getReviewSummary(product.id),
    getReviews(product.id, { pageSize: 5 }),
    getQuestions(product.id),
    getSimilarProducts(locale, product.id, product.categoryId),
    getTranslations(),
    getFormatter(),
    getMoney(locale),
  ]);
  const isClothing = product.attributes.some((group) => group.key === "size") && product.variants.some((variant) => variant.size !== null);
  const textLang = product.textLocale !== locale ? product.textLocale : undefined;
  const hasDescription = product.description.trim() !== "";

  const productUrl = localizedUrl(locale, productPath(product));
  const productLd = productJsonLd({
    url: productUrl,
    name: product.name,
    description: summaryOf(product),
    images: product.images,
    sku: product.sku,
    brandName: product.brand?.name,
    categoryName: product.category.name || undefined,
    // The offer is what this locale's page shows: the USD price converted to the display currency.
    price: money.fromUsd(product.price),
    currency: money.currency.code,
    inStock: product.inStock,
    sellerName: product.seller.name || undefined,
    rating: product.rating,
    reviewsCount: product.reviewsCount,
  });
  const breadcrumbLd = breadcrumbJsonLd(
    catalogBreadcrumbs({ locale, homeName: t("nav.home"), categories: product.breadcrumbs, current: { name: product.name, url: productUrl } }),
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-4 md:py-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(productLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(breadcrumbLd) }} />
      <Breadcrumbs items={product.breadcrumbs} />

      <ProductSelectionProvider product={product}>
        <div className="mt-4 grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="min-w-0">
            <ProductGallery title={product.name} alts={product.imageAlts} />
          </div>

          <div className="min-w-0 space-y-5 lg:sticky lg:top-28 lg:self-start">
            <ProductBuyBox isClothing={isClothing} />
            <DeliveryBox deliveryDays={product.deliveryDays} />

            <section aria-labelledby="seller-card" className="rounded-md border border-border bg-surface p-4 text-sm">
              <h2 id="seller-card" className="text-xs font-medium text-muted-foreground uppercase">
                {t("seller.title")}
              </h2>
              <div className="mt-2 flex items-center gap-3">
                <span className="relative size-12 shrink-0 overflow-hidden rounded-md border border-border bg-surface-muted">
                  {product.seller.logoUrl && <Image src={product.seller.logoUrl} alt="" fill sizes="48px" className="object-cover" />}
                </span>
                <div className="min-w-0 flex-1">
                  <Link href={`/seller/${product.seller.id}`} className="font-semibold hover:text-brand-700">
                    {product.seller.name}
                  </Link>
                  <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <Stars rating={product.seller.rating} size="sm" />
                    <span>{format.number(product.seller.rating, { maximumFractionDigits: 1 })}</span>
                    <span>· {t("seller.reviews", { count: product.seller.reviewsCount })}</span>
                    {product.seller.isVerified && (
                      <span className="inline-flex items-center gap-0.5 text-success">
                        <BadgeCheck aria-hidden="true" className="size-3.5" />
                        {t("seller.verified")}
                      </span>
                    )}
                  </p>
                </div>
              </div>
              <Link href={`/seller/${product.seller.id}`} className="mt-2 inline-block text-xs text-brand-700 hover:underline">
                {t("seller.allProducts")}
              </Link>
            </section>

            {product.attributes.length > 0 && (
              <div className="rounded-md border border-border bg-surface p-4">
                <SpecsTable title={t("product.keySpecs")} attributes={product.attributes} limit={KEY_SPECS} />
                {product.attributes.length > KEY_SPECS && (
                  <a href="#specs" className="mt-2 inline-block text-sm text-brand-700 hover:underline">
                    {t("product.allSpecs")}
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      </ProductSelectionProvider>

      <div className="mt-12 space-y-12">
        {hasDescription && (
          <section aria-labelledby="description-title">
            <h2 id="description-title" className="text-xl font-bold md:text-2xl">
              {t("product.description")}
            </h2>
            <RichText text={product.description} lang={textLang} className="mt-3 max-w-3xl space-y-3 text-sm text-foreground/90 md:text-base" />
          </section>
        )}

        <SpecsTable id="specs" title={t("product.specs")} attributes={product.attributes} />

        {/* Below the fold: rendered when scrolled near (#reviews links render it on demand). */}
        <DeferRender>
          <ReviewsSection productId={product.id} summary={summary} initial={reviews} />
        </DeferRender>
        <DeferRender>
          <QuestionsSection productId={product.id} questions={questions} />
        </DeferRender>

        {similar.length > 0 && (
          <section aria-labelledby="similar-title">
            <h2 id="similar-title" className="mb-3 text-xl font-bold md:text-2xl">
              {t("product.similar")}
            </h2>
            <ProductStrip products={similar} label={t("product.similar")} />
          </section>
        )}

        <RecentlyViewed currentProductId={product.id} />
      </div>
    </div>
  );
}
