import { TicketPercent } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { firstParam, parseIdParam, pathWithSearch } from "@/components/admin/moderation/table-config";
import { PromosTable } from "@/components/admin/promos/PromosTable";
import { PROMOS_TABLE } from "@/components/admin/promos/table-config";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { routing } from "@/i18n/routing";
import { requireAdminPage } from "@/lib/admin/access";
import { getAdminCategoryTree } from "@/lib/admin/category-tree";
import { getAdminPromo, listAdminPromos } from "@/lib/admin/promos";
import { hasActiveFilters, parseTableParams } from "@/lib/admin/table-params";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const PATH = "/admin/promo-codes";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.promos" });
  return { title: t("title") };
}

/**
 * /admin/promo-codes (ADMIN only) — promo codes with type / status filters, code
 * search, sorting, bulk activate / deactivate / delete and the editor drawer
 * (`?edit={id}` or `?new=1`).
 */
export default async function PromoCodesPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  const user = await requireAdminPage(locale, pathWithSearch(PATH, raw));

  const table = parseTableParams(raw, PROMOS_TABLE);
  const editId = parseIdParam(raw.edit);
  const [list, editor, categoryTree, t] = await Promise.all([
    listAdminPromos(user, locale, { q: table.q, types: table.filters.type, status: table.filters.status, sort: table.sort, page: table.page, pageSize: table.pageSize }),
    editId === null ? Promise.resolve(null) : getAdminPromo(user, locale, editId),
    getAdminCategoryTree(locale),
    getTranslations("admin.promos"),
  ]);

  const emptyState = hasActiveFilters(table) ? undefined : <EmptyState icon={TicketPercent} title={t("empty.title")} description={t("empty.description")} />;

  return (
    <>
      <PageHeader title={t("title")} description={t("description")} breadcrumbs={[{ label: t("title") }]} />
      <PromosTable
        rows={list.rows}
        total={list.total}
        page={list.page}
        pageSize={table.pageSize}
        pageCount={list.pageCount}
        categoryTree={categoryTree}
        initialEditor={editor}
        initialNew={editId === null && firstParam(raw.new) === "1"}
        emptyState={emptyState}
      />
    </>
  );
}
