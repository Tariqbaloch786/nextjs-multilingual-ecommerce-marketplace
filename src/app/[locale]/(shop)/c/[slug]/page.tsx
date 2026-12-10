import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { CatalogShell } from "@/components/catalog/CatalogShell";
import { CategoryChips } from "@/components/catalog/CategoryChips";
import { SidebarBanners } from "@/components/catalog/SidebarBanners";
import { routing } from "@/i18n/routing";
import { loadCatalogParams, resolveSort, serializeCatalogParams, toProductFilters } from "@/lib/catalog-params";
import { getBanners, getCatalogFacets, getCategoryBySlug, getCategorySlugs, listProducts } from "@/lib/i18n-db";
import { jsonLdScript } from "@/lib/json-ld";
import { truncateDescription } from "@/lib/seo/metadata";
import { pageMetadata } from "@/lib/seo/page-metadata";
import { localizedUrl, slugPaths } from "@/lib/seo/urls";
import { breadcrumbJsonLd, catalogBreadcrumbs, itemListJsonLd } from "@/lib/seo/structured-data";
import { categoryForRoute, redirectToCanonicalCategory } from "./category-route";

type Props = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Filtered listings are never prerendered. */
export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale) || /^\d+$/.test(slug)) return {};
  const category = await getCategoryBySlug(locale, slug);
  if (!category) return {};
  const slugs = await getCategorySlugs(category.id);

  // Canonical: the unfiltered category URL. Alternates: each locale's own slug (getCategorySlugs).
  return pageMetadata({
    locale,
    path: `/c/${encodeURIComponent(category.slug)}`,
    paths: slugPaths("/c", slugs),
    // Meta titles never contain the store name: the layout's "%s | {storeName}" template adds the locale's name (admin Settings).
    title: category.metaTitle || category.name,
    description: truncateDescription(category.metaDescription),
    robots: "index",
    images: category.imageUrl ? [{ url: category.imageUrl, alt: category.name }] : undefined,
  });
}

/**
 * Category listing: breadcrumbs, H1 + count, child/sibling chips, faceted
 * filters, sort and an infinite-scroll grid. All state is in the URL (nuqs).
 * A numeric slug (/c/{id}, used by banners) redirects to the localized slug; so does the
 * English slug of a category that has a slug in this locale (see category-route.ts: the
 * segment layout resolves the category first, so 404 / 307 keep their status codes).
 */
export default async function CategoryPage({ params, searchParams }: Props) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const category = await categoryForRoute(locale, slug);
  // Client-side navigations to another spelling of the slug (the layout redirected document
  // requests already) → the canonical localized URL, keeping the filters.
  if (category.slug !== slug) redirectToCanonicalCategory(locale, category, await searchParams);

  const catalogParams = await loadCatalogParams(searchParams);
  const filters = toProductFilters(catalogParams);
  const sort = resolveSort(catalogParams, false);
  const [facets, list, t, sidebarBanners] = await Promise.all([
    getCatalogFacets(locale, { categoryId: category.id }),
    listProducts(locale, { categoryId: category.id, filters, sort, page: catalogParams.page, pageSize: PAGE_SIZE }),
    getTranslations(),
    // Promo cards below the desktop filters (active + scheduled `sidebar` banners).
    getBanners(locale, "sidebar"),
  ]);
  const chips = category.children.length > 0 ? category.children : category.siblings;
  // Structured data: Home → … → this category, and the products this page lists (in order).
  const breadcrumbLd = breadcrumbJsonLd(catalogBreadcrumbs({ locale, homeName: t("nav.home"), categories: category.breadcrumbs }));
  const itemListLd = itemListJsonLd({ name: category.name, urls: list.items.map((item) => localizedUrl(locale, `/p/${encodeURIComponent(item.slug)}`)) });

  return (
    <div className="mx-auto max-w-7xl px-4 py-4 md:py-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(breadcrumbLd) }} />
      {list.items.length > 0 && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(itemListLd) }} />}
      <CatalogShell
        locale={locale}
        facets={facets}
        scope={{ categoryId: category.id }}
        initial={list}
        resultsKey={serializeCatalogParams({ ...catalogParams, page: 1 })}
        sidebar={sidebarBanners.length > 0 ? <SidebarBanners banners={sidebarBanners} /> : undefined}
        header={
          <>
            <Breadcrumbs items={category.breadcrumbs} />
            <h1 className="mt-3 text-2xl font-bold tracking-tight md:text-3xl">{category.name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t("category.products", { count: list.total })}</p>
            <div className="mt-4">
              <CategoryChips
                categories={chips}
                label={category.children.length > 0 ? t("category.subcategories") : t("category.related")}
              />
            </div>
          </>
        }
      />
    </div>
  );
}
