import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import type { LocaleCode } from "@/config/site";
import { Link } from "@/i18n/navigation";
import { formatMoney, type DisplayCurrency } from "@/lib/money";
import type { OrderItemDto } from "@/lib/order-types";

type Props = {
  items: readonly OrderItemDto[];
  /** The order's snapshot currency (what the shopper was charged in; `displayCurrency` of the order DTO). */
  currency: DisplayCurrency;
  /** Language of the item snapshots (`OrderDetailsDto.locale`); marked with `lang` when it differs from the page. */
  snapshotLocale: LocaleCode;
  className?: string;
};

/**
 * Ordered items: image, "**Brand** / Name" (linked to the product while it is
 * still sold), variant, seller, quantity × unit price (list price struck
 * through when it was discounted) and the line total. Server- and client-safe.
 */
export function OrderItemsList({ items, currency, snapshotLocale, className = "" }: Props) {
  const t = useTranslations("orders");
  const viewerLocale = useLocale();
  const lang = snapshotLocale === viewerLocale ? undefined : snapshotLocale;
  const money = (value: number) => formatMoney(value, currency, viewerLocale);

  return (
    <ul className={`divide-y divide-border ${className}`}>
      {items.map((item) => {
        const href = item.slug ? `/p/${item.slug}` : null;
        const title = (
          <span lang={lang}>
            {item.brand && <span className="font-semibold">{item.brand} / </span>}
            {item.name}
          </span>
        );
        const image = (
          <span className="relative block aspect-[3/4] w-16 overflow-hidden rounded-sm bg-surface-muted">
            {item.imageUrl && <Image src={item.imageUrl} alt="" fill sizes="64px" className="object-cover" />}
          </span>
        );
        return (
          <li key={item.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
            {href ? (
              // The title link below is the accessible one; the image is a mouse/touch shortcut.
              <Link href={href} tabIndex={-1} aria-hidden="true" className="shrink-0">
                {image}
              </Link>
            ) : (
              <span className="shrink-0">{image}</span>
            )}
            <div className="min-w-0 flex-1">
              {href ? (
                <Link
                  href={href}
                  className="line-clamp-2 rounded-xs text-sm wrap-break-word hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >
                  {title}
                </Link>
              ) : (
                <p className="line-clamp-2 text-sm wrap-break-word">{title}</p>
              )}
              {item.variant && (
                <p lang={lang} className="mt-0.5 text-xs text-muted-foreground wrap-break-word">
                  {item.variant}
                </p>
              )}
              {item.seller && <p className="mt-0.5 text-xs text-muted-foreground wrap-break-word">{t("seller", { seller: item.seller })}</p>}
              {!href && <p className="mt-0.5 text-xs text-muted-foreground">{t("productUnavailable")}</p>}
              <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <p className="text-sm text-muted-foreground">
                  {t("quantityTimesPrice", { quantity: item.quantity, price: money(item.unitPrice) })}
                  {item.basePrice > item.unitPrice && (
                    <s className="ms-2 text-xs">
                      <span className="sr-only">{t("priceWas")} </span>
                      {money(item.basePrice)}
                    </s>
                  )}
                </p>
                <p className="text-sm font-semibold">{money(item.lineTotal)}</p>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
