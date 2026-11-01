"use client";

import { Check, CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { saveTranslation, type TranslationActionResult } from "@/actions/admin/translations";
import { useTranslateMessage } from "@/components/admin/form/FieldError";
import { useTranslationFeedback } from "@/components/admin/translations/use-translation-feedback";
import { Spinner } from "@/components/admin/ui/Spinner";
import { getLocaleConfig, type LocaleCode } from "@/config/site";
import type { TranslatableType, TranslationFieldDef } from "@/lib/admin/translatable";
import type { UpdateTranslationResult } from "@/lib/admin/translations";

type SaveState = "idle" | "saving" | "saved" | "error";

/**
 * Inline editor of an entity's main text (name / title / value / alt text) in one
 * language, inside a table cell. Saves on Enter or when the field loses focus; Escape
 * restores the saved text. Optimistic: `onOptimistic` runs before the request so the
 * row's status chips update at once, `onSaved` / `onReverted` settle it afterwards.
 */
export function InlineTranslationCell({
  type,
  id,
  locale,
  field,
  initialValue,
  source,
  rowName,
  onOptimistic,
  onSaved,
  onReverted,
}: {
  type: TranslatableType;
  id: number;
  locale: LocaleCode;
  field: TranslationFieldDef;
  initialValue: string;
  source: string | null;
  /** Accessible name of the row (English label). */
  rowName: string;
  onOptimistic: (value: string) => void;
  onSaved: (result: UpdateTranslationResult) => void;
  onReverted: () => void;
}) {
  const t = useTranslations("admin.translations");
  const translate = useTranslateMessage();
  const { failure } = useTranslationFeedback();
  const statusId = useId();
  const [saved, setSaved] = useState(initialValue);
  const [draft, setDraft] = useState(initialValue);
  const [state, setState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const language = getLocaleConfig(locale).nativeName;
  const fieldLabel = translate(field.labelKey);

  async function commit() {
    const value = draft.trim();
    if (inFlight.current || value === saved.trim()) return;
    inFlight.current = true;
    const previous = saved;
    setSaved(value);
    setDraft(value);
    setState("saving");
    setError(null);
    onOptimistic(value);
    const result: TranslationActionResult<UpdateTranslationResult> = await saveTranslation({
      type,
      id,
      locale,
      fields: { [field.name]: value === "" ? null : value },
    });
    inFlight.current = false;
    if (result.ok) {
      const stored = result.values[field.name] ?? "";
      setSaved(stored);
      setDraft(stored);
      setState("saved");
      onSaved(result);
      return;
    }
    setSaved(previous);
    setState("error");
    setError(result.fieldErrors?.[field.name] ? translate(result.fieldErrors[field.name]) : null);
    onReverted();
    failure(result);
  }

  return (
    <div className="min-w-48 space-y-1">
      <input
        type="text"
        value={draft}
        lang={locale}
        maxLength={field.maxLength}
        placeholder={source ?? undefined}
        title={source ? t("inline.sourceHint", { source }) : undefined}
        aria-label={`${t("inline.label", { field: fieldLabel, language })} — ${rowName}`}
        aria-describedby={statusId}
        aria-invalid={state === "error" || undefined}
        disabled={state === "saving"}
        onChange={(event) => {
          setDraft(event.target.value);
          if (state !== "saving") setState("idle");
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void commit();
          } else if (event.key === "Escape") {
            setDraft(saved);
            setState("idle");
            setError(null);
          }
        }}
        className="h-9 w-full min-w-0 rounded-sm border border-border bg-surface px-2.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-700 disabled:opacity-70 aria-invalid:border-danger"
      />
      <p id={statusId} aria-live="polite" className="min-h-4 text-xs">
        {state === "saving" && (
          <span className="flex items-center gap-1 text-muted-foreground">
            <Spinner className="size-3" /> {t("inline.saving")}
          </span>
        )}
        {state === "saved" && (
          <span className="flex items-center gap-1 text-green-700">
            <Check aria-hidden="true" className="size-3" /> {t("inline.saved")}
          </span>
        )}
        {state === "error" && (
          <span className="flex items-center gap-1 text-danger">
            <CircleAlert aria-hidden="true" className="size-3" /> {error ?? t("inline.failed")}
          </span>
        )}
      </p>
    </div>
  );
}
