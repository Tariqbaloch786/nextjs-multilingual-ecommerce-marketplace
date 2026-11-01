"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { toast } from "sonner";
import { isAdminActionError } from "@/lib/admin/action-result";

/** Any admin action result (src/lib/admin/action-result.ts or the UI kit's mirror type). */
type ActionOutcome = { ok: true } | { ok: false; error: string };

export interface AdminToast {
  /** Green toast with an already translated text, e.g. `success(t("saved"))`. */
  success: (message: string) => void;
  /** Red toast with an already translated text. */
  error: (message: string) => void;
  /** Neutral toast with an already translated text. */
  info: (message: string) => void;
  /**
   * Red toast with `admin.common.errors.<code>` for an AdminActionError code
   * (any other string shows the `unknown` text).
   */
  actionError: (error: string) => void;
  /**
   * Toast for an action result: `successMessage` when ok, the translated error
   * otherwise. Returns `result.ok`, so callers can write
   * `if (notify.result(await save(input), t("saved"))) router.refresh();`.
   * Pass `null` as successMessage to stay silent on success.
   */
  result: (result: ActionOutcome, successMessage: string | null) => boolean;
}

/**
 * Translated toasts for admin client components (rendered by AdminToaster,
 * which the admin layout mounts once). Texts are translated by the caller
 * (typed keys of its own namespace); action error codes are translated here
 * with `admin.common.errors.*`.
 */
export function useAdminToast(): AdminToast {
  const t = useTranslations("admin.common.errors");
  return useMemo<AdminToast>(() => {
    const actionError = (error: string) => {
      toast.error(t(isAdminActionError(error) ? error : "unknown"));
    };
    return {
      success: (message) => {
        toast.success(message);
      },
      error: (message) => {
        toast.error(message);
      },
      info: (message) => {
        toast.message(message);
      },
      actionError,
      result: (result, successMessage) => {
        if (result.ok) {
          if (successMessage !== null) toast.success(successMessage);
          return true;
        }
        actionError(result.error);
        return false;
      },
    };
  }, [t]);
}
