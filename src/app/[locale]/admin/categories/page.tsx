import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CategoryTreeManager } from "@/components/admin/catalog/CategoryTreeManager";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { routing } from "@/i18n/routing";
import { requireAdminPage } from "@/lib/admin/access";
import { getCategoryAdminRows } from "@/lib/admin/catalog";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Editor parameters kept in the sign-in redirect (?edit=12, ?new=1&parent=3). */
const KEPT_PARAMS = ["edit", "new", "parent"] as const;

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.categories" });
  return { title: t("title") };
}

/** /admin/categories — the category tree with drag-and-drop, the editor drawer and guards (ADMIN only). */
export default async function CategoriesPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  const kept = new URLSearchParams();
  for (const key of KEPT_PARAMS) {
    const value = Array.isArray(raw[key]) ? raw[key][0] : raw[key];
    if (typeof value === "string" && /^\d{1,10}$/.test(value)) kept.set(key, value);
  }
  const query = kept.toString();
  const user = await requireAdminPage(locale, `/admin/categories${query ? `?${query}` : ""}`);

  const [rows, t, tNav] = await Promise.all([getCategoryAdminRows(user, locale), getTranslations("admin.categories"), getTranslations("admin.nav")]);

  return (
    <>
      <PageHeader title={t("title")} description={t("description")} breadcrumbs={[{ label: tNav("catalog") }, { label: t("title") }]} />
      <CategoryTreeManager rows={rows} />
    </>
  );
}
