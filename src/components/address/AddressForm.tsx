"use client";

import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type FormEvent, type HTMLAttributes, type ReactElement, type Ref } from "react";
import { CountrySelect } from "@/components/address/CountrySelect";
import {
  fieldsFor,
  isAddressErrorKey,
  validateAddressForm,
  type AddressFieldIssue,
  type AddressFieldIssues,
  type AddressFieldName,
  type AddressFormMode,
  type AddressFormValues,
  type AddressParsed,
  type AddressValidation,
} from "@/components/address/address-values";

/** Imperative API (pass `ref`) for parents that own the surrounding <form>, e.g. checkout. */
export interface AddressFormHandle {
  /** Shows every field's error, focuses the first invalid field and returns whether the values are valid. */
  validate(): boolean;
  /** Moves focus to a field. */
  focus(field: AddressFieldName): void;
}

export interface AddressFormProps<M extends AddressFormMode = AddressFormMode> {
  /** "courier" = address fields only (checkout); "book" adds full name and phone (address book). */
  mode: M;
  /** Controlled values; start from `emptyAddressFormValues()` or `addressToFormValues(dto)`. */
  value: AddressFormValues;
  /** Called on every edit with the new values and whether they pass the schema. */
  onChange: (values: AddressFormValues, valid: boolean) => void;
  /**
   * Field errors from the server (`fieldErrors` of an action result): field → key
   * under `addressForm.errors`. Each one shows until the shopper edits that field;
   * when a new set arrives, the first errored field receives focus.
   */
  errors?: Readonly<Partial<Record<string, string>>>;
  /** Checkout: "Save this address for next time". */
  showSaveCheckbox?: boolean;
  saveChecked?: boolean;
  onSaveChange?: (checked: boolean) => void;
  /** Address book: "Make this my default address". */
  showDefaultCheckbox?: boolean;
  makeDefaultChecked?: boolean;
  onMakeDefaultChange?: (checked: boolean) => void;
  disabled?: boolean;
  /** Visible legend for the fieldset. */
  legend?: string;
  /**
   * Standalone mode: when set, the component renders its own <form> with
   * Save / Cancel buttons and calls this with the parsed values after a
   * successful client-side validation. Leave it out when embedding the
   * fields in a larger form (never nest forms) and use `ref.validate()`.
   */
  onSubmit?: (values: AddressParsed<M>) => void;
  onCancel?: () => void;
  /** Disables the fields and shows the saving label on the submit button. */
  submitting?: boolean;
  /** Submit button text (default `addressForm.save`). */
  submitLabel?: string;
  /** Form-level error (e.g. a translated action error), announced with role="alert". */
  formError?: string | null;
  className?: string;
  ref?: Ref<AddressFormHandle>;
}

type InputMode = HTMLAttributes<HTMLInputElement>["inputMode"];

interface FieldConfig {
  autoComplete: string;
  optional?: boolean;
  /** Spans both columns from `sm`. */
  wide?: boolean;
  help?: "phone" | "comment";
  autoCapitalize?: "words" | "characters" | "off";
  spellCheck?: boolean;
}

const FIELD_CONFIG: Record<AddressFieldName, FieldConfig> = {
  fullName: { autoComplete: "name", autoCapitalize: "words", spellCheck: false },
  phone: { autoComplete: "tel", help: "phone", spellCheck: false },
  country: { autoComplete: "country" },
  city: { autoComplete: "address-level2", autoCapitalize: "words" },
  street: { autoComplete: "address-line1", autoCapitalize: "words", wide: true },
  // Autofill usually puts the house number into address-line1; keep it from filling this one with something else.
  building: { autoComplete: "off", spellCheck: false },
  apartment: { autoComplete: "address-line2", optional: true, spellCheck: false },
  postalCode: { autoComplete: "postal-code", autoCapitalize: "characters", spellCheck: false },
  comment: { autoComplete: "off", optional: true, wide: true, help: "comment" },
};

/** Countries whose postcodes are digits only (a numeric keypad is enough); others may contain letters or hyphens. */
const NUMERIC_POSTAL_COUNTRIES: ReadonlySet<string> = new Set(["US", "RU", "BD", "ES", "CN", "DE", "FR", "TR", "IT", "IN"]);

type FieldControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const addTo = <T,>(set: ReadonlySet<T>, item: T): ReadonlySet<T> => (set.has(item) ? set : new Set(set).add(item));

