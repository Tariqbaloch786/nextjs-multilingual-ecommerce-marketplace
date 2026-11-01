"use client";

import { BadgePercent, MapPin, Package, Truck } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useMoney } from "@/components/settings/CurrencyProvider";
import { useStoreSettings } from "@/components/settings/StoreSettingsProvider";
import { useCityStore } from "@/stores/city";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Pickup-point and courier dates derived from deliveryDays; the city opens the
 * global modal. The free-delivery threshold comes from the admin Settings
 * through the shop layout, already in the locale's display currency.
 */
export function DeliveryBox({ deliveryDays }: { deliveryDays: number }) {
  const t = useTranslations("delivery");
  const tCity = useTranslations("city");
  const format = useFormatter();
  const money = useMoney();
  const { deliveryFee, freeDeliveryThreshold } = useStoreSettings();
  const city = useCityStore((state) => state.city);
  const openModal = useCityStore((state) => state.openModal);

  const today = Date.now();
  const pickupDate = format.dateTime(new Date(today + deliveryDays * DAY_MS), { day: "numeric", month: "long" });
  const courierDate = format.dateTime(new Date(today + (deliveryDays + 1) * DAY_MS), { day: "numeric", month: "long" });
  // A fee of 0 or a threshold of 0 means delivery is always free: no "from X" line then.
  const showFreeFrom = deliveryFee > 0 && freeDeliveryThreshold > 0;

  return (
    <section aria-labelledby="delivery-box" className="rounded-md border border-border bg-surface p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 id="delivery-box" className="text-xs font-medium text-muted-foreground uppercase">
          {t("title")}
        </h2>
        <button
          type="button"
          onClick={openModal}
          className="inline-flex items-center gap-1 text-xs text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          <MapPin aria-hidden="true" className="size-3.5" />
          <span>{tCity(`names.${city}`)}</span>
          <span className="sr-only">. {t("changeCity")}</span>
        </button>
      </div>
      <ul className="mt-2 space-y-1.5">
        <li className="flex items-center gap-2">
          <Package aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span>
            {t("pickup")}: {tCity(`names.${city}`)}, {t("from", { date: pickupDate })}
          </span>
        </li>
        <li className="flex items-center gap-2">
          <Truck aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span>
            {t("courier")}: {t("from", { date: courierDate })}
          </span>
        </li>
        {showFreeFrom && (
          <li className="flex items-center gap-2 text-success">
            <BadgePercent aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 wrap-break-word">{t("freeOver", { amount: money.format(freeDeliveryThreshold, { trimWholeFraction: true }) })}</span>
          </li>
        )}
      </ul>
    </section>
  );
}
