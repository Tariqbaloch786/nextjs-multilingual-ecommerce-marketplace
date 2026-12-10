import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { staticParams } from "@/lib/build-phase";
import { pageMetadata } from "@/lib/seo/page-metadata";

/**
 * Placeholder pages for footer / header destinations that later phases build
 * (help, delivery, seller pages, …). Each one shows its translated title so
 * the shell is fully navigable in every locale. Login, checkout and the
 * account area have real routes (login/, checkout/, account/).
 */
const PAGE_TITLES = {
  help: "footer.help",
  faq: "footer.faq",
  "track-order": "footer.trackOrder",
  delivery: "footer.delivery",
  returns: "footer.returns",
  payment: "footer.payment",
  "pickup-points": "footer.pickupPoints",
  sell: "footer.becomeSeller",
  "seller-login": "footer.sellerLogin",
  advertising: "footer.advertising",
  affiliate: "footer.affiliate",
  brands: "footer.brands",
  about: "footer.about",
  careers: "footer.careers",
  press: "footer.press",
  contacts: "footer.contacts",
  privacy: "footer.privacy",
  terms: "footer.terms",
} as const;

type PageSlug = keyof typeof PAGE_TITLES;

const isPageSlug = (value: string): value is PageSlug => Object.hasOwn(PAGE_TITLES, value);

type Props = {
  params: Promise<{ locale: string; page: string }>;
};

export function generateStaticParams() {
  return staticParams(() => routing.locales.flatMap((locale) => Object.keys(PAGE_TITLES).map((page) => ({ locale, page }))));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, page } = await params;
  if (!hasLocale(routing.locales, locale) || !isPageSlug(page)) return {};
  const t = await getTranslations({ locale });
  // "Coming soon" placeholders: no content of their own yet, so noindex (links are followed).
  return pageMetadata({ locale, path: `/${page}`, title: t(PAGE_TITLES[page]), robots: "noindex" });
}

export default async function PlaceholderPage({ params }: Props) {
  const { locale, page } = await params;
  if (!hasLocale(routing.locales, locale) || !isPageSlug(page)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations();

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <div className="mx-auto max-w-md rounded-md border border-border bg-surface p-8 text-center">
        <h1 className="text-2xl font-bold tracking-tight">{t(PAGE_TITLES[page])}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("placeholder.comingSoon")}</p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center justify-center rounded-sm bg-brand-700 px-4 py-2 text-sm font-medium text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t("placeholder.backHome")}
        </Link>
      </div>
    </div>
  );
}
