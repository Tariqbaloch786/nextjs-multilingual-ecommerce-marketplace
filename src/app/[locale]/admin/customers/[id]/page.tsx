import { Ban, ExternalLink, Heart, History, MessageSquareText, Package, Wallet } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import type { ReactNode } from "react";
import { AuditLogPanel } from "@/components/admin/audit/AuditLogPanel";
import { CustomerActions } from "@/components/admin/customers/CustomerActions";
import { AccountStateBadge, RoleBadge } from "@/components/admin/customers/RoleBadge";
import { adminRoutes } from "@/components/admin/shell/nav";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { buttonClasses } from "@/components/admin/ui/Button";
import { KpiCard } from "@/components/admin/ui/KpiCard";
import { StatusBadge, type BadgeTone } from "@/components/admin/ui/StatusBadge";
import { AddressCard } from "@/components/address/AddressCard";
import { paymentDisplayStatus } from "@/components/orders/order-display";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/orders/OrderStatusBadge";
import { Stars } from "@/components/product/Stars";
import { getLocaleConfig } from "@/config/site";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { requireAdminPage } from "@/lib/admin/access";
import { getAdminCustomer, listSellerOptions, type ReviewModerationState } from "@/lib/admin/customers";

type Props = {
  params: Promise<{ locale: string; id: string }>;
};

/** A positive database id from the URL segment, or null. */
function parseId(raw: string): number | null {
  if (!/^\d{1,10}$/.test(raw)) return null;
  const id = Number(raw);
  return id > 0 && id <= 2_147_483_647 ? id : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  const parsed = parseId(id);
  if (!hasLocale(routing.locales, locale) || parsed === null) return {};
  // No name in the title: metadata is computed before the page's guard runs.
  const t = await getTranslations({ locale, namespace: "admin.customers.detail" });
  return { title: t("metaTitle", { id: parsed }) };
}

const STATE_TONES: Record<ReviewModerationState, BadgeTone> = { pending: "warning", approved: "success", hidden: "neutral" };

const linkClass =
  "inline-flex items-center gap-1 rounded-xs font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

function Card({ title, titleId, children, actions }: { title: string; titleId: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section aria-labelledby={titleId} className="min-w-0 rounded-md border border-border bg-surface p-4 md:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="text-base font-semibold wrap-break-word">
          {title}
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-end wrap-break-word">{children}</dd>
    </div>
  );
}

/**
 * /admin/customers/{id} (ADMIN only) — one account: profile and sign-in
 * methods, role and linked seller, block state, key figures, latest orders,
 * reviews (every moderation state) and saved addresses. Block / unblock and
 * role changes go through CustomerActions (refused for your own account).
 */
