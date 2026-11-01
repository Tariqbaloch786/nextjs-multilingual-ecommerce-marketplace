import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

export interface AdminBreadcrumb {
  /** Already translated label (entity names are data and come from the DB). */
  label: string;
  /** Locale-less admin path, e.g. "/admin/products". Omit for the current page or a non-link step. */
  href?: string;
}

type Props = {
  /** Steps after the dashboard; the last one is the current page. */
  items: readonly AdminBreadcrumb[];
  /** Prepend "Dashboard" → /admin (default true). */
  includeDashboard?: boolean;
  className?: string;
};

/**
 * Admin breadcrumb trail ("Dashboard › Products › Blue shirt"). Works in
 * server and client components. Long labels are truncated; the current page
 * is marked with aria-current.
 */
export function AdminBreadcrumbs({ items, includeDashboard = true, className = "" }: Props) {
  const t = useTranslations("admin");
  const steps: AdminBreadcrumb[] = includeDashboard ? [{ label: t("nav.dashboard"), href: "/admin" }, ...items] : [...items];
  if (steps.length === 0) return null;

  return (
    <nav aria-label={t("shell.breadcrumbs")} className={`min-w-0 text-sm text-muted-foreground ${className}`}>
      <ol className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5">
        {steps.map((step, index) => {
          const last = index === steps.length - 1;
          return (
            <li key={`${index}-${step.label}`} className="flex min-w-0 items-center gap-1">
              {last ? (
                <span aria-current="page" className="max-w-[16rem] truncate text-foreground sm:max-w-md">
                  {step.label}
                </span>
              ) : (
                <>
                  {step.href ? (
                    <Link
                      href={step.href}
                      className="max-w-[12rem] truncate rounded-xs hover:text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                    >
                      {step.label}
                    </Link>
                  ) : (
                    <span className="max-w-[12rem] truncate">{step.label}</span>
                  )}
                  <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 rtl:rotate-180" />
                </>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
