"use client";

import { MapPin } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCityStore } from "@/stores/city";

/** Header trigger (pin + city name) for the global city modal. */
export function CitySelector() {
  const t = useTranslations("city");
  const tHeader = useTranslations("header");
  const city = useCityStore((state) => state.city);
  const openModal = useCityStore((state) => state.openModal);
  const open = useCityStore((state) => state.modalOpen);

  return (
    <button
      type="button"
      onClick={openModal}
      aria-haspopup="dialog"
      aria-expanded={open}
      className="inline-flex max-w-64 items-center gap-1.5 rounded-sm px-1 py-0.5 text-xs text-foreground hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
    >
      <MapPin aria-hidden="true" className="size-3.5 shrink-0 text-brand-700" />
      <span className="truncate">
        <span className="text-muted-foreground">{tHeader("deliveryTo")}</span> <span className="font-medium">{t(`names.${city}`)}</span>
      </span>
      <span className="sr-only">. {t("current", { city: t(`names.${city}`) })}</span>
    </button>
  );
}
