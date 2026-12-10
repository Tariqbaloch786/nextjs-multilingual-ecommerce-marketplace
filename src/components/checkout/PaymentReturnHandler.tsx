"use client";

import { LoaderCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { confirmStripePayment } from "@/actions/checkout";
import { useRouter } from "@/i18n/navigation";
import { useCartStore } from "@/stores/cart";

const MAX_ATTEMPTS = 5;
const RETRY_MS = 3000;

type State = "checking" | "processing" | "failed" | "done";

/**
 * Rendered on the success page only when Stripe redirected back after a
 * redirect-based payment (`redirect_status` in the URL; the checkout adds it
 * too when the browser confirmed a card it could not record) while the order
 * is still unpaid: confirms the PaymentIntent on the server (idempotent),
 * polls a few times while the bank is processing or the server / provider
 * cannot be reached, then refreshes the page so the server-rendered status is
 * current. Also syncs the header cart badge, since the checkout page was left
 * before it could do so.
 */
export function PaymentReturnHandler({ number }: { number: string }) {
  const t = useTranslations("orderSuccess");
  const router = useRouter();
  const [state, setState] = useState<State>("checking");

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;

    useCartStore
      .getState()
      .refreshFromServer()
      .catch(() => undefined);

    /** Not final yet: show "waiting for the bank" and ask again, or refresh once the attempts are used up. */
    const later = () => {
      setState("processing");
      if (attempt < MAX_ATTEMPTS) timer = setTimeout(run, RETRY_MS);
      else router.refresh();
    };

    const run = async () => {
      attempt++;
      try {
        const result = await confirmStripePayment({ number });
        if (cancelled) return;
        if ((result.ok && result.status === "processing") || (!result.ok && (result.error === "provider_unavailable" || result.error === "rate_limited"))) {
          later();
          return;
        }
        setState(!result.ok && result.error === "payment_failed" ? "failed" : "done");
        router.refresh();
      } catch {
        // The connection dropped: the payment may well be done, so keep checking.
        if (!cancelled) later();
      }
    };
    void run();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [number, router]);

  if (state === "done") return null;
  return (
    <p role="status" className="mt-3 flex items-center justify-center gap-2 text-sm text-muted-foreground">
      {state === "checking" && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
      {state === "checking" ? t("confirmingPayment") : state === "processing" ? t("paymentPending") : t("paymentFailed")}
    </p>
  );
}
