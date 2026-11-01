"use client";

import { BarChart3, Table2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import type { DailyPoint } from "@/lib/admin/dashboard";

/**
 * Revenue and orders for the last 30 UTC days. Two small charts that share
 * the time axis and a synchronised tooltip (hovering either shows both values
 * for that day) — revenue columns on top, orders as a line below — instead of
 * one chart with two y-scales, whose arbitrary alignment would suggest a
 * relation that is not in the data. "Table" shows the same numbers as an
 * accessible table (screen readers always get the table: the charts are
 * aria-hidden).
 */
const SERIES = "var(--color-brand-600)";
const GRID = "var(--color-border)";
const INK = "var(--color-muted-foreground)";
const AXIS_WIDTH = 64;
const SYNC_ID = "admin-dashboard-30d";
const CHART_MARGIN = { top: 8, right: 8, bottom: 0, left: 0 }; // logical-ok: SVG plot margins in screen coordinates (recharts API)

/** Date of a "YYYY-MM-DD" UTC day key (midday, so no time zone moves it to another day). */
const dayDate = (key: string): Date => new Date(`${key}T12:00:00.000Z`);

export function SalesChart({ daily, currency }: { daily: DailyPoint[]; currency: string }) {
  const t = useTranslations("admin.dashboard.chart");
  const format = useFormatter();
  const [view, setView] = useState<"chart" | "table">("chart");
  const tableId = useId();
  const money = (value: number) => format.number(value, { style: "currency", currency });
  const compactMoney = (value: number) => format.number(value, { style: "currency", currency, notation: "compact", maximumFractionDigits: value >= 1000 ? 1 : 0 });
  const shortDay = (key: string) => format.dateTime(dayDate(key), { day: "numeric", month: "short", timeZone: "UTC" });
  const longDay = (key: string) => format.dateTime(dayDate(key), { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
  const totalRevenue = daily.reduce((sum, point) => sum + point.revenue, 0);
  const totalOrders = daily.reduce((sum, point) => sum + point.orders, 0);
  const empty = totalOrders === 0;

  function TooltipBody({ active, payload, label }: TooltipContentProps) {
    const point = payload?.[0]?.payload as DailyPoint | undefined;
    if (!active || !point) return null;
    return (
      <div className="rounded-sm border border-border bg-surface px-3 py-2 text-xs shadow-md">
        <p className="mb-1 font-medium text-muted-foreground">{longDay(String(label ?? point.date))}</p>
        <p className="flex items-center gap-2">
          <span aria-hidden="true" className="h-0.5 w-3 rounded-full" style={{ background: SERIES }} />
          <span className="text-sm font-semibold text-foreground tabular-nums">{money(point.revenue)}</span>
          <span className="text-muted-foreground">{t("revenue")}</span>
        </p>
        <p className="flex items-center gap-2">
          <span aria-hidden="true" className="h-0.5 w-3 rounded-full" style={{ background: SERIES }} />
          <span className="text-sm font-semibold text-foreground tabular-nums">{format.number(point.orders)}</span>
          <span className="text-muted-foreground">{t("orders")}</span>
        </p>
      </div>
    );
  }

  const xAxis = (hideTicks: boolean) => (
    <XAxis
      dataKey="date"
      tickFormatter={shortDay}
      tick={hideTicks ? false : { fill: INK, fontSize: 12 }}
      tickLine={false}
      axisLine={{ stroke: GRID }}
      minTickGap={24}
      height={hideTicks ? 4 : 28}
      interval="preserveStartEnd"
    />
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {t("summary", { revenue: money(totalRevenue), orders: totalOrders })}
        </p>
        <div role="group" aria-label={t("viewLabel")} className="inline-flex rounded-sm border border-border p-0.5">
          {(["chart", "table"] as const).map((key) => {
            const Icon = key === "chart" ? BarChart3 : Table2;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={view === key}
                aria-controls={key === "table" ? tableId : undefined}
                onClick={() => setView(key)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-xs px-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-700 ${
                  view === key ? "bg-brand-50 text-brand-800" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon aria-hidden="true" className="size-3.5" />
                {t(key === "chart" ? "showChart" : "showTable")}
              </button>
            );
          })}
        </div>
      </div>

      {view === "chart" && (
        <div aria-hidden="true" className="space-y-1">
          {empty && <p className="text-xs text-muted-foreground">{t("empty")}</p>}
          <p className="text-xs font-medium text-muted-foreground">{t("revenueTitle")}</p>
          <div className="h-52 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={daily} syncId={SYNC_ID} margin={CHART_MARGIN} barCategoryGap="18%" accessibilityLayer={false}>
                <CartesianGrid vertical={false} stroke={GRID} strokeWidth={1} />
                {xAxis(true)}
                <YAxis
                  width={AXIS_WIDTH}
                  tickFormatter={compactMoney}
                  tick={{ fill: INK, fontSize: 12 }}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                />
                <Tooltip content={TooltipBody} cursor={{ fill: "var(--color-brand-50)" }} isAnimationActive={false} />
                <Bar dataKey="revenue" fill={SERIES} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="pt-2 text-xs font-medium text-muted-foreground">{t("ordersTitle")}</p>
          <div className="h-36 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={daily} syncId={SYNC_ID} margin={CHART_MARGIN} accessibilityLayer={false}>
                <CartesianGrid vertical={false} stroke={GRID} strokeWidth={1} />
                {xAxis(false)}
                <YAxis width={AXIS_WIDTH} tick={{ fill: INK, fontSize: 12 }} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip content={TooltipBody} cursor={{ stroke: GRID, strokeWidth: 1 }} isAnimationActive={false} />
                <Line
                  dataKey="orders"
                  type="linear"
                  stroke={SERIES}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  dot={false}
                  activeDot={{ r: 4, fill: SERIES, stroke: "var(--color-surface)", strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div id={tableId} className={view === "table" ? "max-h-96 overflow-auto rounded-sm border border-border" : "sr-only"}>
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableCaption")}</caption>
          <thead className="sticky top-0 bg-surface-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-start font-medium">
                {t("date")}
              </th>
              <th scope="col" className="px-3 py-2 text-end font-medium">
                {t("revenue")}
              </th>
              <th scope="col" className="px-3 py-2 text-end font-medium">
                {t("orders")}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {[...daily].reverse().map((point) => (
              <tr key={point.date}>
                <th scope="row" className="px-3 py-1.5 text-start font-normal">
                  {longDay(point.date)}
                </th>
                <td className="px-3 py-1.5 text-end tabular-nums">{money(point.revenue)}</td>
                <td className="px-3 py-1.5 text-end tabular-nums">{format.number(point.orders)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-border font-semibold">
            <tr>
              <th scope="row" className="px-3 py-2 text-start">
                {t("total")}
              </th>
              <td className="px-3 py-2 text-end tabular-nums">{money(totalRevenue)}</td>
              <td className="px-3 py-2 text-end tabular-nums">{format.number(totalOrders)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
