"use client";

import { useTranslations } from "next-intl";
import { useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import {
  RECIPIENT_EMAIL_MAX,
  RECIPIENT_FIELDS,
  RECIPIENT_NAME_MAX,
  RECIPIENT_NAME_MIN,
  type RecipientErrorKey,
  type RecipientErrors,
  type RecipientField,
  type RecipientValues,
} from "./recipient";
import { FieldError, inputClass } from "./ui";

export interface RecipientFieldsHandle {
  focusFirstInvalid(): void;
}

interface Props {
  values: RecipientValues;
  onChange: (field: RecipientField, value: string) => void;
  /** Client-side issues (from validateRecipient); shown once a field was left or after a submit attempt. */
  errors: RecipientErrors;
  /** Server issues (placeOrder fieldErrors); shown until the parent clears them on edit. */
  serverErrors: RecipientErrors;
  /** A submit was attempted: show every client issue. */
  showAll: boolean;
  /**
   * Where the order confirmation really goes: the account's VERIFIED email
   * (computed on the server), or null when the account has none — the email
   * typed here is only a contact detail on the order, never a destination.
   */
  confirmationEmail: string | null;
  ref?: Ref<RecipientFieldsHandle>;
}

const FIELD_CONFIG: Record<RecipientField, { type: "text" | "tel" | "email"; autoComplete: string; optional: boolean; wide: boolean }> = {
  name: { type: "text", autoComplete: "name", optional: false, wide: true },
  phone: { type: "tel", autoComplete: "tel", optional: false, wide: false },
  email: { type: "email", autoComplete: "email", optional: true, wide: false },
};

/** Recipient name, phone and (optional) email with instant, translated validation. */
export function RecipientFields({ values, onChange, errors, serverErrors, showAll, confirmationEmail, ref }: Props) {
  const t = useTranslations("checkout.recipient");
  const tForm = useTranslations("addressForm");
  const baseId = useId();
  const [touched, setTouched] = useState<ReadonlySet<RecipientField>>(() => new Set());
  const inputs = useRef<Partial<Record<RecipientField, HTMLInputElement | null>>>({});

  const issueFor = (field: RecipientField): RecipientErrorKey | null => {
    const client = errors[field];
    if (client && (showAll || touched.has(field))) return client;
    return serverErrors[field] ?? null;
  };

  useImperativeHandle(ref, () => ({
    focusFirstInvalid: () => {
      const first = RECIPIENT_FIELDS.find((field) => errors[field] || serverErrors[field]);
      if (first) inputs.current[first]?.focus();
    },
  }));

  function message(field: RecipientField, key: RecipientErrorKey): string {
    if (key === "tooShort") return tForm("errorLimits.tooShort", { min: RECIPIENT_NAME_MIN });
    if (key === "tooLong") return tForm("errorLimits.tooLong", { max: field === "email" ? RECIPIENT_EMAIL_MAX : RECIPIENT_NAME_MAX });
    return tForm(`errors.${key}`);
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
      {RECIPIENT_FIELDS.map((field) => {
        const config = FIELD_CONFIG[field];
        const id = `${baseId}-${field}`;
        const errorId = `${id}-error`;
        const helpId = `${id}-help`;
        const issue = issueFor(field);
        const help =
          field === "phone"
            ? t("phoneHelp")
            : field === "email"
              ? confirmationEmail
                ? t("confirmationTo", { email: confirmationEmail })
                : t("noConfirmationEmail")
              : null;
        const describedBy = [issue ? errorId : null, help ? helpId : null].filter(Boolean).join(" ") || undefined;
        return (
          <div key={field} className={`min-w-0 ${config.wide ? "sm:col-span-2" : ""}`}>
            <label htmlFor={id} className="mb-1 block text-sm font-medium wrap-break-word">
              {t(field)}
              {config.optional && <span className="ms-1 font-normal text-muted-foreground">{tForm("optional")}</span>}
            </label>
            <input
              ref={(node) => {
                inputs.current[field] = node;
              }}
              id={id}
              name={field}
              type={config.type}
              // Phone numbers and email addresses read left to right in every locale.
              dir={field === "name" ? undefined : "ltr"}
              inputMode={field === "phone" ? "tel" : field === "email" ? "email" : undefined}
              autoComplete={config.autoComplete}
              autoCapitalize={field === "name" ? "words" : "off"}
              spellCheck={false}
              value={values[field]}
              placeholder={field === "name" ? tForm("placeholders.fullName") : field === "phone" ? tForm("placeholders.phone") : undefined}
              onChange={(event) => onChange(field, event.target.value)}
              onBlur={() => setTouched((set) => (set.has(field) ? set : new Set(set).add(field)))}
              aria-invalid={issue ? true : undefined}
              aria-required={config.optional ? undefined : true}
              aria-describedby={describedBy}
              className={inputClass(Boolean(issue))}
            />
            {help && (
              <p id={helpId} className="mt-1 text-xs wrap-break-word text-muted-foreground">
                {help}
              </p>
            )}
            {issue && <FieldError id={errorId}>{message(field, issue)}</FieldError>}
          </div>
        );
      })}
    </div>
  );
}
