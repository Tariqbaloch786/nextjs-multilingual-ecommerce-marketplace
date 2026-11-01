import { Store } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ProductEditor } from "@/components/admin/products/ProductEditor";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { getLocaleConfig } from "@/config/site";
import { routing } from "@/i18n/routing";
import { isAdmin, isUnlinkedSeller, requireStaffPage } from "@/lib/admin/access";
import { getProductEditorOptions, newProductEditorData } from "@/lib/admin/products";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.products.editor" });
  return { title: t("newTitle") };
}

/** /admin/products/new — create a product (sellers: for their own shop; unlinked sellers cannot). */
export default async function NewProductPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const user = await requireStaffPage(locale, "/admin/products/new");
  const [t, tProducts, tNav] = await Promise.all([getTranslations("admin.products.editor"), getTranslations("admin.products"), getTranslations("admin.nav")]);
  const breadcrumbs = [
    ...(isAdmin(user) ? [{ label: tNav("catalog") }] : []),
    { label: tProducts("title"), href: "/admin/products" },
    { label: t("newTitle") },
  ];

  if (isUnlinkedSeller(user)) {
    return (
      <>
        <PageHeader title={t("newTitle")} breadcrumbs={breadcrumbs} back={{ href: "/admin/products" }} />
        <div className="rounded-md border border-border bg-surface">
          <EmptyState icon={Store} title={t("unlinkedTitle")} description={t("unlinkedText")} />
        </div>
      </>
    );
  }

  const options = await getProductEditorOptions(user, locale);
  return (
    <>
      <PageHeader title={t("newTitle")} description={t("newDescription")} breadcrumbs={breadcrumbs} back={{ href: "/admin/products" }} />
      <ProductEditor key="new" data={newProductEditorData(user)} options={options} currency={getLocaleConfig(locale).currency} />
    </>
  );
}
