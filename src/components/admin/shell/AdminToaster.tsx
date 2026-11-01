"use client";

import { useLocale, useTranslations } from "next-intl";
import { Toaster } from "sonner";
import { getLocaleConfig } from "@/config/site";

/**
 * sonner toaster for the admin (mounted once by the admin layout). Bottom
 * corner on the inline-end side (flips for RTL), close buttons, rich colours,
 * translated labels. Show toasts with `useAdminToast()` (admin-toast.ts).
 */
export function AdminToaster() {
  const t = useTranslations("admin.shell");
  const { dir } = getLocaleConfig(useLocale());
  return (
    <Toaster
      dir={dir}
      position={dir === "rtl" ? "bottom-left" : "bottom-right"}
      richColors
      closeButton
      duration={5000}
      visibleToasts={4}
      containerAriaLabel={t("notifications")}
      toastOptions={{ closeButtonAriaLabel: t("closeNotification") }}
    />
  );
}
