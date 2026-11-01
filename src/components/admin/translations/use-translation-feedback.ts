"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import type { TranslationActionFailure } from "@/actions/admin/translations";

/**
 * Error toasts for translation action failures: a specific `reason`
 * (translator down, rate limited, no English source) wins over the generic
 * admin.common.errors.<error> text. Also used by other editors that call
 * the translation actions (product, category, … forms).
 */
export function useTranslationFeedback() {
  const t = useTranslations("admin.translations.errors");
  const notify = useAdminToast();
  const messageOf = useCallback((failure: TranslationActionFailure): string | null => (failure.reason ? t(failure.reason) : null), [t]);
  const failure = useCallback(
    (result: TranslationActionFailure) => {
      const message = messageOf(result);
      if (message) notify.error(message);
      else notify.actionError(result.error);
    },
    [messageOf, notify],
  );
  return { failure, messageOf, notify };
}
