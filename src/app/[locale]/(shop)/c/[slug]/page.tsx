import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { CatalogShell } from "@/components/catalog/CatalogShell";
import { CategoryChips } from "@/components/catalog/CategoryChips";
import { SidebarBanners } from "@/components/catalog/SidebarBanners";
import { LOCALE_CODES } from "@/config/site";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { loadCatalogParams, resolveSort, serializeCatalogParams, toProductFilters } from "@/lib/catalog-params";
import { getBanners, getCatalogFacets, getCategoryById, getCategoryBySlug, getCategorySlugs, listProducts } from "@/lib/i18n-db";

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
  const t = await getTranslations({ locale, namespace: "meta" });
  const slugs = await getCategorySlugs(category.id);
  const languages: Record<string, string> = {};
  for (const code of LOCALE_CODES) {
    const localizedSlug = slugs[code];
    if (localizedSlug) languages[code] = `/${code}/c/${localizedSlug}`;
  }
  if (slugs.en) languages["x-default"] = `/en/c/${slugs.en}`;

  return {
    // Meta titles never contain the store name: the layout's "%s | {storeName}" template adds the locale's name (admin Settings).
    title: category.metaTitle || category.name,
    description: category.metaDescription ?? t("description"),
    alternates: { canonical: `/${locale}/c/${category.slug}`, languages },
  };
}

/**
 * Category listing: breadcrumbs, H1 + count, child/sibling chips, faceted
 * filters, sort and an infinite-scroll grid. All state is in the URL (nuqs).
 * A numeric slug (/c/{id}, used by banners) redirects to the localized slug; so does the
 * English slug of a category that has a slug in this locale (see getCategoryBySlug).
 */
export default async function CategoryPage({ params, searchParams }: Props) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  if (/^\d+$/.test(slug)) {
    const target = await getCategoryById(locale, Number(slug));
    if (!target) notFound();
    redirect({ href: `/c/${target.slug}`, locale });
  }

  const category = await getCategoryBySlug(locale, slug);
  if (!category) notFound();
  // The English slug of a category that has its own slug in this locale (or another
  // spelling of the slug) → the canonical localized URL, keeping the filters.
  if (category.slug !== slug) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(await searchParams)) {
      for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
    }
    const search = query.toString();
    redirect({ href: `/c/${category.slug}${search ? `?${search}` : ""}`, locale });
  }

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

  return (
    <div className="mx-auto max-w-7xl px-4 py-4 md:py-6">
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
