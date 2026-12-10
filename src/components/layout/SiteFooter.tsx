import { Apple, Banknote, CreditCard, MessageCircle, Play, Send, Share2, Smartphone, Wallet } from "lucide-react";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { DEFAULT_LOCALE, isLocaleCode } from "@/config/site";
import { Link } from "@/i18n/navigation";
import { getStoreName } from "@/lib/store-name";

type FooterKey = Parameters<Awaited<ReturnType<typeof getTranslations<"footer">>>>[0];

const COLUMNS: { title: FooterKey; links: { key: FooterKey; href: string }[] }[] = [
  {
    title: "forBuyers",
    links: [
      { key: "help", href: "/help" },
      { key: "faq", href: "/faq" },
      { key: "trackOrder", href: "/track-order" },
      { key: "delivery", href: "/delivery" },
      { key: "returns", href: "/returns" },
      { key: "payment", href: "/payment" },
      { key: "pickupPoints", href: "/pickup-points" },
    ],
  },
  {
    title: "forSellers",
    links: [
      { key: "becomeSeller", href: "/sell" },
      { key: "sellerLogin", href: "/seller-login" },
      { key: "advertising", href: "/advertising" },
    ],
  },
  {
    title: "partners",
    links: [
      { key: "affiliate", href: "/affiliate" },
      { key: "brands", href: "/brands" },
    ],
  },
  {
    title: "company",
    links: [
      { key: "about", href: "/about" },
      { key: "careers", href: "/careers" },
      { key: "press", href: "/press" },
      { key: "contacts", href: "/contacts" },
      { key: "privacy", href: "/privacy" },
      { key: "terms", href: "/terms" },
    ],
  },
];

/** Social networks are proper nouns; icons are neutral placeholders until brand assets exist. */
const SOCIAL = [
  { network: "Telegram", icon: Send },
  { network: "Instagram", icon: Share2 },
  { network: "YouTube", icon: Play },
  { network: "Facebook", icon: MessageCircle },
];

export async function SiteFooter() {
  const [t, format, locale] = await Promise.all([getTranslations("footer"), getFormatter(), getLocale()]);
  // The request locale is always a storefront locale here (the shop layout validated it).
  const storeName = await getStoreName(isLocaleCode(locale) ? locale : DEFAULT_LOCALE);
  const year = format.number(new Date().getFullYear(), { useGrouping: false });

  const payments = [
    { icon: CreditCard, label: t("payCard") },
    { icon: Wallet, label: t("payWallet") },
    { icon: Banknote, label: t("payCash") },
    { icon: Smartphone, label: t("payMobile") },
  ];

  return (
    <footer className="mt-12 border-t border-border bg-surface-muted">
      <div className="mx-auto max-w-7xl px-4 py-10">
        <div className="grid grid-cols-2 gap-8 md:grid-cols-4 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
          {COLUMNS.map((column) => (
            <nav key={column.title} aria-labelledby={`footer-${column.title}`}>
              <h2 id={`footer-${column.title}`} className="mb-3 text-sm font-bold">
                {t(column.title)}
              </h2>
              {/* 28 px tall links (WCAG target size, with room to spare) on the same 28 px rhythm as before. */}
              <ul>
                {column.links.map((link) => (
                  <li key={link.key}>
                    <Link
                      href={link.href}
                      className="inline-block py-1 text-sm text-muted-foreground hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                    >
                      {t(link.key)}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}

          <div className="col-span-2 md:col-span-4 lg:col-span-1">
            <h2 className="mb-3 text-sm font-bold">{t("downloadApp")}</h2>
            <div className="flex flex-wrap gap-2 lg:flex-col">
              {[
                { icon: Apple, label: t("appStore") },
                { icon: Play, label: t("googlePlay") },
              ].map(({ icon: Icon, label }) => (
                // Placeholder badges until the apps exist: plain text, not links (nothing to open or tap).
                <span
                  key={label}
                  className="inline-flex items-center gap-2 rounded-sm border border-foreground/80 bg-foreground px-3 py-1.5 text-xs font-medium text-background"
                >
                  <Icon aria-hidden="true" className="size-4" />
                  <span>{label}</span>
                </span>
              ))}
            </div>

            <h2 className="mt-6 mb-3 text-sm font-bold">{t("followUs")}</h2>
            <ul className="flex gap-2">
              {SOCIAL.map(({ network, icon: Icon }) => (
                <li key={network}>
                  <a
                    href="#"
                    aria-label={t("followOn", { network })}
                    className="flex size-9 items-center justify-center rounded-full border border-border bg-surface text-muted-foreground hover:border-brand-300 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-700"
                  >
                    <Icon aria-hidden="true" className="size-4" />
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-4 border-t border-border pt-6 md:flex-row md:items-center md:justify-between">
          <ul className="flex flex-wrap items-center gap-2" aria-label={t("paymentMethods")}>
            <li className="me-1 text-xs text-muted-foreground">{t("paymentMethods")}</li>
            {payments.map(({ icon: Icon, label }) => (
              <li
                key={label}
                className="inline-flex items-center gap-1.5 rounded-sm border border-border bg-surface px-2 py-1 text-xs text-muted-foreground"
              >
                <Icon aria-hidden="true" className="size-4" />
                <span>{label}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{t("copyright", { year, storeName })}</p>
        </div>
      </div>
    </footer>
  );
}
