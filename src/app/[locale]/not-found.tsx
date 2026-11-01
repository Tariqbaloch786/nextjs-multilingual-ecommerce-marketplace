import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

export default function NotFound() {
  const t = useTranslations();

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-7xl flex-col items-center justify-center px-4 py-16 text-center">
      <div className="w-full max-w-md rounded-md border border-border bg-surface p-8 shadow-sm">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          {t("errors.notFound")}
        </h1>
        <p className="mt-2 text-muted-foreground">
          {t("errors.notFoundDescription")}
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center justify-center rounded-sm bg-brand-700 px-4 py-2 text-sm font-medium text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t("nav.home")}
        </Link>
      </div>
    </main>
  );
}
