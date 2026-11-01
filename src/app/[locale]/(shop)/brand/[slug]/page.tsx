import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { CatalogShell } from "@/components/catalog/CatalogShell";
import { LOCALE_CODES } from "@/config/site";
import { routing } from "@/i18n/routing";
import { loadCatalogParams, resolveSort, serializeCatalogParams, toProductFilters } from "@/lib/catalog-params";
import { getBrandBySlug, getCatalogFacets, listProducts } from "@/lib/i18n-db";

type Props = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const brand = await getBrandBySlug(locale, slug);
  if (!brand) return {};
  const t = await getTranslations({ locale });
  const languages: Record<string, string> = Object.fromEntries(LOCALE_CODES.map((code) => [code, `/${code}/brand/${brand.slug}`]));
  languages["x-default"] = `/en/brand/${brand.slug}`;
  return {
    title: t("brand.title", { brand: brand.name }),
    description: brand.description ?? t("meta.description"),
    alternates: { canonical: `/${locale}/brand/${brand.slug}`, languages },
  };
}

/** Brand listing: same filters, sort and grid as a category page, scoped to one brand. */
export default async function BrandPage({ params, searchParams }: Props) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const brand = await getBrandBySlug(locale, slug);
  if (!brand) notFound();

  const catalogParams = await loadCatalogParams(searchParams);
  const filters = toProductFilters(catalogParams);
  const sort = resolveSort(catalogParams, false);
  const [facets, list, t] = await Promise.all([
    getCatalogFacets(locale, { brandId: brand.id }),
    listProducts(locale, { brandId: brand.id, filters, sort, page: catalogParams.page, pageSize: PAGE_SIZE }),
    getTranslations(),
  ]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-4 md:py-6">
      <CatalogShell
        locale={locale}
        facets={facets}
        scope={{ brandId: brand.id }}
        initial={list}
        resultsKey={serializeCatalogParams({ ...catalogParams, page: 1 })}
        header={
          <>
            <Breadcrumbs items={[{ id: brand.id, name: brand.name, slug: `brand/${brand.slug}` }]} />
            <div className="mt-3 flex items-center gap-4">
              {brand.logoUrl && (
                <span className="relative size-14 shrink-0 overflow-hidden rounded-md border border-border bg-surface-muted">
                  <Image src={brand.logoUrl} alt="" fill sizes="56px" className="object-cover" />
                </span>
              )}
              <div className="min-w-0">
                <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{t("brand.title", { brand: brand.name })}</h1>
                <p className="mt-1 text-sm text-muted-foreground">{t("category.products", { count: list.total })}</p>
              </div>
            </div>
            {brand.description && (
              <section aria-labelledby="brand-about" className="mt-4 rounded-md border border-border bg-surface p-4 text-sm">
                <h2 id="brand-about" className="text-xs font-medium text-muted-foreground uppercase">
                  {t("brand.about")}
                </h2>
                <p className="mt-1">{brand.description}</p>
              </section>
            )}
          </>
        }
      />
    </div>
  );
}