export default async function AdminCustomerPage({ params }: Props) {
  const { locale, id: rawId } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const viewer = await requireAdminPage(locale, `/admin/customers/${encodeURIComponent(rawId)}`);
  const id = parseId(rawId);
  if (id === null) notFound();

  const [customer, sellers, t, tCustomers, tShell, tMethod, tAudit, format] = await Promise.all([
    getAdminCustomer(id, locale),
    listSellerOptions(locale),
    getTranslations("admin.customers.detail"),
    getTranslations("admin.customers"),
    getTranslations("admin.shell"),
    getTranslations("paymentMethod"),
    getTranslations("admin.audit"),
    getFormatter(),
  ]);
  if (!customer) notFound();

  const displayName = customer.name ?? customer.email ?? customer.phone ?? tCustomers("idLabel", { id: customer.id });
  const self = viewer.id === customer.id;
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  const dateTime = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const ordersHref = `/admin/orders?customer=${customer.id}`;
  const signInMethods = [
    ...(customer.email ? [t("signIn.emailCode")] : []),
    ...(customer.phone ? [t("signIn.phoneCode")] : []),
    ...customer.linkedProviders.map((provider) => (provider === "google" ? t("signIn.google") : provider)),
  ];

  return (
    <>
      <PageHeader
        title={displayName}
        back={{ href: "/admin/customers", label: t("back") }}
        breadcrumbs={[{ label: tCustomers("title"), href: "/admin/customers" }, { label: displayName }]}
        description={<time dateTime={customer.createdAt}>{t("joinedOn", { date: date(customer.createdAt) })}</time>}
        meta={
          <>
            <RoleBadge role={customer.role} />
            <AccountStateBadge blocked={customer.isBlocked} />
            {self && <StatusBadge tone="brand">{t("you")}</StatusBadge>}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label={t("stats.orders")}
          value={format.number(customer.ordersCount)}
          icon={Package}
          href={customer.ordersCount > 0 ? ordersHref : undefined}
          hint={customer.ordersCount > 0 ? t("stats.ordersHint") : undefined}
        />
        <KpiCard label={t("stats.spent")} value={format.number(customer.spent, { style: "currency", currency: customer.currency })} icon={Wallet} hint={t("stats.spentHint")} />
        <KpiCard
          label={t("stats.reviews")}
          value={format.number(customer.reviewsCount)}
          icon={MessageSquareText}
          hint={t("stats.questionsHint", { count: customer.questionsCount })}
        />
        <KpiCard label={t("stats.favorites")} value={format.number(customer.favoritesCount)} icon={Heart} hint={t("stats.cartHint", { count: customer.cartItemsCount })} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4">
          <Card
            title={t("ordersTitle")}
            titleId="customer-orders"
            actions={
              customer.ordersCount > 0 ? (
                <Link href={ordersHref} className={buttonClasses({ variant: "ghost", size: "sm" })}>
                  {t("allOrders")}
                </Link>
              ) : undefined
            }
          >
            {customer.orders.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("ordersEmpty")}</p>
            ) : (
              <>
                <div className="relative -mx-4 overflow-x-auto px-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 md:-mx-5 md:px-5" role="region" aria-labelledby="customer-orders" tabIndex={0}>
                  <table className="w-full min-w-[34rem] border-collapse text-sm">
                    <caption className="sr-only">{t("ordersTitle")}</caption>
                    <thead>
                      <tr className="border-b border-border text-xs text-muted-foreground">
                        <th scope="col" className="py-2 pe-3 text-start font-semibold">
                          {t("columns.number")}
                        </th>
                        <th scope="col" className="px-2 py-2 text-start font-semibold">
                          {t("columns.date")}
                        </th>
                        <th scope="col" className="px-2 py-2 text-start font-semibold">
                          {t("columns.status")}
                        </th>
                        <th scope="col" className="px-2 py-2 text-start font-semibold">
                          {t("columns.payment")}
                        </th>
                        <th scope="col" className="px-2 py-2 text-end font-semibold">
                          {t("columns.items")}
                        </th>
                        <th scope="col" className="py-2 ps-2 text-end font-semibold">
                          {t("columns.total")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {customer.orders.map((order) => (
                        <tr key={order.number} className="border-b border-border align-top last:border-b-0">
                          <th scope="row" className="py-2 pe-3 text-start font-normal whitespace-nowrap">
                            <Link href={adminRoutes.order(order.number)} className={linkClass}>
                              {order.number}
                            </Link>
                          </th>
                          <td className="px-2 py-2 whitespace-nowrap text-muted-foreground">
                            <time dateTime={order.createdAt}>{dateTime(order.createdAt)}</time>
                          </td>
                          <td className="px-2 py-2">
                            <OrderStatusBadge status={order.status} />
                          </td>
                          <td className="px-2 py-2">
                            <div className="flex flex-col items-start gap-1">
                              <span className="text-xs text-muted-foreground">{tMethod(order.paymentMethod)}</span>
                              <PaymentStatusBadge status={paymentDisplayStatus(order)} />
                            </div>
                          </td>
                          <td className="px-2 py-2 text-end whitespace-nowrap tabular-nums">{format.number(order.itemsCount)}</td>
                          <td className="py-2 ps-2 text-end font-semibold whitespace-nowrap tabular-nums">
                            {format.number(order.total, { style: "currency", currency: order.currency })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {customer.ordersCount > customer.orders.length && (
                  <p className="mt-3 text-xs text-muted-foreground">{t("ordersShown", { shown: customer.orders.length, total: customer.ordersCount })}</p>
                )}
              </>
            )}
          </Card>

          <Card title={t("reviewsTitle")} titleId="customer-reviews">
            {customer.reviews.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("reviewsEmpty")}</p>
            ) : (
              <>
                <ul className="divide-y divide-border">
                  {customer.reviews.map((review) => (
                    <li key={review.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Link href={`/admin/products/${review.productId}`} className={`${linkClass} min-w-0 text-sm wrap-break-word`}>
                          <span className="min-w-0">
                            {review.brandName && <span className="font-semibold">{review.brandName} / </span>}
                            {review.productName}
                          </span>
                        </Link>
                        <span className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge tone={STATE_TONES[review.state]}>{t(`reviewState.${review.state}`)}</StatusBadge>
                          {review.hasStoreReply && <StatusBadge tone="info">{t("storeReplied")}</StatusBadge>}
                        </span>
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <Stars rating={review.rating} size="sm" />
                          <span className="sr-only">{t("rating", { rating: review.rating })}</span>
                        </span>
                        <time dateTime={review.createdAt}>{date(review.createdAt)}</time>
                        <span>{getLocaleConfig(review.locale).nativeName}</span>
                      </p>
                      {review.text ? (
                        <p lang={review.locale} className="mt-1 line-clamp-3 text-sm wrap-break-word whitespace-pre-line">
                          {review.text}
                        </p>
                      ) : (
                        <p className="mt-1 text-sm text-muted-foreground italic">{t("noText")}</p>
                      )}
                      <p className="mt-1">
                        <Link href={`/admin/reviews?status=all&open=${review.id}`} className={`${linkClass} text-xs`}>
                          <ExternalLink aria-hidden="true" className="size-3.5" />
                          {t("openReview")}
                        </Link>
                      </p>
                    </li>
                  ))}
                </ul>
                {customer.reviewsCount > customer.reviews.length && (
                  <p className="mt-3 text-xs text-muted-foreground">{t("reviewsShown", { shown: customer.reviews.length, total: customer.reviewsCount })}</p>
                )}
              </>
            )}
          </Card>

          <AuditLogPanel locale={locale} user={viewer} entity="user" entityId={customer.id} headingId="customer-audit" />

          <Card title={t("addressesTitle")} titleId="customer-addresses">
            {customer.addresses.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("addressesEmpty")}</p>
            ) : (
              <ul className="grid gap-3 xl:grid-cols-2">
                {customer.addresses.map((address) => (
                  <li key={address.id} className="min-w-0">
                    <AddressCard address={address} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card title={t("accessTitle")} titleId="customer-access">
            <dl className="mb-4 space-y-2 text-sm">
              <Row label={t("role")}>
                <RoleBadge role={customer.role} />
              </Row>
              {(customer.role === "SELLER" || customer.seller) && (
                <Row label={t("seller")}>{customer.seller ? customer.seller.name : <span className="text-muted-foreground">{t("sellerNone")}</span>}</Row>
              )}
              <Row label={t("state")}>
                <AccountStateBadge blocked={customer.isBlocked} />
              </Row>
              {customer.isBlocked && customer.blockedAt && (
                <Row label={t("blockedAt")}>
                  <time dateTime={customer.blockedAt}>{dateTime(customer.blockedAt)}</time>
                </Row>
              )}
            </dl>
            {customer.isBlocked && (
              <p className="mb-4 flex items-start gap-1.5 text-sm text-danger">
                <Ban aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                {t("blockedNotice")}
              </p>
            )}
            <CustomerActions
              customer={{ id: customer.id, displayName, role: customer.role, sellerId: customer.seller?.id ?? null, isBlocked: customer.isBlocked }}
              self={self}
              sellers={sellers}
            />
            {customer.role !== "CUSTOMER" && (
              <p className="mt-4 border-t border-border pt-3 text-sm">
                <Link href={`/admin/audit?actor=${customer.id}`} className={linkClass}>
                  <History aria-hidden="true" className="size-4" />
                  {tAudit("actorHistory")}
                </Link>
              </p>
            )}
          </Card>

          <Card title={t("profileTitle")} titleId="customer-profile">
            <dl className="space-y-2 text-sm">
              <Row label={t("name")}>{customer.name ?? <span className="text-muted-foreground">{tShell("unnamed")}</span>}</Row>
              <Row label={t("email")}>
                {customer.email ? (
                  <>
                    <span className="break-all">{customer.email}</span>{" "}
                    <StatusBadge tone={customer.emailVerified ? "success" : "warning"}>{customer.emailVerified ? t("verified") : t("notVerified")}</StatusBadge>
                  </>
                ) : (
                  <span className="text-muted-foreground">{t("notSet")}</span>
                )}
              </Row>
              <Row label={t("phone")}>
                {customer.phone ? (
                  <>
                    <span dir="ltr">{customer.phone}</span>{" "}
                    <StatusBadge tone={customer.phoneVerified ? "success" : "warning"}>{customer.phoneVerified ? t("verified") : t("notVerified")}</StatusBadge>
                  </>
                ) : (
                  <span className="text-muted-foreground">{t("notSet")}</span>
                )}
              </Row>
              <Row label={t("language")}>
                {customer.preferredLocale ? getLocaleConfig(customer.preferredLocale).nativeName : <span className="text-muted-foreground">{t("notSet")}</span>}
              </Row>
              <Row label={t("signInMethods")}>{signInMethods.length > 0 ? signInMethods.join(", ") : <span className="text-muted-foreground">{t("notSet")}</span>}</Row>
              <Row label={t("joined")}>
                <time dateTime={customer.createdAt}>{dateTime(customer.createdAt)}</time>
              </Row>
              <Row label={t("updated")}>
                <time dateTime={customer.updatedAt}>{dateTime(customer.updatedAt)}</time>
              </Row>
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}
