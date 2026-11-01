/**
 * Order status emails (server only): sent after an admin moves an order to
 * PAID, PACKED, SHIPPED, DELIVERED or CANCELLED.
 *
 *   buildOrderStatusEmail(orderId, status?) → EmailMessage | null
 *   sendOrderStatusEmail(orderId, status, options?) → "sent" | "disabled" | "no_recipient" | "failed" (never throws)
 *
 * Same rules as the order confirmation (./order-confirmation):
 *   - recipient: the account's VERIFIED email only (orderConfirmationRecipient);
 *   - language: the customer's preferredLocale, else the order locale; keys not
 *     translated yet fall back to English (getEmailTranslator), so no raw keys;
 *   - product names and the delivery snapshot are historical copies in the ORDER
 *     locale and are tagged with `lang` when the email is in another language.
 * Sending is switched off by the store setting `statusEmails` (Settings page).
 * Money: the order's snapshot amounts in its currency (formatMoney); the store
 * name is the email language's (getStoreName).
 */
import { getLocaleConfig, type LocaleCode } from "@/config/site";
import { siteUrl } from "@/lib/env";
import { fromDbLocale } from "@/lib/i18n-db";
import { formatMoney } from "@/lib/money";
import { orderCurrencyResolver } from "@/lib/order-currency";
import { parseDeliverySnapshot, type OrderStatusCode } from "@/lib/order-types";
import { prisma } from "@/lib/prisma";
import { getStoreSettings, type StoreSettings } from "@/lib/settings";
import { getStoreName } from "@/lib/store-name";
import { EMAIL_COLORS, escapeHtml, renderEmailLayout } from "./html";
import { getEmailSender, getEmailTranslator, type EmailMessage, type EmailSender } from "./index";
import { orderConfirmationRecipient } from "./order-confirmation";

/** Statuses that have a status email (NEW is covered by the order confirmation). */
export const STATUS_EMAIL_STATUSES = ["PAID", "PACKED", "SHIPPED", "DELIVERED", "CANCELLED"] as const;
export type StatusEmailStatus = (typeof STATUS_EMAIL_STATUSES)[number];

export const isStatusEmailStatus = (status: OrderStatusCode): status is StatusEmailStatus =>
  (STATUS_EMAIL_STATUSES as readonly string[]).includes(status);

const round2 = (value: number): number => Math.round(value * 100) / 100;

function countryName(code: string, locale: LocaleCode): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Absolute URL for an image stored as a site-relative path. */
const absoluteUrl = (url: string): string => (url.startsWith("/") ? `${siteUrl()}${url}` : url);

/**
 * Renders the status email for `orderId` (in its current status, or `status`),
 * or null when the order does not exist, the status has no email (NEW) or the
 * account has no verified email.
 */
