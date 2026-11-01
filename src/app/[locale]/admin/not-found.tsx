import { SearchX } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

/**
 * 404 inside the admin shell: unknown admin paths (the [...rest] catch-all),
 * missing or out-of-scope records (feature pages call notFound()), and
 * admin-only sections opened by a seller (requireAdminPage).
 */
export default function AdminNotFound() {
  const t = useTranslations("admin.shell.notFound");
  return (
    <div className="flex justify-center py-8 md:py-16">
      <div className="w-full max-w-md rounded-md border border-border bg-surface p-6 text-center md:p-8">
        <SearchX aria-hidden="true" className="mx-auto size-10 text-muted-foreground" />
        <h1 className="mt-3 text-xl font-bold tracking-tight wrap-break-word">{t("title")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("description")}</p>
        <Link
          href="/admin"
          className="mt-6 inline-flex min-h-10 items-center justify-center rounded-sm bg-brand-700 px-4 py-2 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t("backToDashboard")}
        </Link>
      </div>
    </div>
  );
}
