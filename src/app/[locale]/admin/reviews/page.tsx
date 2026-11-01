import { MessageSquareText, Inbox } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { FilterChip, ModerationTabs } from "@/components/admin/moderation/ModerationTabs";
import { ReviewsTable } from "@/components/admin/moderation/ReviewsTable";
import { hrefWithParams, parseIdParam, parseTab, pathWithSearch, REVIEW_TABS, REVIEWS_TABLE } from "@/components/admin/moderation/table-config";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { routing } from "@/i18n/routing";
import { isAdmin, requireStaffPage } from "@/lib/admin/access";
import { getAdminReview, getScopedProduct, listAdminReviews } from "@/lib/admin/moderation";
import { hasActiveFilters, parseTableParams } from "@/lib/admin/table-params";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const PATH = "/admin/reviews";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.reviews" });
  return { title: t("title") };
}

/**
 * /admin/reviews — the review moderation queue. Tabs: Pending (default), Approved,
 * Hidden, All (`?status=`); filters rating / language / photos / store reply, a
 * product chip (`?product=`), search, sorting, paging; `?open={id}` opens a review.
 * ADMIN moderates (approve / hide / delete, also in bulk); SELLER sees the reviews
 * of their own products and may reply as the store — enforced on the server.
 */
export default async function ReviewsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  const user = await requireStaffPage(locale, pathWithSearch(PATH, raw));

  const table = parseTableParams(raw, REVIEWS_TABLE);
  const status = parseTab(raw.status, REVIEW_TABS, "pending");
  const openId = parseIdParam(raw.open);
  const productId = table.filters.product;

  const [list, product, openRow, t, format] = await Promise.all([
    listAdminReviews(user, locale, {
      status,
      q: table.q,
      ratings: table.filters.rating.map(Number),
      locale: table.filters.locale,
      photos: table.filters.photos,
      reply: table.filters.reply,
      productId,
      sort: table.sort,
      page: table.page,
      pageSize: table.pageSize,
    }),
    productId === null ? Promise.resolve(null) : getScopedProduct(user, locale, productId),
    openId === null ? Promise.resolve(null) : getAdminReview(user, locale, openId),
    getTranslations("admin.reviews"),
    getFormatter(),
  ]);

  const tabs = REVIEW_TABS.map((tab) => ({
    key: tab,
    label: t(`tabs.${tab}`),
    count: list.counts[tab],
    href: hrefWithParams(PATH, raw, { status: tab === "pending" ? null : tab }),
  }));

  const filtered = hasActiveFilters(table);
  const emptyState = filtered ? undefined : status === "pending" ? (
    <EmptyState icon={Inbox} title={t("empty.pendingTitle")} description={t("empty.pendingDescription")} />
  ) : (
    <EmptyState icon={MessageSquareText} title={t("empty.title")} description={t("empty.description")} />
  );

  return (
    <>
      <PageHeader title={t("title")} description={isAdmin(user) ? t("description") : t("sellerDescription")} breadcrumbs={[{ label: t("title") }]} />
      <ModerationTabs label={t("tabs.label")} tabs={tabs} active={status} formatCount={(count) => format.number(count)} />
      {productId !== null && (
        <FilterChip
          label={t("productFilter", { name: product?.name || t("untitledProduct", { id: productId }) })}
          clearHref={hrefWithParams(PATH, raw, { product: null })}
          clearLabel={t("clearProductFilter")}
        />
      )}
      <ReviewsTable
        rows={list.rows}
        total={list.total}
        page={list.page}
        pageSize={table.pageSize}
        pageCount={list.pageCount}
        canModerate={isAdmin(user)}
        initialOpen={openRow}
        emptyState={emptyState}
      />
    </>
  );
}