export async function buildOrderStatusEmail(orderId: number, status?: OrderStatusCode): Promise<EmailMessage | null> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: { orderBy: { id: "asc" } },
      user: { select: { email: true, emailVerified: true, preferredLocale: true } },
    },
  });
  if (!order) return null;
  const current = status ?? order.status;
  if (!isStatusEmailStatus(current)) return null;
  const to = orderConfirmationRecipient(order.user);
  if (!to) return null;

  const orderLocale = fromDbLocale(order.locale);
  const locale: LocaleCode = order.user.preferredLocale ? fromDbLocale(order.user.preferredLocale) : orderLocale;
  const { dir } = getLocaleConfig(locale);
  const [{ t, format }, currencyOf, storeName] = await Promise.all([getEmailTranslator(locale), orderCurrencyResolver(), getStoreName(locale)]);
  const c = EMAIL_COLORS;
  const currency = currencyOf(order);
  const money = (value: number) => formatMoney(value, currency, locale);
  const placedAt = format.dateTime(order.createdAt, { dateStyle: "long" });
  /** Order-locale text, tagged with lang when the email is in another language. */
  const foreign = (text: string): string =>
    orderLocale === locale ? escapeHtml(text) : `<span lang="${escapeHtml(orderLocale)}">${escapeHtml(text)}</span>`;

  const total = Number(order.total);
  const amount = money(total);
  const orderUrl = `${siteUrl()}/${locale}/account/orders/${encodeURIComponent(order.number)}`;
  const snapshot = parseDeliverySnapshot(order.deliverySnapshot, order.deliveryMethod);

  const subject = t(`email.orderStatus.subject.${current}`, { number: order.number });
  const heading = t(`email.orderStatus.heading.${current}`);
  const greeting = t("email.orderStatus.greeting", { name: order.recipientName });
  const intro = t(`email.orderStatus.intro.${current}`, { number: order.number, method: order.deliveryMethod, storeName });
  const statusLabel = t(`orderStatus.${current}`);

  // A second paragraph where the money matters.
  let note = "";
  if (current === "CANCELLED") {
    if (order.paymentStatus === "REFUNDED") {
      note = order.paymentMethod === "CARD" ? t("email.orderStatus.refundCard", { amount }) : t("email.orderStatus.refundOther", { amount });
    } else {
      note = t("email.orderStatus.notCharged");
    }
  } else if (order.paymentMethod === "CASH_ON_DELIVERY" && order.paymentStatus === "PENDING") {
    note = t("email.orderStatus.cashDue", { amount });
  }

  // --- Items -----------------------------------------------------------------
  const itemRows = order.items
    .map((item) => {
      const unitPrice = Number(item.unitPrice);
      const lineTotal = round2(unitPrice * item.quantity);
      const image = item.imageSnapshot
        ? `<img src="${escapeHtml(absoluteUrl(item.imageSnapshot))}" width="40" height="53" alt="" style="display:block;width:40px;height:53px;object-fit:cover;border-radius:6px;border:0;">`
        : `<div style="width:40px;height:53px;border-radius:6px;background:${c.surfaceMuted};"></div>`;
      const title = item.brandSnapshot ? `<strong>${foreign(item.brandSnapshot)}</strong> / ${foreign(item.nameSnapshot)}` : foreign(item.nameSnapshot);
      const variant = item.variantSnapshot ? `<div style="color:${c.muted};font-size:12px;">${foreign(item.variantSnapshot)}</div>` : "";
      return `<tr>
<td width="48" style="padding:6px 0;vertical-align:top;">${image}</td>
<td style="padding:6px 12px;vertical-align:top;text-align:start;"><div>${title}</div>${variant}
<div style="color:${c.muted};font-size:12px;">${escapeHtml(t("email.orderStatus.itemLine", { count: item.quantity, price: money(unitPrice) }))}</div></td>
<td style="padding:6px 0;vertical-align:top;text-align:end;white-space:nowrap;font-weight:600;">${escapeHtml(money(lineTotal))}</td>
</tr>`;
    })
    .join("\n");

  // --- Delivery (shown once the order is on its way) --------------------------
  const deliveryLines: { html: string; text: string }[] = [];
  if (current === "SHIPPED" || current === "PACKED") {
    const own = (text: string) => ({ html: escapeHtml(text), text });
    const copied = (text: string) => ({ html: foreign(text), text });
    if (snapshot.method === "PICKUP") {
      if (snapshot.name) deliveryLines.push(copied(snapshot.name));
      if (snapshot.address) deliveryLines.push(copied(snapshot.address));
      if (snapshot.hours) deliveryLines.push(own(t("email.order.pickupHours", { hours: snapshot.hours })));
    } else {
      const street = [snapshot.street, snapshot.building].filter(Boolean).join(", ");
      deliveryLines.push(own(snapshot.apartment ? `${street}, ${t("email.order.courierApartment", { apartment: snapshot.apartment })}` : street));
      deliveryLines.push(own([snapshot.postalCode, snapshot.city].filter(Boolean).join(" ")));
      if (snapshot.country) deliveryLines.push(own(countryName(snapshot.country, locale)));
    }
  }
  const methodLabel = t(`deliveryMethod.${order.deliveryMethod}`);

  const section = (title: string, inner: string) => `<h2 style="margin:24px 0 8px;font-size:15px;">${escapeHtml(title)}</h2>${inner}`;
  const cancelled = current === "CANCELLED";

  const bodyHtml = `
<h1 style="margin:0 0 8px;font-size:20px;">${escapeHtml(heading)}</h1>
<p style="margin:0 0 4px;">${escapeHtml(greeting)}</p>
<p style="margin:0 0 ${note ? "8" : "16"}px;color:${c.muted};">${escapeHtml(intro)}</p>
${note ? `<p style="margin:0 0 16px;">${escapeHtml(note)}</p>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${c.surfaceMuted};border-radius:8px;">
<tr>
<td style="padding:12px 16px;text-align:start;"><div style="color:${c.muted};font-size:12px;">${escapeHtml(t("email.orderStatus.orderNumber"))}</div><div style="font-weight:700;">${escapeHtml(order.number)}</div><div style="color:${c.muted};font-size:12px;">${escapeHtml(t("email.orderStatus.placedOn", { date: placedAt }))}</div></td>
<td style="padding:12px 16px;text-align:end;"><div style="color:${c.muted};font-size:12px;">${escapeHtml(t("email.orderStatus.status"))}</div><div style="font-weight:700;color:${cancelled ? "#B91C1C" : c.brand};">${escapeHtml(statusLabel)}</div></td>
</tr>
</table>
${section(
  t("email.orderStatus.itemsHeading"),
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid ${c.border};">${itemRows}</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:10px 0 0;font-weight:700;text-align:start;">${escapeHtml(t("email.orderStatus.total"))}</td><td style="padding:10px 0 0;font-weight:700;text-align:end;white-space:nowrap;">${escapeHtml(amount)}</td></tr></table>`,
)}
${
  deliveryLines.length > 0
    ? section(
        t("email.orderStatus.deliveryHeading"),
        `<div style="font-weight:600;">${escapeHtml(methodLabel)}</div><div>${deliveryLines.map((line) => line.html).join("<br>")}</div>`,
      )
    : ""
}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0 8px;">
<tr><td style="background:${c.brand};border-radius:8px;"><a href="${escapeHtml(orderUrl)}" style="display:inline-block;padding:12px 24px;color:${c.brandForeground};font-weight:600;text-decoration:none;">${escapeHtml(t("email.orderStatus.viewOrder"))}</a></td></tr>
</table>
<p style="margin:0;color:${c.muted};font-size:12px;">${escapeHtml(t("email.orderStatus.viewOrderHint"))}</p>`;

  const footer = t("email.orderStatus.footer", { storeName });
  // `storeName` (the header line) is optional in the layout; a variable keeps this compiling either way.
  const layout: Parameters<typeof renderEmailLayout>[0] & { storeName?: string } = { lang: locale, dir, title: subject, preheader: intro, bodyHtml, footer, storeName };
  const html = renderEmailLayout(layout);

  const text = [
    heading,
    "",
    greeting,
    intro,
    ...(note ? ["", note] : []),
    "",
    `${t("email.orderStatus.orderNumber")}: ${order.number}`,
    `${t("email.orderStatus.status")}: ${statusLabel}`,
    "",
    `${t("email.orderStatus.itemsHeading")}:`,
    ...order.items.map((item) => {
      const name = item.brandSnapshot ? `${item.brandSnapshot} / ${item.nameSnapshot}` : item.nameSnapshot;
      const variant = item.variantSnapshot ? ` (${item.variantSnapshot})` : "";
      const unitPrice = Number(item.unitPrice);
      return `- ${name}${variant}: ${t("email.orderStatus.itemLine", { count: item.quantity, price: money(unitPrice) })} = ${money(round2(unitPrice * item.quantity))}`;
    }),
    `${t("email.orderStatus.total")}: ${amount}`,
    ...(deliveryLines.length > 0 ? ["", `${t("email.orderStatus.deliveryHeading")}: ${methodLabel}`, ...deliveryLines.map((line) => line.text)] : []),
    "",
    t("email.orderStatus.textOrderLink", { url: orderUrl }),
    "",
    footer,
  ].join("\n");

  return { to, subject, html, text, fromName: storeName };
}

export type OrderStatusEmailOutcome = "sent" | "disabled" | "no_recipient" | "failed";

export interface SendOrderStatusEmailOptions {
  /** The store settings to honour (read once in the request; default: getStoreSettings()). */
  settings?: Pick<StoreSettings, "statusEmails">;
  /** Replaces getEmailSender() (tests). */
  sender?: EmailSender;
}

/**
 * Sends the status email for `orderId` / `status` unless the store setting
 * `statusEmails` is off or the account has no verified email. Never throws:
 * a failed email must not undo or fail the status change, so errors are logged.
 */
export async function sendOrderStatusEmail(orderId: number, status: OrderStatusCode, options: SendOrderStatusEmailOptions = {}): Promise<OrderStatusEmailOutcome> {
  try {
    const settings = options.settings ?? (await getStoreSettings());
    if (!settings.statusEmails) return "disabled";
    const message = await buildOrderStatusEmail(orderId, status);
    if (!message) {
      console.info(`[email] order ${orderId}: no status email for ${status} (no verified email address or no email for this status)`);
      return "no_recipient";
    }
    await (options.sender ?? getEmailSender()).send(message);
    return "sent";
  } catch (error) {
    console.error(`[email] order ${orderId}: status email (${status}) failed`, error);
    return "failed";
  }
}
