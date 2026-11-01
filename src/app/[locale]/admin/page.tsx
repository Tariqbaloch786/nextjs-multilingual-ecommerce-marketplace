import { AlertTriangle, Package, ShoppingCart, UserPlus, Wallet } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { DashboardCard, LatestOrdersCard, NeedsAttentionCard, TopProductsCard } from "@/components/admin/dashboard/DashboardCards";
import { SalesChart } from "@/components/admin/dashboard/SalesChart";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { KpiCard } from "@/components/admin/ui/KpiCard";
import { routing } from "@/i18n/routing";
import { requireStaffPage } from "@/lib/admin/access";
import { getDashboard } from "@/lib/admin/dashboard";

type Props = { params: Promise<{ locale: string }> };

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.dashboard" });
  return { title: t("title") };
}

/**
 * /admin — the dashboard (staff; sellers see their own numbers): KPIs, 30-day
 * revenue and orders, latest orders, best sellers and the "needs attention"
 * queues. Definitions are in src/lib/admin/dashboard.ts.
 */
export default async function AdminDashboardPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const user = await requireStaffPage(locale, "/admin");

  const [data, t, format] = await Promise.all([getDashboard(user, locale), getTranslations("admin.dashboard"), getFormatter()]);
  const money = (value: number) => format.number(value, { style: "currency", currency: data.currency });
  const vsPrevious = t("kpi.vsPrevious");
  const stock = data.lowStock;
  const today = data.daily[data.daily.length - 1]?.date ?? "";
  const firstDay = data.daily[0]?.date ?? "";

  return (
    <>
      <PageHeader
        title={t("title")}
        description={data.isAdmin ? t("description") : t("sellerDescription")}
        meta={<span className="text-xs text-muted-foreground">{t("updatedAt", { time: format.dateTime(new Date(data.generatedAt), { timeStyle: "short" }) })}</span>}
      />

      <div className="space-y-6">
        <section aria-label={t("kpi.label")} className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
          <KpiCard
            label={t("kpi.ordersToday")}
            value={format.number(data.ordersToday)}
            icon={ShoppingCart}
            hint={t("kpi.ordersHint", { count: data.orders30 })}
            href={`/admin/orders?created=${today}..${today}`}
          />
          <KpiCard
            label={data.isAdmin ? t("kpi.revenueToday") : t("kpi.salesToday")}
            value={money(data.revenueToday)}
            icon={Wallet}
            hint={data.isAdmin ? t("kpi.revenueHint") : t("kpi.salesHint")}
          />
          <KpiCard
            label={data.isAdmin ? t("kpi.revenue30") : t("kpi.sales30")}
            value={money(data.revenue30)}
            icon={Wallet}
            delta={data.revenueDelta}
            deltaLabel={vsPrevious}
            hint={data.revenueDelta === null ? t("kpi.noPrevious") : t("kpi.previous", { amount: money(data.revenuePrevious30) })}
          />
          {data.customers ? (
            <KpiCard
              label={t("kpi.newCustomers30")}
              value={format.number(data.customers.last30)}
              icon={UserPlus}
              delta={data.customers.delta}
              deltaLabel={vsPrevious}
              hint={t("kpi.customersToday", { count: data.customers.today })}
              href={`/admin/customers?role=CUSTOMER&joined=${firstDay}..`}
            />
          ) : (
            <KpiCard
              label={t("kpi.lowStock")}
              value={stock.threshold > 0 ? format.number(stock.variants) : t("kpi.lowStockOff")}
              icon={AlertTriangle}
              hint={stock.threshold > 0 ? t("kpi.lowStockHint", { products: stock.products, threshold: stock.threshold, outOfStock: stock.outOfStock }) : t("kpi.outOfStock", { count: stock.outOfStock })}
              href="/admin/products?lowStock=true"
            />
          )}
        </section>

        {data.customers && (
          <section aria-label={t("kpi.inventoryLabel")} className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label={t("kpi.lowStock")}
              value={stock.threshold > 0 ? format.number(stock.variants) : t("kpi.lowStockOff")}
              icon={AlertTriangle}
              hint={stock.threshold > 0 ? t("kpi.lowStockHint", { products: stock.products, threshold: stock.threshold, outOfStock: stock.outOfStock }) : t("kpi.outOfStock", { count: stock.outOfStock })}
              href={stock.threshold > 0 ? "/admin/products?lowStock=true" : "/admin/settings"}
            />
            <KpiCard
              label={t("kpi.newCustomersToday")}
              value={format.number(data.customers.today)}
              icon={UserPlus}
              hint={t("kpi.customersPrevious", { count: data.customers.previous30 })}
            />
            <KpiCard label={t("kpi.orders30")} value={format.number(data.orders30)} icon={Package} href={`/admin/orders?created=${firstDay}..${today}`} hint={t("kpi.averageOrder", { amount: money(data.orders30 > 0 ? data.revenue30 / data.orders30 : 0) })} />
          </section>
        )}

        <div className="grid gap-6 lg:grid-cols-3">
          <DashboardCard
            id="dashboard-chart"
            title={data.isAdmin ? t("chart.title") : t("chart.sellerTitle")}
            description={t("chart.description")}
            className="lg:col-span-2"
          >
            <div className="p-4">
              <SalesChart daily={data.daily} currency={data.currency} />
            </div>
          </DashboardCard>
          <NeedsAttentionCard data={data} />
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <LatestOrdersCard orders={data.latestOrders} isAdmin={data.isAdmin} />
          <TopProductsCard products={data.topProducts} currency={data.currency} />
        </div>
      </div>
    </>
  );
}
