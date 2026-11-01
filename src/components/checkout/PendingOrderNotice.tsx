import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { CheckoutNotice, noticeLinkClass } from "./ui";

/** Order detail page of the shopper's account, where an unpaid order can be paid for or cancelled. */
export const orderPageHref = (number: string): string => `/account/orders/${encodeURIComponent(number)}`;

/**
 * "Order N is placed and waiting for payment" with a link to the order page,
 * where the shopper can pay for it or cancel it. `payingHere`: the checkout
 * still holds the payment form for this order ("complete the payment below").
 * No hooks besides translations: usable from server and client components.
 */
export function PendingOrderNotice({ number, payingHere = false, role }: { number: string; payingHere?: boolean; role?: "status" | "alert" }) {
  const t = useTranslations("checkout.pendingPayment");
  return (
    <CheckoutNotice
      tone="info"
      role={role}
      title={t("title", { number })}
      description={payingHere ? [t("description"), t("orderPage")] : t("orderPage")}
      action={
        <Link href={orderPageHref(number)} className={`${noticeLinkClass} text-brand-700`}>
          {t("viewOrder")}
        </Link>
      }
    />
  );
}
