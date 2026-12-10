import { ExternalLink, Star } from "lucide-react";
import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { AuditLogPanel } from "@/components/admin/audit/AuditLogPanel";
import { ProductEditor } from "@/components/admin/products/ProductEditor";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { buttonClasses } from "@/components/admin/ui/Button";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import { getLocaleConfig } from "@/config/site";
import { routing } from "@/i18n/routing";
import { AdminAccessError, assertProductAccess, getStaffUser, isAdmin, requireStaffPage, type StaffUser } from "@/lib/admin/access";
import { getProductEditorData, getProductEditorOptions, getProductTitle } from "@/lib/admin/products";

type Props = { params: Promise<{ locale: string; id: string }> };

/** Positive integer ids only (anything else is a 404, like a product outside the user's scope). */
function parseId(raw: string): number | null {
  if (!/^\d{1,10}$/.test(raw)) return null;
  const id = Number(raw);
  return id > 0 && id <= 2_147_483_647 ? id : null;
}

type ProductAccess = "ok" | "forbidden" | "not_found";

/** Whether the user may open product `id` (used by the metadata and the page). */
async function productAccessFor(user: StaffUser, id: number): Promise<ProductAccess> {
  try {
    await assertProductAccess(user, id);
    return "ok";
  } catch (error) {
    if (error instanceof AdminAccessError && (error.code === "forbidden" || error.code === "not_found")) return error.code;
    throw error;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id: raw } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const id = parseId(raw);
  const user = await getStaffUser();
  // The 403 / 404 views get their own title (Next.js keeps the page's metadata for them).
  const access = user && id !== null ? await productAccessFor(user, id) : "ok";
  if (access === "forbidden") return { title: (await getTranslations({ locale, namespace: "admin.shell.forbidden" }))("title") };
  if (access === "not_found" || id === null) return { title: (await getTranslations({ locale, namespace: "admin.shell.notFound" }))("title") };
  const t = await getTranslations({ locale, namespace: "admin.products.editor" });
  return { title: t("editTitle") };
}

/**
 * Product access for the editor: unknown ids → 404; another seller's product
 * (or any product for an unlinked seller) → 403 (forbidden()). Product ids are
 * public on the storefront (/p/{id}), so the 403 reveals nothing new.
 */
async function requireEditableProduct(user: StaffUser, id: number): Promise<void> {
  const access = await productAccessFor(user, id);
  if (access === "forbidden") forbidden();
  if (access === "not_found") notFound();
}

/** /admin/products/{id} — edit a product (sellers: their own products only; another seller's → 403, unknown → 404). */
export default async function EditProductPage({ params }: Props) {
  const { locale, id: raw } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const id = parseId(raw);
  const user = await requireStaffPage(locale, `/admin/products/${encodeURIComponent(raw)}`);
  if (id === null) notFound();
  await requireEditableProduct(user, id);

  const [data, options, title, t, tProducts, tNav, tCommon, format] = await Promise.all([
    getProductEditorData(user, locale, id),
    getProductEditorOptions(user, locale),
    getProductTitle(user, locale, id),
    getTranslations("admin.products.editor"),
    getTranslations("admin.products"),
    getTranslations("admin.nav"),
    getTranslations("admin.common"),
    getFormatter(),
  ]);
  if (!data || !data.summary) notFound();
  const { summary } = data;
  const name = title ?? tProducts("untitled", { id });

  return (
    <>
      <PageHeader
        title={name}
        titleLang={summary.nameLocale && summary.nameLocale !== locale ? summary.nameLocale : undefined}
        breadcrumbs={[...(isAdmin(user) ? [{ label: tNav("catalog") }] : []), { label: tProducts("title"), href: "/admin/products" }, { label: name }]}
        back={{ href: "/admin/products" }}
        meta={<StatusBadge tone={summary.isActive ? "success" : "neutral"}>{summary.isActive ? tCommon("active") : tCommon("inactive")}</StatusBadge>}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1">
              <Star aria-hidden="true" className="size-3.5 fill-amber-400 text-amber-400" />
              {t("summary.rating", { rating: format.number(summary.rating, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), count: summary.reviewsCount })}
            </span>
            <span>{t("summary.sold", { count: summary.soldCount })}</span>
            <span>{t("summary.updated", { date: format.dateTime(new Date(summary.updatedAt), { dateStyle: "medium", timeStyle: "short" }) })}</span>
          </span>
        }
        actions={
          summary.isActive ? (
            <a href={`/${locale}/p/${id}`} target="_blank" rel="noopener noreferrer" className={buttonClasses({ variant: "secondary" })}>
              <ExternalLink aria-hidden="true" className="size-[18px]" />
              {t("viewOnStore")}
              <span className="sr-only">{t("opensInNewTab")}</span>
            </a>
          ) : (
            <span className="text-xs text-muted-foreground">{t("hiddenFromStore")}</span>
          )
        }
      />
      <ProductEditor key={id} data={data} options={options} currency={getLocaleConfig(locale).currency} />
      <div className="mt-6">
        <AuditLogPanel locale={locale} user={user} entity="product" entityId={id} />
      </div>
    </>
  );
}
