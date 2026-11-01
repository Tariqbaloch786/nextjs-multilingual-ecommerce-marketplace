"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useController, type Control, type FieldPath, type FieldValues } from "react-hook-form";
import { FieldShell, type FieldIds } from "@/components/admin/form/fields";
import { Button } from "@/components/admin/ui/Button";
import { Spinner } from "@/components/admin/ui/Spinner";
import type { LocaleCode } from "@/config/site";
import { slugify } from "@/lib/slugify";

export type SlugCheckResult = { ok: true; slug: string; valid: boolean; available: boolean; suggestion: string } | { ok: false };

type CheckState = { value: string; state: "checking" | "available" | "taken" | "invalid"; suggestion: string } | null;

const CHECK_DELAY_MS = 450;

/** Typing aid: lower-case, spaces become hyphens (the server normalises fully). */
const normalizeTyping = (value: string) => value.toLowerCase().replace(/\s+/g, "-");

export interface SlugFieldProps<TValues extends FieldValues> {
  control: Control<TValues>;
  name: FieldPath<TValues>;
  label: ReactNode;
  description?: ReactNode;
  required?: boolean;
  /** Slugify rules (and `lang` of the input). */
  locale: LocaleCode;
  /** Live text the slug is generated from (the locale's name). */
  source: string;
  /** Generate from `source` while true (the person has not edited the slug yet). */
  auto: boolean;
  /** The person typed in the field (turns `auto` off). */
  onManualEdit: () => void;
  /** Value stored in the database; it is not checked again. */
  savedSlug: string;
  /** Availability check (F3 checkSlug for categories, checkBrandSlugAction for brands). */
  check: (slug: string) => Promise<SlugCheckResult>;
  /** Shown before the input, e.g. "/ru/c/". */
  prefix?: string;
  disabled?: boolean;
}

/**
 * URL slug input: follows `slugify(source, locale)` until edited, checks availability
 * (debounced) and offers the first free variant ("dress-2") with one click. Field
 * errors from the schema / server (e.g. admin.form.errors.slugTaken) show as usual.
 */
export function SlugField<TValues extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
  locale,
  source,
  auto,
  onManualEdit,
  savedSlug,
  check,
  prefix,
  disabled,
}: SlugFieldProps<TValues>) {
  const t = useTranslations("admin.translations.editor");
  const { field, fieldState } = useController({ control, name });
  const base = useId();
  const value = typeof field.value === "string" ? field.value : "";
  const [status, setStatus] = useState<CheckState>(null);
  const checkRef = useRef(check);
  const onChangeRef = useRef(field.onChange);
  useEffect(() => {
    checkRef.current = check;
    onChangeRef.current = field.onChange;
  });

  // Follow the name while the slug has not been edited by hand.
  useEffect(() => {
    if (!auto) return;
    let cancelled = false;
    void slugify(source, locale).then((generated) => {
      if (!cancelled && generated !== value) onChangeRef.current(generated);
    });
    return () => {
      cancelled = true;
    };
    // `value` is deliberately left out: only a new source (or turning auto on) regenerates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, source, locale]);

  // Debounced availability check of the current value.
  useEffect(() => {
    const slug = value.trim();
    if (slug === "" || slug === savedSlug) {
      setStatus(null);
      return;
    }
    let cancelled = false;
    setStatus({ value: slug, state: "checking", suggestion: "" });
    const timer = setTimeout(() => {
      void checkRef.current(slug).then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          setStatus(null);
          return;
        }
        if (!result.valid) {
          setStatus({ value: slug, state: "invalid", suggestion: "" });
          return;
        }
        setStatus({ value: result.slug, state: result.available ? "available" : "taken", suggestion: result.suggestion });
      });
    }, CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value, savedSlug]);

  const describedBy = [description ? `${base}-description` : null, fieldState.error?.message ? `${base}-error` : null, status ? `${base}-status` : null].filter(Boolean).join(" ") || undefined;
  const ids: FieldIds = { inputId: `${base}-input`, labelId: `${base}-label`, descriptionId: `${base}-description`, errorId: `${base}-error`, describedBy };

  return (
    <FieldShell ids={ids} label={label} description={description} required={required} error={fieldState.error?.message}>
      <div
        className={`flex min-w-0 items-stretch rounded-sm border bg-surface focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand-700 ${
          fieldState.invalid ? "border-danger" : "border-border"
        } ${disabled ? "bg-surface-muted opacity-70" : ""}`}
      >
        {prefix && (
          <span dir="ltr" className="flex max-w-[45%] shrink-0 items-center truncate ps-3 text-sm text-muted-foreground select-none">
            {prefix}
          </span>
        )}
        <input
          ref={field.ref}
          id={ids.inputId}
          name={field.name}
          type="text"
          dir="ltr"
          lang={locale}
          value={value}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="none"
          maxLength={100}
          disabled={disabled}
          onChange={(event) => {
            onManualEdit();
            field.onChange(normalizeTyping(event.target.value));
          }}
          onBlur={() => {
            const trimmed = value.replace(/^-+|-+$/g, "");
            if (trimmed !== value) field.onChange(trimmed);
            field.onBlur();
          }}
          aria-invalid={fieldState.invalid || undefined}
          aria-required={required || undefined}
          aria-describedby={describedBy}
          className={`h-10 min-w-0 flex-1 bg-transparent text-sm focus:outline-none disabled:cursor-not-allowed ${prefix ? "pe-3" : "px-3"}`}
        />
      </div>
      {status && (
        <p id={`${base}-status`} role="status" className="flex flex-wrap items-center gap-2 text-xs">
          {status.state === "checking" && (
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Spinner className="size-3" /> {t("checkingSlug")}
            </span>
          )}
          {status.state === "available" && <span className="text-green-700">{t("slugAvailable")}</span>}
          {status.state === "invalid" && <span className="text-danger">{t("slugInvalid")}</span>}
          {status.state === "taken" && (
            <>
              <span className="text-danger">{t("slugTaken", { suggestion: status.suggestion })}</span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  onManualEdit();
                  field.onChange(status.suggestion);
                }}
              >
                {t("useSuggestion", { suggestion: status.suggestion })}
              </Button>
            </>
          )}
        </p>
      )}
    </FieldShell>
  );
}
