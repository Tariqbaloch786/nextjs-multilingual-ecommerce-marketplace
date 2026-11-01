import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { BadgeCheck } from "lucide-react";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { RichText } from "@/components/RichText";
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
import { LOCALE_CODES } from "@/config/site";
import { Link, redirect } from "@/i18n/navigation";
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

type Props = {
  params: Promise<{ locale: string; slug: string }>;
};

export const dynamic = "force-dynamic";

const KEY_SPECS = 5;
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
/** `/p/{id}`: banner links and the admin's "View on store" use the numeric product id. */
const PRODUCT_ID = /^\d{1,10}$/;
const META_DESCRIPTION_MAX = 300;

/** Plain-text summary for meta / JSON-LD: the short description, else the description without Markdown. */
function summaryOf(product: ProductDetails): string | undefined {
  const text = product.shortDescription?.trim() || richTextToPlainText(product.description).replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  return text.length > META_DESCRIPTION_MAX ? `${text.slice(0, META_DESCRIPTION_MAX - 1).trimEnd()}…` : text;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const product = await getProductBySlug(locale, slug);
  if (!product) return {};
  const slugs = await getProductSlugs(product.id);
  const languages: Record<string, string> = {};
  for (const code of LOCALE_CODES) {
    const localizedSlug = slugs[code];
    if (localizedSlug) languages[code] = `/${code}/p/${localizedSlug}`;
  }
  if (slugs.en) languages["x-default"] = `/en/p/${slugs.en}`;
  const summary = summaryOf(product);
  return {
    // Meta title (seeded ones start with the brand) or "Brand Name"; the layout's "%s | {storeName}" template adds the
    // locale's store name (admin Settings) — meta titles never contain it. The admin SEO previews show the same.
    title: product.metaTitle || (product.brand ? `${product.brand.name} ${product.name}` : product.name),
    description: product.metaDescription ?? summary,
    alternates: { canonical: `/${locale}/p/${product.slug}`, languages },
    openGraph: { title: product.name, description: summary, images: product.images.slice(0, 1) },
  };
}

/**
 * Product page (Wildberries layout): gallery on the left, sticky buy box on
 * the right; description, specifications, reviews, Q&A, similar and recently
 * viewed products below. The second variant axis is always labelled by its
 * attribute's translated name.
 *
 * URLs: `/p/{slug}` with the slug of the current locale. A product without a row
 * in the locale renders its English text at its English slug; a known slug that
 * is not the locale's own (the English one, or another letter case) redirects to
 * it, and `/p/{id}` redirects (307) to the product's slug — to the English page
 * when another product owns that English slug in this locale. Inactive products 404.
 */
export default async function ProductPage({ params }: Props) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const product = await getProductBySlug(locale, slug);
  if (!product) {
    if (PRODUCT_ID.test(slug)) {
      const slugs = await getProductSlugs(Number(slug), { activeOnly: true });
      const own = slugs[locale];
      if (own) redirect({ href: `/p/${own}`, locale });
      // Left out: another product owns the English slug in this locale, so only the English page shows this one.
      const english = slugs[routing.defaultLocale];
      if (english) redirect({ href: `/p/${english}`, locale: routing.defaultLocale });
    }
    notFound();
  }
  if (product.slug !== slug) redirect({ href: `/p/${product.slug}`, locale });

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

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    image: product.images,
    description: summaryOf(product),
    sku: product.sku,
    brand: product.brand ? { "@type": "Brand", name: product.brand.name } : undefined,
    // The offer is what this locale's page shows: the USD price converted to the display currency.
    offers: {
      "@type": "Offer",
      url: `${SITE_URL}/${locale}/p/${product.slug}`,
      priceCurrency: money.currency.code,
      price: money.fromUsd(product.price),
      availability: product.inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@type": "Organization", name: product.seller.name },
    },
    aggregateRating:
      product.reviewsCount > 0
        ? { "@type": "AggregateRating", ratingValue: product.rating, reviewCount: product.reviewsCount, bestRating: 5, worstRating: 1 }
        : undefined,
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-4 md:py-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      <Breadcrumbs items={product.breadcrumbs} />

      <ProductSelectionProvider product={product}>
        <div className="mt-4 grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="min-w-0">
            <ProductGallery title={product.name} alts={product.imageAlts} />
          </div>

          <div className="min-w-0 space-y-5 lg:sticky lg:top-24 lg:self-start">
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

        <div className="scroll-mt-24">
          <SpecsTable id="specs" title={t("product.specs")} attributes={product.attributes} />
        </div>

        <ReviewsSection productId={product.id} summary={summary} initial={reviews} />
        <QuestionsSection productId={product.id} questions={questions} />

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
