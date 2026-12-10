import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CategoryTiles } from "@/components/home/CategoryTiles";
import { HeroCarousel } from "@/components/home/HeroCarousel";
import { SectionHeader } from "@/components/home/SectionHeader";
import { DeferRender } from "@/components/product/DeferRender";
import { StripBanner } from "@/components/home/StripBanner";
import { ProductGrid } from "@/components/product/ProductGrid";
import { RecommendedFeed } from "@/components/product/RecommendedFeed";
import { getLocaleConfig } from "@/config/site";
import { routing } from "@/i18n/routing";
import { getBanners, getCategoryTree, listProducts } from "@/lib/i18n-db";
import { homeMetadata } from "@/lib/seo/page-metadata";

type Props = {
  params: Promise<{ locale: string }>;
};

/** Prerendered per locale; catalog data refreshes every 5 minutes. */
export const revalidate = 300;

const SECTION_SIZE = 12;
const FEED_PAGE_SIZE = 20;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  return homeMetadata(locale);
}

export default async function HomePage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  setRequestLocale(locale);

  const t = await getTranslations("home");
  const { dir } = getLocaleConfig(locale);

  // Banners honour isActive and the startsAt / endsAt window at render time (ISR: within 5 minutes,
  // immediately after an admin change through revalidateStorefront({ banners: true })).
  const [banners, stripBanners, tree, bestsellers, newArrivals, discounts, recommended] = await Promise.all([
    getBanners(locale, "hero"),
    getBanners(locale, "strip"),
    getCategoryTree(locale),
    listProducts(locale, { sort: "popular", pageSize: SECTION_SIZE }),
    listProducts(locale, { sort: "newest", pageSize: SECTION_SIZE }),
    listProducts(locale, { sort: "discount", filters: { onSale: true }, pageSize: SECTION_SIZE }),
    listProducts(locale, { sort: "rating", pageSize: FEED_PAGE_SIZE }),
  ]);
  const secondLevel = tree.flatMap((root) => root.children);

  const sections = [
    { id: "home-bestsellers", title: t("bestsellers"), list: bestsellers, href: "/search?sort=popular" },
    { id: "home-new", title: t("newArrivals"), list: newArrivals, href: "/search?sort=newest" },
    { id: "home-discounts", title: t("bigDiscounts"), list: discounts, href: "/search?sort=discount" },
  ];

  return (
    <>
      {/* Slim promo strip directly under the header (home page only). */}
      <StripBanner banners={stripBanners} dir={dir} />
      <div className="mx-auto max-w-7xl space-y-10 px-4 py-4 md:py-6">
        <HeroCarousel banners={banners} dir={dir} />

        <section aria-labelledby="home-categories">
          <SectionHeader id="home-categories" title={t("categories")} />
          <CategoryTiles categories={secondLevel} label={t("categories")} />
        </section>

        {sections.map((section) => (
          <section key={section.id} aria-labelledby={section.id}>
            <SectionHeader id={section.id} title={section.title} seeAllHref={section.href} seeAllLabel={t("seeAll")} />
            {/* Below the hero and the tiles: rendered (and its images fetched) when scrolled near. The first
                grid starts near the first screen on phones, so only its first row has images in the HTML. */}
            <DeferRender estimate="grid">
              <ProductGrid products={section.list.items} deferImagesFrom={2} />
            </DeferRender>
          </section>
        ))}

        <section aria-labelledby="home-recommended">
          <SectionHeader id="home-recommended" title={t("recommended")} />
          <DeferRender estimate="grid">
            <RecommendedFeed locale={locale} initial={recommended} />
          </DeferRender>
        </section>
      </div>
    </>
  );
}
