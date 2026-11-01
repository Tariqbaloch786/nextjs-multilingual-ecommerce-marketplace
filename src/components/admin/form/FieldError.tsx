"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { decodeMessage, formError } from "@/components/admin/form/schema";

/**
 * Translates encoded schema / action messages ("admin.form.errors.tooShort|{\"min\":3}").
 * Keys must exist in messages/en.json (any namespace, normally admin.*);
 * unknown keys or plain text fall back to admin.form.errors.invalid, so raw
 * English never leaks into the UI.
 */
export function useTranslateMessage(): (message: string | null | undefined) => string {
  const t = useTranslations();
  return useCallback(
    (message: string | null | undefined) => {
      const loose = t as unknown as { (key: string, values?: Record<string, string | number>): string; has(key: string): boolean };
      const { key, values } = decodeMessage(message ?? "");
      if (key && loose.has(key)) return loose(key, values);
      const fallback = decodeMessage(formError("invalid"));
      return loose(fallback.key);
    },
    [t],
  );
}

/** Error text under a field (linked through aria-describedby by the field components). */
export function FieldError({ id, message, className }: { id?: string; message?: string | null; className?: string }) {
  const translate = useTranslateMessage();
  if (!message) return null;
  return (
    <p id={id} className={`text-xs font-medium text-danger ${className ?? ""}`}>
      {translate(message)}
    </p>
  );
}
