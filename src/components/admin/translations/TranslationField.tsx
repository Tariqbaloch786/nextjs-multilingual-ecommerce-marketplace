"use client";

import Image from "next/image";
import { useFormatter, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { useTranslateMessage } from "@/components/admin/form/FieldError";
import { FieldShell, inputClassName, type FieldIds } from "@/components/admin/form/fields";
import { RichTextEditor } from "@/components/admin/ui/RichTextEditor";
import { getLocaleConfig, type LocaleCode } from "@/config/site";
import type { TranslationFieldDef } from "@/lib/admin/translatable";

const PREVIEWABLE = /^(?:https?:\/\/\S+|\/(?!\/)\S*)$/;

/**
 * One translatable field in the editor: label, the English source text (read-only,
 * lang="en"), the input for `locale` and its error. Plain controlled input (the editor
 * keeps per-locale drafts itself).
 */
export function TranslationField({
  field,
  locale,
  value,
  source,
  onChange,
  onBlur,
  error,
  disabled,
  richText = false,
  after,
}: {
  field: TranslationFieldDef;
  locale: LocaleCode;
  value: string;
  /** English value; undefined on the English tab itself. */
  source?: string | null;
  onChange: (value: string) => void;
  onBlur?: () => void;
  /** Encoded i18n message (admin.form.errors.* …). */
  error?: string;
  disabled?: boolean;
  /** Product descriptions use the Markdown subset editor. */
  richText?: boolean;
  /** Extra content under the input (slug availability). */
  after?: ReactNode;
}) {
  const t = useTranslations("admin.translations");
  const tForm = useTranslations("admin.form");
  const format = useFormatter();
  const translate = useTranslateMessage();
  const base = useId();
  const hasSource = source !== undefined;
  const ids: FieldIds = {
    inputId: `${base}-input`,
    labelId: `${base}-label`,
    descriptionId: `${base}-source`,
    errorId: `${base}-error`,
    describedBy: [hasSource ? `${base}-source` : null, error ? `${base}-error` : null].filter(Boolean).join(" ") || undefined,
  };
  const label = translate(field.labelKey);
  const multiline = field.kind === "longText" || (field.kind === "meta" && field.maxLength > 200);
  const showCount = field.kind === "meta" || field.kind === "longText";

  const sourceBox = hasSource ? (
    <div className="rounded-xs border border-dashed border-border bg-surface-muted px-2.5 py-1.5">
      <span className="block text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{t("editor.source")}</span>
      {source ? (
        <p lang="en" className={`text-sm whitespace-pre-line text-foreground wrap-break-word ${multiline ? "max-h-32 overflow-y-auto" : ""}`}>
          {source}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground italic">{t("editor.sourceEmpty")}</p>
      )}
    </div>
  ) : undefined;

  const common = {
    id: ids.inputId,
    value,
    disabled,
    lang: locale,
    maxLength: field.maxLength,
    "aria-invalid": error ? true : undefined,
    "aria-required": field.required || undefined,
    "aria-describedby": ids.describedBy,
  } as const;

  let control: ReactNode;
  if (richText) {
    control = (
      <RichTextEditor
        id={ids.inputId}
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        rows={8}
        maxLength={field.maxLength}
        disabled={disabled}
        invalid={Boolean(error)}
        labelledBy={ids.labelId}
        describedBy={ids.describedBy}
        lang={locale}
      />
    );
  } else if (multiline) {
    control = (
      <textarea
        {...common}
        rows={field.kind === "longText" ? 5 : 3}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        className={`${inputClassName} h-auto resize-y py-2 leading-relaxed`}
      />
    );
  } else {
    control = (
      <input
        {...common}
        type={field.kind === "image" ? "url" : "text"}
        inputMode={field.kind === "image" ? "url" : undefined}
        spellCheck={field.kind === "slug" || field.kind === "image" ? false : undefined}
        dir={field.kind === "slug" || field.kind === "image" ? "ltr" : undefined}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        className={inputClassName}
      />
    );
  }

  return (
    <FieldShell ids={ids} label={label} required={field.required} description={sourceBox} error={error}>
      {control}
      {showCount && !richText && (
        <p className="text-end text-xs text-muted-foreground tabular-nums">
          {tForm("counter", { count: format.number(value.length), max: format.number(field.maxLength) })}
        </p>
      )}
      {field.kind === "slug" && <p className="text-xs text-muted-foreground">{t("editor.slugHint")}</p>}
      {field.kind === "image" && PREVIEWABLE.test(value) && (
        <Image
          src={value}
          alt={t("editor.imagePreview", { language: getLocaleConfig(locale).nativeName })}
          width={320}
          height={100}
          unoptimized
          className="h-auto max-w-full rounded-xs border border-border object-cover"
        />
      )}
      {after}
    </FieldShell>
  );
}
