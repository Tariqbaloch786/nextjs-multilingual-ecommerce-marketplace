"use client";

import { CircleAlert, LoaderCircle, RotateCcw, ShoppingCart } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { repeatOrder } from "@/actions/orders";
import { Link } from "@/i18n/navigation";
import { useCartStore } from "@/stores/cart";
import { useToastStore } from "@/stores/toast";

/**
 * "Repeat order": adds the order's items that are still sold and in stock to
 * the DB cart (`repeatOrder`), reloads the cart store from the server, then
 * announces the result in a toast and keeps a short summary with a link to
 * the cart under the button.
 */
export function RepeatOrderButton({ number }: { number: string }) {
  const t = useTranslations("orders.repeat");
  const showToast = useToastStore((state) => state.show);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ added: number; skipped: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  async function repeat() {
    if (busyRef.current) return;
    busyRef.current = true;
    setPending(true);
    setError(null);
    try {
      const response = await repeatOrder({ number });
      if (!response.ok) {
        setResult(null);
        setError(response.error === "auth_required" ? t("authRequired") : response.error === "not_found" ? t("notFound") : t("failed"));
        return;
      }
      try {
        await useCartStore.getState().refreshFromServer();
      } catch (refreshError) {
        // The DB cart is already updated; the header badge catches up on the next load.
        console.error("[account] cart refresh after repeat order failed", refreshError);
      }
      setResult({ added: response.added, skipped: response.skipped });
      showToast(response.added > 0 ? t("added", { count: response.added }) : t("none"));
    } catch (requestError) {
      console.error("[account] repeat order failed", requestError);
      setError(t("failed"));
    } finally {
      busyRef.current = false;
      setPending(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={repeat}
        aria-disabled={pending || undefined}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-sm bg-brand-700 px-4 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 aria-disabled:cursor-wait aria-disabled:opacity-70"
      >
        {pending ? (
          <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
        ) : (
          <RotateCcw aria-hidden="true" className="size-4" />
        )}
        {pending ? t("busy") : t("button")}
      </button>

      {/* Not a live region: the toast already announces the result. */}
      {result && (
        <div className="mt-3 rounded-sm bg-surface-muted p-3 text-sm">
          {result.added > 0 ? (
            <p className="font-medium text-foreground wrap-break-word">{t("added", { count: result.added })}</p>
          ) : (
            <p className="text-foreground wrap-break-word">{t("none")}</p>
          )}
          {result.added > 0 && result.skipped > 0 && (
            <p className="mt-0.5 text-muted-foreground wrap-break-word">{t("skipped", { count: result.skipped })}</p>
          )}
          {result.added > 0 && (
            <Link
              href="/cart"
              className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-sm font-semibold text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              <ShoppingCart aria-hidden="true" className="size-4" />
              {t("goToCart")}
            </Link>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 flex items-start gap-1 text-sm text-danger">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 wrap-break-word">{error}</span>
        </p>
      )}
    </div>
  );
}
