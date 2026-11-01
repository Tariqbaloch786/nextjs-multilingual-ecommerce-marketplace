import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";

/**
 * Dashboard metric tile (no "use client": works in server and client
 * components; next-intl hooks are fine in non-async server components).
 *
 * ```tsx
 * <KpiCard label={t("dashboard.revenue")} value={format.number(revenue, { style: "currency", currency })}
 *   delta={0.124} deltaLabel={t("dashboard.vsPrevious")} icon={Wallet} href="/admin/orders" />
 * ```
 * `delta` is a FRACTION (0.124 = +12.4 %), formatted as a signed percent.
 */
export interface KpiCardProps {
  label: string;
  /** Pre-formatted value (use the next-intl formatter). */
  value: ReactNode;
  icon?: LucideIcon;
  /** Change vs the previous period as a fraction; null/undefined hides the trend row. */
  delta?: number | null;
  /** Context of the delta, e.g. "vs previous 30 days". */
  deltaLabel?: string;
  /** Whether an increase is good (green) — false for e.g. cancellations or refunds. Default true. */
  positiveIsGood?: boolean;
  /** Small text under the value (e.g. "12 pending"). */
  hint?: ReactNode;
  /** Makes the whole card a link (locale-aware). */
  href?: string;
  /** Skeleton instead of the value. */
  loading?: boolean;
  className?: string;
}

export function KpiCard({ label, value, icon: Icon, delta, deltaLabel, positiveIsGood = true, hint, href, loading = false, className }: KpiCardProps) {
  const t = useTranslations("admin.common");
  const format = useFormatter();
  const hasDelta = typeof delta === "number" && Number.isFinite(delta);
  const direction = !hasDelta || delta === 0 ? "flat" : delta > 0 ? "up" : "down";
  const good = direction === "flat" ? null : (direction === "up") === positiveIsGood;
  const TrendIcon = direction === "up" ? ArrowUpRight : direction === "down" ? ArrowDownRight : Minus;
  const trendColor = good === null ? "text-muted-foreground" : good ? "text-green-700" : "text-danger";

  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm font-medium text-muted-foreground">{label}</p>
        {Icon && (
          <span className="flex size-9 shrink-0 items-center justify-center rounded-sm bg-brand-50 text-brand-700">
            <Icon aria-hidden="true" className="size-[18px]" />
          </span>
        )}
      </div>
      {loading ? (
        <div aria-hidden="true" className="mt-2 h-8 w-28 animate-pulse rounded-sm bg-surface-muted motion-reduce:animate-none" />
      ) : (
        <p className="mt-1 text-2xl font-bold tracking-tight wrap-break-word text-foreground tabular-nums">{value}</p>
      )}
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      {hasDelta && !loading && (
        <p className={`mt-2 flex flex-wrap items-center gap-1 text-xs font-medium ${trendColor}`}>
          <TrendIcon aria-hidden="true" className="size-3.5 rtl:-scale-x-100" />
          <span className="sr-only">{t(`trend.${direction}`)}</span>
          <span className="tabular-nums">{format.number(delta, { style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" })}</span>
          {deltaLabel && <span className="font-normal text-muted-foreground">{deltaLabel}</span>}
        </p>
      )}
    </>
  );

  const card = `block rounded-md border border-border bg-surface p-4 ${className ?? ""}`;
  return href ? (
    <Link href={href} className={`${card} transition-colors hover:border-brand-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700`}>
      {body}
    </Link>
  ) : (
    <div className={card}>{body}</div>
  );
}
