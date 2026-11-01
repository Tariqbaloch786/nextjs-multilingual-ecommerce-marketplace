import { ArrowRight, CircleCheckBig, Inbox, Languages, MessageCircleQuestion, MessagesSquare, PackageOpen, ShoppingBag, Star, type LucideIcon } from "lucide-react";
import Image from "next/image";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import { OrderStatusBadge } from "@/components/orders/OrderStatusBadge";
import { getLocaleConfig } from "@/config/site";
import { Link } from "@/i18n/navigation";
import type { DashboardData } from "@/lib/admin/dashboard";
import { formatMoney } from "@/lib/money";

/**
 * Dashboard cards rendered on the server (no "use client": next-intl hooks
 * work in non-async server components). Data comes from getDashboard().
 */

export function DashboardCard({
  id,
  title,
  description,
  action,
  children,
  className,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  action?: { href: string; label: string };
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-labelledby={id} className={`flex min-w-0 flex-col rounded-md border border-border bg-surface ${className ?? ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 id={id} className="text-base font-semibold">
            {title}
          </h2>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        {action && (
          <Link
            href={action.href}
            className="inline-flex items-center gap-1 rounded-sm text-sm font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {action.label}
            <ArrowRight aria-hidden="true" className="size-4 rtl:-scale-x-100" />
          </Link>
        )}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </section>
  );
}

export function LatestOrdersCard({ orders, isAdmin }: { orders: DashboardData["latestOrders"]; isAdmin: boolean }) {
  const t = useTranslations("admin.dashboard.latestOrders");
  const format = useFormatter();
  const locale = useLocale();
  return (
    <DashboardCard id="dashboard-latest-orders" title={t("title")} description={isAdmin ? undefined : t("sellerNote")} action={{ href: "/admin/orders", label: t("all") }}>
      {orders.length === 0 ? (
        <EmptyState compact icon={ShoppingBag} title={t("empty")} />
      ) : (
        <ul className="divide-y divide-border">
          {orders.map((order) => (
            <li key={order.number}>
              <Link
                href={`/admin/orders/${encodeURIComponent(order.number)}`}
                className="flex min-w-0 items-center gap-3 px-4 py-2.5 hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700"
              >
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-2 text-sm">
                    <span className="font-semibold tabular-nums">{order.number}</span>
                    <span className="truncate text-muted-foreground">{order.recipientName}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {format.dateTime(new Date(order.createdAt), { dateStyle: "medium", timeStyle: "short" })} · {t("items", { count: order.itemsCount })}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-sm font-semibold tabular-nums">{formatMoney(order.amount, order.displayCurrency, locale)}</span>
                  <OrderStatusBadge status={order.status} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </DashboardCard>
  );
}

export function TopProductsCard({ products, currency }: { products: DashboardData["topProducts"]; currency: string }) {
  const t = useTranslations("admin.dashboard.topProducts");
  const format = useFormatter();
  return (
    <DashboardCard id="dashboard-top-products" title={t("title")} description={t("description")} action={{ href: "/admin/products?sort=sold.desc", label: t("all") }}>
      {products.length === 0 ? (
        <EmptyState compact icon={PackageOpen} title={t("empty")} />
      ) : (
        <ol className="divide-y divide-border">
          {products.map((product, index) => {
            const thumb = product.thumbUrl ?? product.imageUrl;
            return (
              <li key={product.id}>
                <Link
                  href={`/admin/products/${product.id}`}
                  className="flex min-w-0 items-center gap-3 px-4 py-2.5 hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700"
                >
                  <span className="w-5 shrink-0 text-end text-xs font-medium text-muted-foreground tabular-nums">{format.number(index + 1)}</span>
                  {thumb ? (
                    <Image src={thumb} alt="" width={40} height={40} unoptimized={thumb.startsWith("/uploads/")} className="size-10 shrink-0 rounded-sm object-cover" />
                  ) : (
                    <span aria-hidden="true" className="size-10 shrink-0 rounded-sm bg-surface-muted" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">
                      {product.brand && <span className="font-semibold">{product.brand} / </span>}
                      {product.name}
                    </p>
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span>{product.sku}</span>
                      <span className="inline-flex items-center gap-0.5">
                        <Star aria-hidden="true" className="size-3 fill-amber-400 text-amber-400" />
                        <span className="sr-only">{t("rating")}</span>
                        {format.number(product.rating, { maximumFractionDigits: 1, minimumFractionDigits: 1 })}
                      </span>
                      {!product.isActive && <StatusBadge>{t("inactive")}</StatusBadge>}
                    </p>
                  </div>
                  <div className="max-w-[40%] shrink-0 text-end wrap-break-word">
                    <p className="text-sm font-semibold tabular-nums">{t("sold", { count: product.soldCount })}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">{format.number(product.price, { style: "currency", currency })}</p>
                  </div>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </DashboardCard>
  );
}

function AttentionRow({ icon: Icon, label, count, href, tone }: { icon: LucideIcon; label: string; count: number; href: string; tone: "warning" | "info" }) {
  const format = useFormatter();
  return (
    <li>
      <Link
        href={href}
        className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700"
      >
        <span className={`flex size-8 shrink-0 items-center justify-center rounded-sm ${count > 0 ? (tone === "warning" ? "bg-amber-50 text-amber-700" : "bg-sky-50 text-sky-700") : "bg-surface-muted text-muted-foreground"}`}>
          <Icon aria-hidden="true" className="size-4" />
        </span>
        <span className="min-w-0 flex-1 text-sm wrap-break-word">{label}</span>
        <span className={`text-sm font-semibold tabular-nums ${count > 0 ? "text-foreground" : "text-muted-foreground"}`}>
          {format.number(count)}
        </span>
        <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100" />
      </Link>
    </li>
  );
}

export function NeedsAttentionCard({ data }: { data: Pick<DashboardData, "moderation" | "translations" | "isAdmin"> }) {
  const t = useTranslations("admin.dashboard.attention");
  const format = useFormatter();
  const { moderation, translations } = data;
  const total = moderation.pendingReviews + moderation.pendingQuestions + moderation.unansweredQuestions + translations.missing + translations.needsReview;
  return (
    <DashboardCard id="dashboard-attention" title={t("title")} description={total === 0 ? undefined : t("description")}>
      {total === 0 && (
        <p className="flex items-center gap-2 border-b border-border px-4 py-3 text-sm text-green-800">
          <CircleCheckBig aria-hidden="true" className="size-4 shrink-0" />
          {t("allClear")}
        </p>
      )}
      <ul className="divide-y divide-border">
        <AttentionRow icon={Inbox} tone="warning" label={t("pendingReviews")} count={moderation.pendingReviews} href="/admin/reviews?status=pending" />
        <AttentionRow icon={MessagesSquare} tone="warning" label={t("pendingQuestions")} count={moderation.pendingQuestions} href="/admin/questions?status=pending" />
        <AttentionRow icon={MessageCircleQuestion} tone="info" label={t("unansweredQuestions")} count={moderation.unansweredQuestions} href="/admin/questions?status=unanswered" />
        <AttentionRow icon={Languages} tone="warning" label={t("missingTranslations")} count={translations.missing} href="/admin/translations?status=missing" />
        <AttentionRow icon={Languages} tone="info" label={t("needsReview")} count={translations.needsReview} href="/admin/translations?status=needsReview" />
      </ul>
      <div className="border-t border-border px-4 py-3">
        <p className="mb-2 flex items-baseline justify-between gap-2 text-xs font-medium text-muted-foreground">
          <span>{data.isAdmin ? t("completion") : t("completionSeller")}</span>
          <span className="tabular-nums">{format.number(translations.percent / 100, { style: "percent" })}</span>
        </p>
        <ul className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
          {translations.locales.map((entry) => {
            const config = getLocaleConfig(entry.locale);
            const label = t("localeCompletion", { language: config.nativeName, percent: format.number(entry.percent / 100, { style: "percent" }) });
            return (
              <li key={entry.locale}>
                <Link
                  href={entry.isSource ? "/admin/translations?locale=en" : `/admin/translations?locale=${entry.locale}`}
                  aria-label={label}
                  className="group block rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >
                  <span className="flex items-baseline justify-between gap-2 text-xs">
                    <span lang={entry.locale} className="truncate group-hover:underline">
                      {config.nativeName}
                    </span>
                    <span className="text-muted-foreground tabular-nums">{format.number(entry.percent / 100, { style: "percent" })}</span>
                  </span>
                  <span aria-hidden="true" className="mt-1 block h-1.5 overflow-hidden rounded-full bg-brand-100">
                    <span className="block h-full rounded-full bg-brand-600" style={{ inlineSize: `${Math.max(0, Math.min(100, entry.percent))}%` }} />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </DashboardCard>
  );
}
