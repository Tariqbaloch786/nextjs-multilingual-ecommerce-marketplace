import { Check, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { OrderTimelineStep, PaymentMethodCode } from "@/lib/order-types";

type Props = {
  /** `OrderDetailsDto.timeline` (built by buildOrderTimeline). */
  steps: readonly OrderTimelineStep[];
  /** Cash orders show "Payment on delivery" under a PAID step that is still ahead. */
  paymentMethod?: PaymentMethodCode;
  /** Id of the visible heading that names the timeline. */
  labelledBy?: string;
  className?: string;
};

/**
 * Order status steps with the date each one was reached. Vertical by default;
 * horizontal once its container is at least 36rem wide (container query), so
 * it fits a phone, a narrow column and a wide card alike. A cancelled order
 * ends with a red CANCELLED step. Server- and client-safe.
 */
export function OrderTimeline({ steps, paymentMethod, labelledBy, className = "" }: Props) {
  const t = useTranslations("orders.timeline");
  const tStatus = useTranslations("orderStatus");
  const format = useFormatter();

  return (
    <div className={`@container ${className}`}>
      <ol aria-labelledby={labelledBy} className="flex flex-col @xl:flex-row">
        {steps.map((step, index) => {
          const reached = step.reachedAt !== null;
          const cancelled = step.status === "CANCELLED";
          const next = steps[index + 1];
          const connectorReached = next !== undefined && next.reachedAt !== null;
          let circle = "border-2 border-border bg-surface text-muted-foreground";
          if (cancelled) circle = "bg-danger text-danger-foreground";
          else if (reached) circle = "bg-brand-700 text-brand-foreground";
          const ring = step.current ? (cancelled ? "ring-4 ring-red-100" : "ring-4 ring-brand-100") : "";
          let tone = "text-muted-foreground";
          if (cancelled) tone = "font-semibold text-danger";
          else if (step.current) tone = "font-semibold text-foreground";
          else if (reached) tone = "font-medium text-foreground";

          let detail: string;
          if (step.reachedAt) detail = format.dateTime(new Date(step.reachedAt), { dateStyle: "medium", timeStyle: "short" });
          else if (step.status === "PAID" && paymentMethod === "CASH_ON_DELIVERY") detail = t("payOnDelivery");
          else detail = t("pending");

          return (
            <li
              key={step.status}
              aria-current={step.current ? "step" : undefined}
              className="relative flex min-w-0 gap-3 pb-5 last:pb-0 @xl:flex-1 @xl:flex-col @xl:items-center @xl:gap-2 @xl:pb-0 @xl:text-center"
            >
              {next !== undefined && (
                <span
                  aria-hidden="true"
                  className={`absolute start-[11px] top-7 bottom-1 w-0.5 rounded-full @xl:start-[calc(50%+1rem)] @xl:top-[11px] @xl:bottom-auto @xl:h-0.5 @xl:w-[calc(100%-2rem)] ${
                    connectorReached ? "bg-brand-700" : "bg-border"
                  }`}
                />
              )}
              <span aria-hidden="true" className={`flex size-6 shrink-0 items-center justify-center rounded-full ${circle} ${ring}`}>
                {cancelled ? <X className="size-3.5" strokeWidth={3} /> : reached ? <Check className="size-3.5" strokeWidth={3} /> : null}
              </span>
              <div className="min-w-0 pt-0.5 @xl:px-1 @xl:pt-0">
                <p className={`text-sm leading-snug hyphens-auto wrap-break-word ${tone}`}>
                  {tStatus(step.status)}
                </p>
                {step.reachedAt ? (
                  <time dateTime={step.reachedAt} className="mt-0.5 block text-xs text-muted-foreground">
                    {detail}
                  </time>
                ) : (
                  <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
