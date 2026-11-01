import { CircleCheckBig, Inbox, MessageCircleQuestion } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { FilterChip, ModerationTabs } from "@/components/admin/moderation/ModerationTabs";
import { QuestionsTable } from "@/components/admin/moderation/QuestionsTable";
import { hrefWithParams, parseIdParam, parseTab, pathWithSearch, QUESTION_TABS, QUESTIONS_TABLE } from "@/components/admin/moderation/table-config";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { routing } from "@/i18n/routing";
import { isAdmin, requireStaffPage } from "@/lib/admin/access";
import { getAdminQuestion, getScopedProduct, listAdminQuestions } from "@/lib/admin/moderation";
import { hasActiveFilters, parseTableParams } from "@/lib/admin/table-params";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const PATH = "/admin/questions";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.questions" });
  return { title: t("title") };
}

/**
 * /admin/questions — the question moderation queue. Tabs: Pending (default),
 * Unanswered (approved without a store answer), Approved, Hidden, All (`?status=`);
 * filters language / store answer, a product chip (`?product=`), search, paging;
 * `?open={id}` opens a question. ADMIN moderates; SELLER sees the questions on their
 * own products and may answer as the store — enforced on the server.
 */
export default async function QuestionsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  const user = await requireStaffPage(locale, pathWithSearch(PATH, raw));

  const table = parseTableParams(raw, QUESTIONS_TABLE);
  const status = parseTab(raw.status, QUESTION_TABS, "pending");
  const openId = parseIdParam(raw.open);
  const productId = table.filters.product;

  const [list, product, openRow, t, format] = await Promise.all([
    listAdminQuestions(user, locale, {
      status,
      q: table.q,
      locale: table.filters.locale,
      answered: table.filters.answered,
      productId,
      sort: table.sort,
      page: table.page,
      pageSize: table.pageSize,
    }),
    productId === null ? Promise.resolve(null) : getScopedProduct(user, locale, productId),
    openId === null ? Promise.resolve(null) : getAdminQuestion(user, locale, openId),
    getTranslations("admin.questions"),
    getFormatter(),
  ]);

  const tabs = QUESTION_TABS.map((tab) => ({
    key: tab,
    label: t(`tabs.${tab}`),
    count: list.counts[tab],
    href: hrefWithParams(PATH, raw, { status: tab === "pending" ? null : tab }),
  }));

  const filtered = hasActiveFilters(table);
  const emptyState = filtered ? undefined : status === "pending" ? (
    <EmptyState icon={Inbox} title={t("empty.pendingTitle")} description={t("empty.pendingDescription")} />
  ) : status === "unanswered" ? (
    <EmptyState icon={CircleCheckBig} title={t("empty.unansweredTitle")} description={t("empty.unansweredDescription")} />
  ) : (
    <EmptyState icon={MessageCircleQuestion} title={t("empty.title")} description={t("empty.description")} />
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
      <QuestionsTable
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
