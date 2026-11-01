import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";

/**
 * Link of a storefront banner (hero, strip, category sidebar). Banner.linkUrl is
 * null (→ home), a locale-less storefront path such as "/c/{id}", "/p/{id}" or
 * "/search?q=…" (next-intl's Link adds the shopper's locale; the numeric /c and /p
 * routes redirect to the localized slug) or an absolute https:// URL, which is
 * rendered as a plain anchor. The admin banner editor validates the value
 * (src/components/admin/banners/banner-form.ts).
 */
export function bannerHref(linkUrl: string | null): string {
  const value = linkUrl?.trim() ?? "";
  return value === "" ? "/" : value;
}

const isAbsoluteUrl = (href: string): boolean => /^https?:\/\//i.test(href);

type Props = {
  linkUrl: string | null;
  className?: string;
  tabIndex?: number;
  children: ReactNode;
};

export function BannerLink({ linkUrl, className, tabIndex, children }: Props) {
  const href = bannerHref(linkUrl);
  if (isAbsoluteUrl(href)) {
    return (
      <a href={href} rel="noopener noreferrer" className={className} tabIndex={tabIndex}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={className} tabIndex={tabIndex}>
      {children}
    </Link>
  );
}
