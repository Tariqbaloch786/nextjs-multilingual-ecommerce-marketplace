import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { BANNER_POSITIONS, type BannerPositionCode } from "@/components/admin/banners/banner-form";
import { BannersManager, type BannerEditorTarget } from "@/components/admin/banners/BannersManager";
import { loadBannerPreviewLabels } from "@/components/admin/banners/preview-labels";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { routing } from "@/i18n/routing";
import { requireAdminPage } from "@/lib/admin/access";
import { listAdminBanners } from "@/lib/admin/banners";
import { getAdminCategoryTree } from "@/lib/admin/category-tree";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.banners" });
  return { title: t("title") };
}

const first = (value: string | string[] | undefined): string | null => {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" && raw !== "" ? raw : null;
};

/**
 * /admin/banners (ADMIN only) — banners grouped by position with order,
 * schedule status and translation dots; ?edit={id} opens the editor of that
 * banner, ?new=1[&position=hero|strip|sidebar] the editor of a new one.
 */
export default async function BannersPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  const editParam = first(raw.edit);
  const user = await requireAdminPage(locale, editParam && /^\d{1,10}$/.test(editParam) ? `/admin/banners?edit=${editParam}` : "/admin/banners");

  const [banners, tree, t, previewLabels] = await Promise.all([
    listAdminBanners(user, locale),
    getAdminCategoryTree(locale),
    getTranslations("admin.banners"),
    loadBannerPreviewLabels(),
  ]);

  let initialEditor: BannerEditorTarget = null;
  let missingEdit = false;
  if (editParam) {
    const id = /^\d{1,10}$/.test(editParam) ? Number(editParam) : NaN;
    if (banners.some((banner) => banner.id === id)) initialEditor = { mode: "edit", id };
    else missingEdit = true;
  } else if (first(raw.new) === "1") {
    const position = first(raw.position);
    initialEditor = { mode: "new", position: BANNER_POSITIONS.includes(position as BannerPositionCode) ? (position as BannerPositionCode) : "hero" };
  }

  return (
    <>
      <PageHeader title={t("title")} description={t("description")} breadcrumbs={[{ label: t("title") }]} />
      <BannersManager banners={banners} tree={tree} initialEditor={initialEditor} missingEdit={missingEdit} previewLabels={previewLabels} />
    </>
  );
}
