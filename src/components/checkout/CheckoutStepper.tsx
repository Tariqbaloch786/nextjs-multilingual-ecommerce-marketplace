import { Check } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

export const CHECKOUT_STEPS = ["delivery", "recipient", "payment", "confirmation"] as const;
export type CheckoutStep = (typeof CHECKOUT_STEPS)[number];

/** Anchor of each step's section (the stepper links to it). */
export const checkoutSectionId = (step: CheckoutStep): string => `checkout-${step}`;

type StepState = "complete" | "current" | "upcoming";

/**
 * Compact numbered progress: Delivery · Recipient · Payment · Confirmation.
 * A step is complete when its section is valid; the first incomplete one is
 * the current step (Confirmation once the other three are done). Each step
 * links to its section. Labels wrap (and hyphenate) on narrow screens.
 */
export function CheckoutStepper({ complete }: { complete: Readonly<Record<CheckoutStep, boolean>> }) {
  const t = useTranslations("checkout.steps");
  const format = useFormatter();
  const current = CHECKOUT_STEPS.find((step) => !complete[step]) ?? "confirmation";

  return (
    <nav aria-label={t("label")} className="rounded-md border border-border bg-surface px-2 py-2 sm:px-4">
      <ol className="flex items-start gap-1 sm:items-center sm:gap-2">
        {CHECKOUT_STEPS.map((step, index) => {
          const state: StepState = complete[step] ? "complete" : step === current ? "current" : "upcoming";
          return (
            <li key={step} className={`flex min-w-0 flex-1 items-center gap-2 ${index === CHECKOUT_STEPS.length - 1 ? "sm:flex-initial" : ""}`}>
              <a
                href={`#${checkoutSectionId(step)}`}
                aria-current={state === "current" ? "step" : undefined}
                className="flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-sm px-0.5 py-1 text-center hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-700 sm:flex-initial sm:flex-row sm:gap-2 sm:px-2 sm:text-start"
              >
                <span
                  aria-hidden="true"
                  className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                    state === "complete"
                      ? "bg-brand-700 text-brand-foreground"
                      : state === "current"
                        ? "border-2 border-brand-700 bg-surface text-brand-700"
                        : "border border-border bg-surface-muted text-muted-foreground"
                  }`}
                >
                  {state === "complete" ? <Check className="size-4" strokeWidth={3} /> : format.number(index + 1)}
                </span>
                <span
                  className={`max-w-full min-w-0 text-[11px] leading-tight hyphens-auto wrap-break-word sm:text-sm ${
                    state === "upcoming" ? "text-muted-foreground" : "font-semibold text-foreground"
                  }`}
                >
                  {t(step)}
                  <span className="sr-only">
                    {" "}
                    ({t(`status.${state}`)})
                  </span>
                </span>
              </a>
              {index < CHECKOUT_STEPS.length - 1 && <span aria-hidden="true" className="hidden h-px min-w-4 flex-1 bg-border sm:block" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
