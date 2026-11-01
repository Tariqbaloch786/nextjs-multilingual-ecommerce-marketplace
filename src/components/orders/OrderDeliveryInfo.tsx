import { useLocale, useTranslations } from "next-intl";
import { countryName } from "@/components/address/address-values";
import type { LocaleCode } from "@/config/site";
import type { DeliverySnapshot } from "@/lib/order-types";

type Props = {
  delivery: DeliverySnapshot;
  /** Language of the snapshot texts (`OrderDetailsDto.locale`). */
  snapshotLocale: LocaleCode;
};

/**
 * Where the order goes, from the snapshot taken at placement: the pickup
 * point (name, address, opening hours in the order's language) or the courier
 * address (country name in the viewer's language). Server- and client-safe.
 */
export function OrderDeliveryInfo({ delivery, snapshotLocale }: Props) {
  const t = useTranslations("orders.delivery");
  const tMethod = useTranslations("deliveryMethod");
  const tLines = useTranslations("addressForm.lines");
  const viewerLocale = useLocale();
  const lang = snapshotLocale === viewerLocale ? undefined : snapshotLocale;

  return (
    <div className="text-sm">
      <p className="font-semibold">{tMethod(delivery.method)}</p>
      {delivery.method === "PICKUP" ? (
        <div lang={lang} className="mt-1 space-y-0.5 wrap-break-word">
          {delivery.name && <p>{delivery.name}</p>}
          {delivery.address && <p className="text-muted-foreground">{delivery.address}</p>}
          {delivery.hours && <p className="text-muted-foreground">{t("hours", { hours: delivery.hours })}</p>}
        </div>
      ) : (
        <div className="mt-1 space-y-0.5 wrap-break-word">
          <p>{tLines("street", { street: delivery.street, building: delivery.building })}</p>
          {delivery.apartment && <p>{tLines("apartment", { apartment: delivery.apartment })}</p>}
          <p>{tLines("city", { postalCode: delivery.postalCode, city: delivery.city })}</p>
          {delivery.country && <p>{countryName(viewerLocale, delivery.country)}</p>}
          {delivery.comment && <p className="text-muted-foreground">{t("comment", { comment: delivery.comment })}</p>}
        </div>
      )}
    </div>
  );
}
