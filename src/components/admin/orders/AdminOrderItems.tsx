import { ExternalLink, Pencil } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import type { LocaleCode } from "@/config/site";
import { Link } from "@/i18n/navigation";
import type { AdminOrderItemDto } from "@/lib/admin/orders";
import { formatMoney, type DisplayCurrency } from "@/lib/money";

type Props = {
  items: readonly AdminOrderItemDto[];
  /** The order's snapshot currency (`displayCurrency`): the line amounts are already in it. */
  currency: DisplayCurrency;
  /** Language of the snapshots (the order locale); tagged with `lang` when it differs from the admin language. */
  snapshotLocale: LocaleCode;
};

const linkClass =
  "inline-flex min-h-8 items-center gap-1 rounded-xs text-xs font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

/**
 * Ordered lines for staff: snapshot image, "**Brand** / Name", variant, seller,
 * current SKU, quantity × unit price (list price struck through), line total,
 * and links to the product editor (when the viewer may edit it) and to the
 * storefront page (while the product is sold). Server- and client-safe.
 */
export function AdminOrderItems({ items, currency, snapshotLocale }: Props) {
  const t = useTranslations("admin.orders.detail");
  const tOrders = useTranslations("orders");
  const viewerLocale = useLocale();
  const lang = snapshotLocale === viewerLocale ? undefined : snapshotLocale;
  const money = (value: number) => formatMoney(value, currency, viewerLocale);

  return (
    <ul className="divide-y divide-border">
      {items.map((item) => (
        <li key={item.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
          <span className="relative block aspect-[3/4] w-14 shrink-0 overflow-hidden rounded-sm bg-surface-muted">
            {item.imageUrl && <Image src={item.imageUrl} alt="" fill sizes="56px" className="object-cover" />}
          </span>
          <div className="min-w-0 flex-1">
            <p lang={lang} className="text-sm wrap-break-word">
              {item.brand && <span className="font-semibold">{item.brand} / </span>}
              {item.name}
            </p>
            {item.variant && (
              <p lang={lang} className="mt-0.5 text-xs text-muted-foreground wrap-break-word">
                {item.variant}
              </p>
            )}
            <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
              {item.sku && <span className="font-mono">{t("sku", { sku: item.sku })}</span>}
              {item.seller && <span className="wrap-break-word">{tOrders("seller", { seller: item.seller })}</span>}
              {!item.storeSlug && <span>{tOrders("productUnavailable")}</span>}
            </p>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <p className="text-sm text-muted-foreground">
                {tOrders("quantityTimesPrice", { quantity: item.quantity, price: money(item.unitPrice) })}
                {item.basePrice > item.unitPrice && (
                  <s className="ms-2 text-xs">
                    <span className="sr-only">{tOrders("priceWas")} </span>
                    {money(item.basePrice)}
                  </s>
                )}
              </p>
              <p className="text-sm font-semibold">{money(item.lineTotal)}</p>
            </div>
            {(item.editable || item.storeSlug) && (
              <p className="mt-1 flex flex-wrap gap-x-4">
                {item.editable && (
                  <Link href={`/admin/products/${item.productId}`} className={linkClass}>
                    <Pencil aria-hidden="true" className="size-3.5" />
                    {t("editProduct")}
                  </Link>
                )}
                {item.storeSlug && (
                  <Link href={`/p/${item.storeSlug}`} target="_blank" rel="noopener" className={linkClass}>
                    <ExternalLink aria-hidden="true" className="size-3.5" />
                    {t("viewOnStore")}
                    <span className="sr-only">{t("opensInNewTab")}</span>
                  </Link>
                )}
              </p>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
