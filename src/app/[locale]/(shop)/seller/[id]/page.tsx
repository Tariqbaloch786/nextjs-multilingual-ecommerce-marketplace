import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { BadgeCheck } from "lucide-react";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { CatalogShell } from "@/components/catalog/CatalogShell";
import { Stars } from "@/components/product/Stars";
import { routing } from "@/i18n/routing";
import { loadCatalogParams, resolveSort, serializeCatalogParams, toProductFilters } from "@/lib/catalog-params";
import { getCatalogFacets, getSellerById, listProducts } from "@/lib/i18n-db";
import { truncateDescription } from "@/lib/seo/metadata";
import { pageMetadata } from "@/lib/seo/page-metadata";

type Props = {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale, id } = await params;
  if (!hasLocale(routing.locales, locale) || !/^\d+$/.test(id)) return {};
  const seller = await getSellerById(locale, Number(id));
  if (!seller) return {};
  const t = await getTranslations({ locale, namespace: "seller" });
  // Seller storefronts are indexable (listed in the sitemaps) under the same path in every locale.
  return pageMetadata({
    locale,
    path: `/seller/${seller.id}`,
    title: t("pageTitle", { seller: seller.name }),
    description: truncateDescription(seller.about),
    robots: "index",
  });
}

/** Seller storefront: seller card plus the Phase 3 listing shell scoped to the seller. */
export default async function SellerPage({ params, searchParams }: Props) {
  const { locale, id } = await params;
  if (!hasLocale(routing.locales, locale) || !/^\d+$/.test(id)) notFound();
  setRequestLocale(locale);

  const seller = await getSellerById(locale, Number(id));
  if (!seller) notFound();

  const catalogParams = await loadCatalogParams(searchParams);
  const filters = toProductFilters(catalogParams);
  const sort = resolveSort(catalogParams, false);
  const [facets, list, t, format] = await Promise.all([
    getCatalogFacets(locale, { sellerId: seller.id }),
    listProducts(locale, { sellerId: seller.id, filters, sort, page: catalogParams.page, pageSize: PAGE_SIZE }),
    getTranslations(),
    getFormatter(),
  ]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-4 md:py-6">
      <CatalogShell
        locale={locale}
        facets={facets}
        scope={{ sellerId: seller.id }}
        initial={list}
        resultsKey={serializeCatalogParams({ ...catalogParams, page: 1 })}
        header={
          <>
            <Breadcrumbs items={[{ id: seller.id, name: seller.name, slug: `seller/${seller.id}` }]} />
            <div className="mt-3 flex items-center gap-4">
              <span className="relative size-14 shrink-0 overflow-hidden rounded-md border border-border bg-surface-muted">
                {seller.logoUrl && <Image src={seller.logoUrl} alt="" fill sizes="56px" className="object-cover" />}
              </span>
              <div className="min-w-0">
                <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{t("seller.pageTitle", { seller: seller.name })}</h1>
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                  <Stars rating={seller.rating} size="sm" />
                  <span>{format.number(seller.rating, { maximumFractionDigits: 1 })}</span>
                  <span>· {t("seller.reviews", { count: seller.reviewsCount })}</span>
                  {seller.isVerified && (
                    <span className="inline-flex items-center gap-0.5 text-success">
                      <BadgeCheck aria-hidden="true" className="size-3.5" />
                      {t("seller.verified")}
                    </span>
                  )}
                  <span>· {t("category.products", { count: list.total })}</span>
                </p>
              </div>
            </div>
            {seller.about && <p className="mt-3 max-w-3xl text-sm text-foreground/90">{seller.about}</p>}
          </>
        }
      />
    </div>
  );
}
