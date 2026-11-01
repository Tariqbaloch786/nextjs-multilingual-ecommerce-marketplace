"use client";

import { useFormatter, useTranslations } from "next-intl";
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs";
import { useTransition } from "react";
import { DEFAULT_PICKUP_STATUS, PICKUP_STATUS_VALUES, type PickupStatusView } from "@/components/admin/pickup/table-config";
import { Spinner } from "@/components/admin/ui/Spinner";

type Props = {
  /** Points per status matching the current search (from listAdminPickupPoints). */
  counts: { active: number; inactive: number };
};

const parsers = {
  status: parseAsStringLiteral(PICKUP_STATUS_VALUES).withDefault(DEFAULT_PICKUP_STATUS),
  page: parseAsString,
};

/**
 * Active | Inactive | All above the pickup points table. "Active" is the default
 * (no URL parameter), so deactivated points stay out of sight like at checkout;
 * "Inactive" lists them for reactivation. Toggle buttons (aria-pressed) with the
 * number of matching points; switching resets the page and re-renders on the server.
 */
export function PickupStatusTabs({ counts }: Props) {
  const t = useTranslations("admin.pickupPoints.statusTabs");
  const format = useFormatter();
  const [isPending, startTransition] = useTransition();
  const [{ status }, setParams] = useQueryStates(parsers, { shallow: false, history: "push", scroll: false, clearOnDefault: true, startTransition });

  const options: { value: PickupStatusView; label: string; count: number }[] = [
    { value: "active", label: t("active"), count: counts.active },
    { value: "inactive", label: t("inactive"), count: counts.inactive },
    { value: "all", label: t("all"), count: counts.active + counts.inactive },
  ];

  return (
    <div role="group" aria-label={t("label")} aria-busy={isPending || undefined} className="flex flex-wrap items-center gap-1 rounded-md border border-border bg-surface p-1 sm:w-fit">
      {options.map((option) => {
        const selected = option.value === status;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => {
              if (!selected) void setParams({ status: option.value, page: null });
            }}
            className={`inline-flex min-h-9 flex-1 items-center justify-center gap-2 rounded-sm px-3 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-700 sm:flex-none ${
              selected ? "bg-brand-50 text-brand-800" : "text-muted-foreground hover:bg-surface-muted hover:text-foreground"
            }`}
          >
            {option.label}
            {/* While the chosen view loads, a spinner replaces its count. */}
            {isPending && selected ? (
              <Spinner className="size-3.5" />
            ) : (
              <span className={`min-w-6 rounded-full px-1.5 text-center text-xs tabular-nums ${selected ? "bg-brand-100 text-brand-800" : "bg-surface-muted text-muted-foreground"}`}>
                {format.number(option.count)}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
