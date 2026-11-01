import { ShoppingCart } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";

/** Friendly empty state when no selected cart line can be ordered (server page and client view). */
export function CheckoutEmpty({ children }: { children?: ReactNode }) {
  const t = useTranslations("checkout.empty");

  return (
    <div className="mx-auto max-w-md rounded-md border border-border bg-surface p-6 text-center sm:p-8">
      <ShoppingCart aria-hidden="true" className="mx-auto size-10 text-brand-700" />
      <h2 className="mt-3 text-lg font-semibold wrap-break-word">{t("title")}</h2>
      <p className="mt-1 text-sm text-muted-foreground wrap-break-word">{t("description")}</p>
      {children && <div className="mt-4 text-start">{children}</div>}
      <Link
        href="/cart"
        className="mt-6 inline-flex min-h-11 items-center justify-center rounded-md bg-brand-700 px-5 py-2.5 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {t("toCart")}
      </Link>
    </div>
  );
}
