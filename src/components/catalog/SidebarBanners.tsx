import Image from "next/image";
import { getTranslations } from "next-intl/server";
import { BannerLink } from "@/components/home/BannerLink";
import type { BannerDto } from "@/lib/i18n-db";

type Props = {
  /** Active, scheduled `sidebar` banners from getBanners(locale, "sidebar"), in display order. */
  banners: BannerDto[];
};

/**
 * Promo cards in the category page sidebar, below the filters (server
 * component, passed to CatalogShell's `sidebar` slot). Desktop only: hidden
 * below lg, where the filters live in a bottom sheet. Each card is one link:
 * banner image (4:3), title and subtitle from the banner translation.
 */
export async function SidebarBanners({ banners }: Props) {
  if (banners.length === 0) return null;
  const t = await getTranslations("catalog.sidebar");

  return (
    <section aria-labelledby="catalog-sidebar-offers" className="mt-6 hidden border-t border-border pt-4 lg:block">
      <h2 id="catalog-sidebar-offers" className="mb-3 text-sm font-bold">
        {t("title")}
      </h2>
      <ul className="space-y-3">
        {banners.map((banner) => (
          <li key={banner.id}>
            <BannerLink
              linkUrl={banner.linkUrl}
              className="group block overflow-hidden rounded-md border border-border bg-surface transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              <span className="relative block aspect-[4/3] overflow-hidden bg-surface-muted">
                <Image
                  src={banner.imageUrl}
                  alt=""
                  fill
                  sizes="288px"
                  className="object-cover transition-transform duration-300 group-hover:scale-105 motion-reduce:transition-none"
                />
              </span>
              <span className="block p-3">
                <span className="line-clamp-2 text-sm leading-snug font-semibold wrap-break-word group-hover:text-brand-700">{banner.title}</span>
                {banner.subtitle && <span className="mt-1 line-clamp-3 text-xs text-muted-foreground wrap-break-word">{banner.subtitle}</span>}
              </span>
            </BannerLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
