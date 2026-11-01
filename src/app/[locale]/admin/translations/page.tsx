import { CircleCheckBig, FlaskConical } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { CompletionBars } from "@/components/admin/translations/CompletionBars";
import { StatusTabs } from "@/components/admin/translations/StatusTabs";
import { TRANSLATIONS_TABLE, type StatusTab } from "@/components/admin/translations/table-config";
import { TranslationsTable } from "@/components/admin/translations/TranslationsTable";
import { buttonClasses } from "@/components/admin/ui/Button";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { LOCALES, type LocaleCode } from "@/config/site";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { isAdmin, requireStaffPage } from "@/lib/admin/access";
import { parseTableParams, type FilterDef } from "@/lib/admin/table-params";
import { translatableTypesFor } from "@/lib/admin/translatable";
import { listTranslationIssues, translationCompletion } from "@/lib/admin/translations";
import { translatorProvider } from "@/lib/translate";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Query parameters the page keeps when it builds links (tabs, completion bars). */
const KEPT_PARAMS = ["type", "locale", "status", "q", "size", "sort"] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.translations" });
  return { title: t("title") };
}

function firstValue(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" && first !== "" ? first : null;
}

/**
 * /admin/translations — every translatable text of the store (sellers: their products
 * and product images) with per-language completion, status tabs, filters, inline
 * editing, a full editor drawer, machine translation and review actions.
 */
export default async function TranslationsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;

  const kept = new URLSearchParams();
  for (const key of KEPT_PARAMS) {
    const value = firstValue(raw[key]);
    if (value !== null) kept.set(key, value);
  }
  const queryString = kept.toString();
  const user = await requireStaffPage(locale, `/admin/translations${queryString ? `?${queryString}` : ""}`);

  const tableParams = parseTableParams(raw, TRANSLATIONS_TABLE);
  const allowedTypes = translatableTypesFor(user.role);
  const type = tableParams.filters.type && allowedTypes.includes(tableParams.filters.type) ? tableParams.filters.type : null;
  const focus: LocaleCode | null = tableParams.filters.locale;
  const status: StatusTab = tableParams.filters.status ?? "issues";

  const [list, completion, t, tEntities] = await Promise.all([
    listTranslationIssues(user, {
      type,
      locale: focus,
      status,
      q: tableParams.q,
      page: tableParams.page,
      pageSize: tableParams.pageSize,
      sort: tableParams.sort.desc ? "newest" : "oldest",
    }),
    translationCompletion(user),
    getTranslations("admin.translations"),
    getTranslations("admin.entities"),
  ]);

  /** Locale-less href of this page with `changes` applied (page always resets). */
  const hrefWith = (changes: Partial<Record<(typeof KEPT_PARAMS)[number], string | null>>): string => {
    const next = new URLSearchParams(kept);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === undefined) next.delete(key);
      else next.set(key, value);
    }
    const query = next.toString();
    return `/admin/translations${query ? `?${query}` : ""}`;
  };

  const filters: FilterDef<"type" | "locale">[] = [
    ...(allowedTypes.length > 1
      ? [{ id: "type" as const, type: "select" as const, label: t("filters.type"), options: allowedTypes.map((value) => ({ value, label: tEntities(`plural.${value}`) })) }]
      : []),
    { id: "locale", type: "select", label: t("filters.locale"), options: LOCALES.map((entry) => ({ value: entry.code, label: entry.nativeName })) },
  ];

  const emptyState =
    status === "issues" && tableParams.q === "" ? (
      <EmptyState
        icon={CircleCheckBig}
        title={t("empty.title")}
        description={t("empty.description")}
        action={
          <Link href={hrefWith({ status: "all" })} className={buttonClasses()}>
            {t("empty.showAll")}
          </Link>
        }
      />
    ) : undefined;

  return (
    <>
      <PageHeader title={t("title")} description={isAdmin(user) ? t("description") : t("sellerDescription")} breadcrumbs={[{ label: t("title") }]} />
      {translatorProvider() === "mock" ? (
        <p role="note" className="mb-4 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <FlaskConical aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 wrap-break-word">{t("mockNotice")}</span>
        </p>
      ) : (
        <p className="mb-4 text-sm text-muted-foreground">{t("machineNotice")}</p>
      )}
      <CompletionBars completion={completion} activeLocale={focus} hrefFor={(code) => hrefWith({ locale: code, status: null })} />
      <StatusTabs active={status} hrefFor={(tab) => hrefWith({ status: tab === "issues" ? null : tab })} />
      <TranslationsTable
        rows={list.rows}
        total={list.total}
        page={list.page}
        pageSize={list.pageSize}
        pageCount={list.pageCount}
        focusLocale={focus}
        typeFilter={type}
        filters={filters}
        emptyState={emptyState}
      />
    </>
  );
}
