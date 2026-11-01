import { ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { AdminBreadcrumbs, type AdminBreadcrumb } from "./Breadcrumbs";

type Props = {
  /** The page's H1 (already translated, or entity data such as a product name). */
  title: string;
  /** Short text under the title. */
  description?: ReactNode;
  /** Breadcrumb steps after "Dashboard" (see AdminBreadcrumbs); omit to show none. */
  breadcrumbs?: readonly AdminBreadcrumb[];
  /** Back link shown before the title (e.g. a detail page → its list). Label defaults to "Back". */
  back?: { href: string; label?: string };
  /** Buttons / links on the inline end (wrap under the title on phones). */
  actions?: ReactNode;
  /** Badges or small facts next to the title (status, counts …). */
  meta?: ReactNode;
  /** Set the `lang` of the title when it is user/DB text in another language. */
  titleLang?: string;
};

/**
 * Standard header of every admin page: breadcrumbs, optional back link, H1,
 * description, meta badges and actions. Server and client safe.
 *
 *   <PageHeader
 *     title={t("title")}
 *     breadcrumbs={[{ label: tNav("products") }]}
 *     actions={<Link href="/admin/products/new" className="…">{t("create")}</Link>}
 *   />
 */
export function PageHeader({ title, description, breadcrumbs, back, actions, meta, titleLang }: Props) {
  const t = useTranslations("admin.shell");
  return (
    <header className="mb-4 min-w-0 md:mb-6">
      {breadcrumbs && <AdminBreadcrumbs items={breadcrumbs} className="mb-2" />}
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        {/* Basis 16rem: on narrow screens the actions wrap under the title instead of squeezing it. */}
        <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-2">
          {back && (
            <Link
              href={back.href}
              aria-label={back.label ?? t("back")}
              title={back.label ?? t("back")}
              className="-ms-2 mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              <ArrowLeft aria-hidden="true" className="size-5 rtl:rotate-180" />
            </Link>
          )}
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <h1 lang={titleLang} className="min-w-0 text-xl leading-tight font-bold tracking-tight wrap-break-word md:text-2xl">
                {title}
              </h1>
              {meta}
            </div>
            {description && <div className="mt-1 text-sm text-muted-foreground">{description}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
