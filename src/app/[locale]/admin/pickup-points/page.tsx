import { MapPinned, MapPinOff } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { firstParam, parseIdParam, pathWithSearch } from "@/components/admin/moderation/table-config";
import { PickupPointsTable } from "@/components/admin/pickup/PickupPointsTable";
import { DEFAULT_PICKUP_STATUS, PICKUP_POINTS_TABLE } from "@/components/admin/pickup/table-config";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { routing } from "@/i18n/routing";
import { requireAdminPage } from "@/lib/admin/access";
import { getPickupPointEditor, listAdminPickupPoints } from "@/lib/admin/pickup-points";
import { parseTableParams } from "@/lib/admin/table-params";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const PATH = "/admin/pickup-points";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.pickupPoints" });
  return { title: t("title") };
}

/**
 * /admin/pickup-points (ADMIN only) — the pickup points offered at checkout:
 * status tabs (active by default, so inactive points are hidden unless the
 * admin opens "Inactive" or "All" — e.g. to reactivate one), search, sorting,
 * bulk activate / deactivate / delete, and the editor drawer (`?edit={id}` —
 * the Translations page links here, for inactive points too — or `?new=1`).
 */
export default async function PickupPointsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  const user = await requireAdminPage(locale, pathWithSearch(PATH, raw));

  const table = parseTableParams(raw, PICKUP_POINTS_TABLE);
  const editId = parseIdParam(raw.edit);
  const view = table.filters.status ?? DEFAULT_PICKUP_STATUS;
  const [list, editor, t] = await Promise.all([
    listAdminPickupPoints(user, locale, { q: table.q, status: view === "all" ? null : view, sort: table.sort, page: table.page, pageSize: table.pageSize }),
    editId === null ? Promise.resolve(null) : getPickupPointEditor(user, editId),
    getTranslations("admin.pickupPoints"),
  ]);

  // No point at all → "add one"; the chosen tab is empty → say why; a search without hits → the table's own "no results".
  const emptyState =
    table.q !== ""
      ? undefined
      : list.counts.active + list.counts.inactive === 0
        ? <EmptyState icon={MapPinned} title={t("empty.title")} description={t("empty.description")} />
        : view === "active"
          ? <EmptyState icon={MapPinOff} title={t("emptyActive.title")} description={t("emptyActive.description")} />
          : view === "inactive"
            ? <EmptyState icon={MapPinned} title={t("emptyInactive.title")} description={t("emptyInactive.description")} />
            : undefined;

  return (
    <>
      <PageHeader title={t("title")} description={t("description")} breadcrumbs={[{ label: t("title") }]} />
      <PickupPointsTable
        rows={list.rows}
        total={list.total}
        page={list.page}
        pageSize={table.pageSize}
        pageCount={list.pageCount}
        initialEditor={editor}
        initialNew={editId === null && firstParam(raw.new) === "1"}
        emptyState={emptyState}
        counts={list.counts}
      />
    </>
  );
}
