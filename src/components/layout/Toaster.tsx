"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useToastStore } from "@/stores/toast";

/** Stacked notifications (bottom center, above the mobile tab bar). */
export function Toaster() {
  const t = useTranslations("toast");
  const toasts = useToastStore((state) => state.toasts);
  const dismiss = useToastStore((state) => state.dismiss);

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-4 md:top-auto md:bottom-6"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className="pointer-events-auto flex max-w-md items-center gap-3 rounded-md bg-foreground px-4 py-3 text-sm text-background shadow-lg"
        >
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={() => dismiss(toast.id)}
            aria-label={t("dismiss")}
            className="rounded-sm p-0.5 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
