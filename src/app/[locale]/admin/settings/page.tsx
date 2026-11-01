import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CurrencySettings } from "@/components/admin/settings/CurrencySettings";
import { SettingsForm } from "@/components/admin/settings/SettingsForm";
import { StoreNameForm } from "@/components/admin/settings/StoreNameForm";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { routing } from "@/i18n/routing";
import { requireAdminPage } from "@/lib/admin/access";
import { getCurrencySettings } from "@/lib/admin/currencies";
import { getStoreProfileEditor } from "@/lib/admin/store-profile";
import { loadStoreSettings } from "@/lib/settings";
import { DEFAULT_STORE_SETTINGS } from "@/lib/validation/settings";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.settings" });
  return { title: t("title") };
}

/** In-page sections, in page order (anchor id → label key). */
const SECTIONS = [
  { anchor: "store-name", label: "storeName" },
  { anchor: "delivery", label: "delivery" },
  { anchor: "currencies", label: "currencies" },
  { anchor: "locale-currencies", label: "localeCurrencies" },
] as const;

/**
 * /admin/settings (ADMIN only): store name per language, delivery pricing (USD),
 * low-stock threshold and status emails, display currencies and the currency of
 * each language. Every form saves on its own; saved changes revalidate the storefront.
 */
export default async function SettingsPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const user = await requireAdminPage(locale, "/admin/settings");

  // Uncached reads: the forms must start from what is stored right now.
  const [settings, storeProfile, currencies, t] = await Promise.all([
    loadStoreSettings(),
    getStoreProfileEditor(user),
    getCurrencySettings(user),
    getTranslations("admin.settings"),
  ]);

  return (
    <>
      <PageHeader title={t("title")} description={t("description")} breadcrumbs={[{ label: t("title") }]} />
      <nav aria-label={t("sectionsLabel")} className="mb-5 max-w-4xl">
        <ul className="flex flex-wrap gap-2">
          {SECTIONS.map((section) => (
            <li key={section.anchor} className="min-w-0">
              <a
                href={`#${section.anchor}`}
                className="inline-flex max-w-full items-center rounded-sm border border-border bg-surface px-3 py-1.5 text-sm text-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                <span className="truncate">{t(`sections.${section.label}`)}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="max-w-4xl space-y-6">
        <StoreNameForm initial={storeProfile} />
        <SettingsForm initial={settings} defaults={{ ...DEFAULT_STORE_SETTINGS }} />
        <CurrencySettings initial={currencies} />
      </div>
    </>
  );
}
