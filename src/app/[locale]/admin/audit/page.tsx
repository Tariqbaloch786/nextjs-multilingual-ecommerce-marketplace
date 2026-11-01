import { History, X } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AUDIT_ENTITIES, AUDIT_TABLE, parseAuditEntityId, type AuditEntity, type AuditTableConfig } from "@/components/admin/audit/audit-shared";
import { AuditTable } from "@/components/admin/audit/AuditTable";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { isAdmin, requireStaffPage } from "@/lib/admin/access";
import { listAdminLogs, listAuditActors } from "@/lib/admin/audit-queries";
import { hasActiveFilters, parseTableParams, type FilterDef, type FilterKey } from "@/lib/admin/table-params";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.audit" });
  return { title: t("title") };
}

/** Query string of the current URL without `omit` (login redirect, "show all entries" link). */
function queryOf(raw: Record<string, string | string[] | undefined>, omit: readonly string[] = []): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (omit.includes(key)) continue;
    for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, entry);
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

/** Entity types a seller's own entries can have (their filter offers only these). */
const SELLER_ENTITIES: readonly AuditEntity[] = ["product", "productImage", "variant", "review", "question", "answer"];

/**
 * /admin/audit (ADMIN and SELLER) — the admin audit log, newest first: filters by staff
 * member (admins), entity type, date range and an action / id search; `entityId` narrows
 * the entity filter to one row (links from the detail pages' change history). Sellers
 * only ever see their own entries (enforced in listAdminLogs).
 */
export default async function AdminAuditPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  const user = await requireStaffPage(locale, `/admin/audit${queryOf(raw)}`);
  const admin = isAdmin(user);

  const tableParams = parseTableParams(raw, AUDIT_TABLE);
  const entity = tableParams.filters.entity;
  const entityId = entity ? parseAuditEntityId(raw.entityId) : null;

  const [list, actors, t, tNav] = await Promise.all([
    listAdminLogs(user, {
      actorId: tableParams.filters.actor,
      entity,
      entityId,
      q: tableParams.q,
      date: tableParams.filters.date,
      page: tableParams.page,
      pageSize: tableParams.pageSize,
    }),
    listAuditActors(user),
    getTranslations("admin.audit"),
    getTranslations("admin.nav"),
  ]);

  const entityOptions = (admin ? AUDIT_ENTITIES : SELLER_ENTITIES).map((value) => ({ value, label: t(`entities.${value}`) }));
  const filters: FilterDef<FilterKey<AuditTableConfig>>[] = [
    ...(actors ? [{ id: "actor" as const, type: "select" as const, label: t("filters.actor"), options: actors.map((actor) => ({ value: String(actor.id), label: actor.label })) }] : []),
    { id: "entity", type: "select", label: t("filters.entity"), options: entityOptions },
    { id: "date", type: "dateRange", label: t("filters.date") },
  ];

  const filtered = hasActiveFilters(tableParams) || entityId !== null;
  const emptyState = filtered ? undefined : (
    <EmptyState icon={History} title={t("empty.title")} description={admin ? t("empty.description") : t("empty.descriptionSeller")} />
  );

  return (
    <>
      <PageHeader title={t("title")} description={admin ? t("description") : t("descriptionSeller")} breadcrumbs={[{ label: tNav("audit") }]} />
      {entity && entityId && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-brand-900">
          <History aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 font-medium wrap-anywhere">{t("entityScope", { entity: t(`entities.${entity}`), id: entityId })}</span>
          <Link
            href={`/admin/audit${queryOf(raw, ["entityId", "page"])}`}
            className="ms-auto inline-flex items-center gap-1 rounded-xs font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <X aria-hidden="true" className="size-4" />
            {t("clearEntityScope")}
          </Link>
        </div>
      )}
      <AuditTable
        rows={list.rows}
        total={list.total}
        page={list.page}
        pageSize={tableParams.pageSize}
        pageCount={list.pageCount}
        filters={filters}
        linkActors={admin}
        emptyState={emptyState}
      />
    </>
  );
}
