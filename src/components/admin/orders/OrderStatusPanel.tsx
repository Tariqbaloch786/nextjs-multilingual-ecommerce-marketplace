"use client";

import { Ban, CheckCircle2, CreditCard, PackageCheck, Truck, type LucideIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { changeOrderStatusAction } from "@/actions/admin/orders";
import { nextOrderStatuses, statusChangeEffects, type TargetOrderStatus } from "@/components/admin/orders/order-rules";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { ConfirmDialog } from "@/components/admin/ui/ConfirmDialog";
import { OrderStatusBadge } from "@/components/orders/OrderStatusBadge";
import { useRouter } from "@/i18n/navigation";
import { formatMoney, type DisplayCurrency } from "@/lib/money";
import type { OrderStatusCode, PaymentMethodCode, PaymentStatusCode } from "@/lib/order-types";

/** Whether a status change sends the customer an email (store setting + verified account email). */
export type StatusEmailMode = "send" | "off" | "unverified";

export interface OrderStatusPanelProps {
  number: string;
  status: OrderStatusCode;
  paymentMethod: PaymentMethodCode;
  paymentStatus: PaymentStatusCode;
  provider: "mock" | "stripe" | null;
  /** The order has a provider payment reference (an unpaid Stripe order then gets its PaymentIntent cancelled). */
  hasPaymentReference: boolean;
  promoCode: string | null;
  nextStatuses: readonly TargetOrderStatus[];
  email: StatusEmailMode;
  /** Order total in its snapshot currency (the amount a cancellation refunds). */
  total: number;
  /** The order's snapshot currency (`displayCurrency`). */
  currency: DisplayCurrency;
}

const ICONS: Record<TargetOrderStatus, LucideIcon> = {
  PAID: CreditCard,
  PACKED: PackageCheck,
  SHIPPED: Truck,
  DELIVERED: CheckCircle2,
  CANCELLED: Ban,
};

/**
 * ADMIN status control on the order page: one button per allowed next status
 * (from nextOrderStatuses, the same rules the server enforces), each asking
 * for confirmation with the side effects spelled out (payment, stock, promo,
 * refund, customer email). A change made elsewhere meanwhile comes back as
 * `conflict`: the page reloads so the admin sees the current state.
 *
 * Cancelling a paid card order refunds it through its provider first (Stripe or
 * the test provider); when the refund is refused or the provider cannot be
 * reached, the order stays as it was and the reason is shown.
 *
 * After a successful change the panel shows the result at once (status and
 * the next allowed steps, from the same rules) until the refreshed server
 * props arrive, so a slow refresh never offers the old buttons again.
 */
export function OrderStatusPanel(props: OrderStatusPanelProps) {
  const { number, paymentMethod, provider, hasPaymentReference, promoCode, email, total, currency } = props;
  const t = useTranslations("admin.orders.status");
  const locale = useLocale();
  const amount = formatMoney(total, currency, locale);
  const tStatus = useTranslations("orderStatus");
  const notify = useAdminToast();
  const router = useRouter();
  const [target, setTarget] = useState<TargetOrderStatus | null>(null);
  const [applied, setApplied] = useState<{ from: OrderStatusCode; status: TargetOrderStatus; paymentStatus: PaymentStatusCode } | null>(null);
  // The local result only applies while the server still reports the status it replaced.
  const local = applied && applied.from === props.status ? applied : null;
  const status: OrderStatusCode = local?.status ?? props.status;
  const paymentStatus: PaymentStatusCode = local?.paymentStatus ?? props.paymentStatus;
  const nextStatuses = local ? nextOrderStatuses({ status: local.status, paymentMethod }) : props.nextStatuses;

  const effectsOf = (to: TargetOrderStatus): string[] => {
    const effects = statusChangeEffects({ status, paymentMethod, paymentStatus }, to);
    const lines: string[] = [];
    const openStripePayment = status === "NEW" && paymentMethod === "CARD" && provider === "stripe" && hasPaymentReference && paymentStatus !== "PAID";
    const stripeStop = to === "CANCELLED" && openStripePayment && !effects.refund;
    if (effects.markPaid) lines.push(to === "DELIVERED" ? t("effects.cashPaid") : t("effects.paid"));
    if (to === "PAID" && openStripePayment) lines.push(t("effects.stripeStopPaid"));
    if (stripeStop) lines.push(t("effects.stripeStop"));
    if (effects.restoreStock) lines.push(t("effects.stock"));
    if (effects.releasePromo && promoCode) lines.push(t("effects.promo", { code: promoCode }));
    if (effects.refund) {
      const cardRefund = paymentMethod === "CARD" && hasPaymentReference && total > 0;
      lines.push(
        cardRefund && provider === "stripe" ? t("effects.refundCard", { amount }) : cardRefund && provider === "mock" ? t("effects.refundMock") : t("effects.refundOther"),
      );
    } else if (to === "CANCELLED" && paymentStatus !== "REFUNDED") {
      lines.push(t("effects.notCharged"));
    }
    lines.push(t(`email.${email}`));
    if (to === "CANCELLED") lines.push(t("effects.final"));
    return lines;
  };

  async function apply(to: TargetOrderStatus): Promise<boolean> {
    let result: Awaited<ReturnType<typeof changeOrderStatusAction>>;
    try {
      result = await changeOrderStatusAction({ number, from: status, to });
    } catch {
      notify.actionError("unknown");
      return false;
    }
    if (result.ok) {
      setApplied({ from: props.status, status: result.status, paymentStatus: result.paymentStatus });
      notify.success(
        result.refund ? t("cancelledRefunded", { amount: formatMoney(result.refund.amount, currency, locale) }) : t("changed", { status: tStatus(to) }),
      );
      router.refresh();
      return true;
    }
    if (result.error === "conflict" || result.error === "invalid_state" || result.error === "not_found") {
      const reason = "reason" in result ? result.reason : undefined;
      // refund_failed / refunded_not_cancelled only come from a cancellation (the refund of a paid card order).
      notify.error(
        !reason
          ? t(`errors.${result.error}`)
          : to === "PAID" && (reason === "payment_processing" || reason === "payment_provider")
            ? t(`errors.markPaid.${reason}`)
            : t(`errors.${reason}`),
      );
      router.refresh();
      return true;
    }
    notify.actionError(result.error);
    return false;
  }

  const forward = nextStatuses.filter((to) => to !== "CANCELLED");
  const canCancel = nextStatuses.includes("CANCELLED");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{t("current")}</span>
        <OrderStatusBadge status={status} />
      </div>
      {nextStatuses.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("final", { status: tStatus(status) })}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {forward.map((to, index) => (
            <Button key={to} variant={index === 0 ? "primary" : "secondary"} icon={ICONS[to]} onClick={() => setTarget(to)}>
              {t(`to.${to}`)}
            </Button>
          ))}
          {canCancel && (
            <Button variant="dangerGhost" icon={ICONS.CANCELLED} onClick={() => setTarget("CANCELLED")}>
              {t("to.CANCELLED")}
            </Button>
          )}
        </div>
      )}
      {target && (
        <ConfirmDialog
          open
          onClose={() => setTarget(null)}
          onConfirm={() => apply(target)}
          destructive={target === "CANCELLED"}
          title={t(`confirm.${target}`, { number })}
          confirmLabel={t(`to.${target}`)}
          cancelLabel={t("keep")}
        >
          <ul className="list-disc space-y-1 ps-5 text-sm text-muted-foreground">
            {effectsOf(target).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </ConfirmDialog>
      )}
    </div>
  );
}