const controlClass = (invalid: boolean) =>
  `block w-full min-w-0 rounded-sm border bg-surface px-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-muted-foreground sm:text-sm ${
    invalid ? "border-danger" : "border-border hover:border-brand-300"
  }`;

/**
 * Accessible address fields with instant validation against the shared Zod
 * schemas (src/lib/validation/address.ts). Errors appear after a field loses
 * focus (then update while typing), for every field after a submit attempt,
 * and from the server via `errors`. One column on phones, two from `sm`.
 */
export function AddressForm<M extends AddressFormMode>({
  mode,
  value,
  onChange,
  errors,
  showSaveCheckbox = false,
  saveChecked = false,
  onSaveChange,
  showDefaultCheckbox = false,
  makeDefaultChecked = false,
  onMakeDefaultChange,
  disabled = false,
  legend,
  onSubmit,
  onCancel,
  submitting = false,
  submitLabel,
  formError,
  className = "",
  ref,
}: AddressFormProps<M>) {
  const t = useTranslations("addressForm");
  const baseId = useId();
  const fields = fieldsFor(mode);
  const validation = useMemo(() => validateAddressForm(mode, value), [mode, value]);
  const controls = useRef<Partial<Record<AddressFieldName, FieldControl | null>>>({});

  const [touched, setTouched] = useState<ReadonlySet<AddressFieldName>>(() => new Set());
  const [showAll, setShowAll] = useState(false);

  // Server errors stay visible until the field is edited; a new set of errors resets that.
  const errorsKey = errors ? JSON.stringify(errors) : "";
  const [seenErrorsKey, setSeenErrorsKey] = useState(errorsKey);
  const [editedSinceErrors, setEditedSinceErrors] = useState<ReadonlySet<AddressFieldName>>(() => new Set());
  if (errorsKey !== seenErrorsKey) {
    setSeenErrorsKey(errorsKey);
    setEditedSinceErrors(new Set());
  }
  const firstServerErrorField = fields.find((field) => errors?.[field]) ?? null;

  useEffect(() => {
    if (firstServerErrorField) controls.current[firstServerErrorField]?.focus();
  }, [errorsKey, firstServerErrorField]);

  function focusFirstInvalid(issues: AddressFieldIssues) {
    const first = fields.find((field) => issues[field]);
    if (first) controls.current[first]?.focus();
  }

  function runValidation(): AddressValidation<M> {
    setShowAll(true);
    const result = validateAddressForm(mode, value);
    if (!result.success) focusFirstInvalid(result.issues);
    return result;
  }

  // No dependency list: the handle is rebuilt each render so it always validates the current value.
  useImperativeHandle(ref, () => ({
    validate: () => runValidation().success,
    focus: (field) => controls.current[field]?.focus(),
  }));

  function issueFor(field: AddressFieldName): AddressFieldIssue | null {
    const client = validation.issues[field];
    if (client && (showAll || touched.has(field))) return client;
    const server = errors?.[field];
    if (server && !editedSinceErrors.has(field)) {
      if (client && client.key === server) return client;
      return { key: isAddressErrorKey(server) ? server : "invalid" };
    }
    return null;
  }

  function messageFor(issue: AddressFieldIssue): string {
    if (issue.key === "tooShort" && issue.min !== undefined) return t("errorLimits.tooShort", { min: issue.min });
    if (issue.key === "tooLong" && issue.max !== undefined) return t("errorLimits.tooLong", { max: issue.max });
    return t(`errors.${issue.key}`);
  }

  function change(field: AddressFieldName, next: string) {
    const values: AddressFormValues = { ...value, [field]: next };
    if (errors?.[field]) {
      setEditedSinceErrors((set) => addTo(set, field));
      setTouched((set) => addTo(set, field));
    }
    onChange(values, validateAddressForm(mode, values).success);
  }

  function blur(field: AddressFieldName) {
    setTouched((set) => addTo(set, field));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || disabled) return;
    const result = runValidation();
    if (!result.success) return;
    // Valid values stay valid; start fresh in case the parent reuses the form for another address.
    setShowAll(false);
    setTouched(new Set());
    onSubmit?.(result.data);
  }

  function renderField(field: AddressFieldName) {
    const config = FIELD_CONFIG[field];
    const id = `${baseId}-${field}`;
    const errorId = `${id}-error`;
    const helpId = `${id}-help`;
    const issue = issueFor(field);
    const describedBy = [issue ? errorId : null, config.help ? helpId : null].filter(Boolean).join(" ") || undefined;
    const shared = {
      id,
      name: field,
      "aria-invalid": issue ? true : undefined,
      "aria-describedby": describedBy,
      "aria-required": config.optional ? undefined : true,
      onBlur: () => blur(field),
      ref: (node: FieldControl | null) => {
        controls.current[field] = node;
      },
    } as const;

    let control: ReactElement;
    if (field === "country") {
      control = (
        <CountrySelect
          {...shared}
          value={value.country}
          onChange={(code) => change("country", code)}
          placeholder={t("placeholders.country")}
          invalid={Boolean(issue)}
          autoComplete={config.autoComplete}
        />
      );
    } else if (field === "comment") {
      control = (
        <textarea
          {...shared}
          value={value.comment}
          onChange={(event) => change("comment", event.target.value)}
          placeholder={t("placeholders.comment")}
          autoComplete={config.autoComplete}
          rows={3}
          className={`${controlClass(Boolean(issue))} min-h-24 resize-y py-2`}
        />
      );
    } else {
      let inputMode: InputMode = undefined;
      if (field === "phone") inputMode = "tel";
      else if (field === "postalCode") inputMode = NUMERIC_POSTAL_COUNTRIES.has(value.country) ? "numeric" : "text";
      control = (
        <input
          {...shared}
          type={field === "phone" ? "tel" : "text"}
          // Phone numbers read left to right in every locale.
          dir={field === "phone" ? "ltr" : undefined}
          inputMode={inputMode}
          value={value[field]}
          onChange={(event) => change(field, event.target.value)}
          placeholder={t(`placeholders.${field}`)}
          autoComplete={config.autoComplete}
          autoCapitalize={config.autoCapitalize}
          spellCheck={config.spellCheck}
          className={`${controlClass(Boolean(issue))} h-11`}
        />
      );
    }

    return (
      <div key={field} className={`min-w-0 ${config.wide ? "sm:col-span-2" : ""}`}>
        <label htmlFor={id} className="mb-1 block text-sm font-medium text-foreground">
          {t(`labels.${field}`)}
          {config.optional && <span className="ms-1 font-normal text-muted-foreground">{t("optional")}</span>}
        </label>
        {control}
        {config.help && (
          <p id={helpId} className="mt-1 text-xs text-muted-foreground">
            {t(`help.${config.help}`)}
          </p>
        )}
        {issue && (
          <p id={errorId} className="mt-1 flex items-start gap-1 text-sm text-danger">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{messageFor(issue)}</span>
          </p>
        )}
      </div>
    );
  }

  const checkboxClass =
    "mt-0.5 size-4 shrink-0 accent-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

  const body = (
    <fieldset disabled={disabled || submitting} className="min-w-0">
      {legend && <legend className="mb-3 text-base font-semibold text-foreground">{legend}</legend>}
      {formError && (
        <p role="alert" className="mb-4 flex items-start gap-2 rounded-sm border border-danger bg-surface p-3 text-sm text-danger">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{formError}</span>
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {fields.map(renderField)}
        {(showSaveCheckbox || showDefaultCheckbox) && (
          <div className="space-y-3 sm:col-span-2">
            {showSaveCheckbox && (
              <label className="flex items-start gap-2 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={saveChecked}
                  onChange={(event) => onSaveChange?.(event.target.checked)}
                  className={checkboxClass}
                />
                <span>{t("saveForNextTime")}</span>
              </label>
            )}
            {showDefaultCheckbox && (
              <label className="flex items-start gap-2 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={makeDefaultChecked}
                  onChange={(event) => onMakeDefaultChange?.(event.target.checked)}
                  className={checkboxClass}
                />
                <span>{t("setAsDefault")}</span>
              </label>
            )}
          </div>
        )}
      </div>
    </fieldset>
  );

  if (!onSubmit) return <div className={`min-w-0 ${className}`}>{body}</div>;

  return (
    <form noValidate onSubmit={handleSubmit} aria-busy={submitting || undefined} className={`min-w-0 ${className}`}>
      {body}
      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="h-11 rounded-sm border border-border px-4 text-sm font-medium text-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60"
          >
            {t("cancel")}
          </button>
        )}
        <button
          type="submit"
          disabled={submitting || disabled}
          className="h-11 rounded-sm bg-brand-700 px-5 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60"
        >
          {submitting ? t("saving") : (submitLabel ?? t("save"))}
        </button>
      </div>
    </form>
  );
}
