"use client";

import { useFormatter, useTimeZone, useTranslations } from "next-intl";
import { useId, useMemo, useState, type HTMLAttributes, type ReactNode, type Ref } from "react";
import {
  useController,
  type FieldPath,
  type FieldPathByValue,
  type FieldValues,
  type UseControllerProps,
  type UseControllerReturn,
} from "react-hook-form";
import { FieldError } from "@/components/admin/form/FieldError";
import { isoToZonedInput, parseDecimalInput, zonedInputToIso } from "@/components/admin/form/form-utils";
import { HEX_COLOR_PATTERN } from "@/components/admin/form/schema";
import { CategoryTreePicker } from "@/components/admin/ui/CategoryTreePicker";
import { RichTextEditor } from "@/components/admin/ui/RichTextEditor";
import type { CategoryTreeNode } from "@/components/admin/ui/tree-utils";

/**
 * react-hook-form fields for admin forms. Each field is controlled through
 * `useController`, renders a label, optional description, the input and the
 * translated error (FieldError), and wires id / aria-describedby /
 * aria-invalid / aria-required.
 *
 * Pass `control={form.control}` to get type-checked names (the name must point
 * to a value of the field's type: TextField → string, NumberField → number |
 * null, …); without `control` the field uses the surrounding <AdminForm>
 * context and accepts any name.
 *
 * ```tsx
 * <TextField control={form.control} name="sku" label={t("sku")} required maxLength={64} />
 * <NumberField control={form.control} name="basePrice" label={t("price")} decimals={2} min={0} suffix={currency} />
 * <SelectField control={form.control} name="brandId" label={t("brand")} options={brands} placeholder={t("noBrand")} />
 * ```
 */

type ControlOf<TFieldValues extends FieldValues, TTransformed> = UseControllerProps<TFieldValues, FieldPath<TFieldValues>, TTransformed>["control"];

export interface FieldChromeProps {
  label: ReactNode;
  /** Help text under the label (linked with aria-describedby). */
  description?: ReactNode;
  /** Visual "*" + aria-required; the schema enforces it. */
  required?: boolean;
  /** Keep the label for screen readers only. */
  hideLabel?: boolean;
  disabled?: boolean;
  className?: string;
}

interface ControlledFieldProps<TFieldValues extends FieldValues, TName, TTransformed> extends FieldChromeProps {
  name: TName;
  control?: ControlOf<TFieldValues, TTransformed>;
}

type TextValue = string | null | undefined;
type NumberValue = number | null | undefined;
type BooleanValue = boolean | null | undefined;
type ChoiceValue = string | number | null | undefined;

/** Shared input look (also for custom controls). */
export const inputClassName =
  "h-10 w-full min-w-0 rounded-sm border border-border bg-surface px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-70 aria-invalid:border-danger";

function useFieldController<TFieldValues extends FieldValues, TTransformed>(name: string, control: ControlOf<TFieldValues, TTransformed> | undefined): UseControllerReturn<TFieldValues, FieldPath<TFieldValues>> {
  return useController<TFieldValues, FieldPath<TFieldValues>, TTransformed>({ name: name as FieldPath<TFieldValues>, control });
}

export interface FieldIds {
  inputId: string;
  labelId: string;
  descriptionId: string;
  errorId: string;
  /** aria-describedby value (description + error when present). */
  describedBy: string | undefined;
}

function useFieldIds(hasDescription: boolean, hasError: boolean): FieldIds {
  const base = useId();
  const ids = { inputId: `${base}-input`, labelId: `${base}-label`, descriptionId: `${base}-description`, errorId: `${base}-error` };
  const describedBy = [hasDescription ? ids.descriptionId : null, hasError ? ids.errorId : null].filter(Boolean).join(" ") || undefined;
  return { ...ids, describedBy };
}

/** Label + description + control + error layout used by every field (exported for custom fields). */
export function FieldShell({
  ids,
  label,
  description,
  required,
  hideLabel,
  error,
  className,
  children,
  labelFor = true,
}: FieldChromeProps & { ids: FieldIds; error?: string; children: ReactNode; labelFor?: boolean }) {
  const t = useTranslations("admin.form");
  return (
    <div className={`min-w-0 space-y-1.5 ${className ?? ""}`}>
      <label id={ids.labelId} htmlFor={labelFor ? ids.inputId : undefined} className={hideLabel ? "sr-only" : "flex items-center gap-1 text-sm font-medium text-foreground"}>
        {label}
        {required && (
          <span className="text-danger" aria-hidden="true">
            *
          </span>
        )}
        {required && <span className="sr-only">{t("requiredSuffix")}</span>}
      </label>
      {description && (
        <div id={ids.descriptionId} className="text-xs text-muted-foreground">
          {description}
        </div>
      )}
      {children}
      <FieldError id={ids.errorId} message={error} />
    </div>
  );
}

function Adornment({ children }: { children: ReactNode }) {
  return <span className="flex shrink-0 items-center px-3 text-sm text-muted-foreground select-none">{children}</span>;
}

/* ------------------------------------------------------------------ */
/* TextField                                                           */
/* ------------------------------------------------------------------ */

export interface TextFieldProps<TFieldValues extends FieldValues, TName, TTransformed> extends ControlledFieldProps<TFieldValues, TName, TTransformed> {
  type?: "text" | "email" | "url" | "tel" | "search" | "password";
  placeholder?: string;
  autoComplete?: string;
  maxLength?: number;
  /** Shows "12 / 60" under the input (needs maxLength). */
  showCount?: boolean;
  inputMode?: HTMLAttributes<HTMLInputElement>["inputMode"];
  /** Language of the value (translation tabs). */
  lang?: string;
  dir?: "ltr" | "rtl" | "auto";
  prefix?: ReactNode;
  suffix?: ReactNode;
  autoFocus?: boolean;
  /** Applied to every keystroke (e.g. slug: lower-case, no spaces). */
  normalize?: (value: string) => string;
  /** Extra content after the input row (e.g. a "Generate from name" button). */
  after?: ReactNode;
}

export function TextField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPathByValue<TFieldValues, TextValue> = FieldPathByValue<TFieldValues, TextValue>,
  TTransformed = TFieldValues,
>({ name, control, type = "text", placeholder, autoComplete, maxLength, showCount, inputMode, lang, dir, prefix, suffix, autoFocus, normalize, after, disabled, ...chrome }: TextFieldProps<TFieldValues, TName, TTransformed>) {
  const { field, fieldState } = useFieldController<TFieldValues, TTransformed>(name, control);
  const t = useTranslations("admin.form");
  const format = useFormatter();
  const ids = useFieldIds(Boolean(chrome.description), Boolean(fieldState.error?.message));
  const value = (field.value as TextValue) ?? "";
  const input = (
    <input
      ref={field.ref}
      id={ids.inputId}
      name={field.name}
      type={type}
      value={value}
      onChange={(event) => field.onChange(normalize ? normalize(event.target.value) : event.target.value)}
      onBlur={field.onBlur}
      disabled={disabled || field.disabled}
      placeholder={placeholder}
      autoComplete={autoComplete}
      maxLength={maxLength}
      inputMode={inputMode}
      lang={lang}
      dir={dir}
      autoFocus={autoFocus}
      aria-invalid={fieldState.invalid || undefined}
      aria-required={chrome.required || undefined}
      aria-describedby={ids.describedBy}
      className={prefix || suffix ? "h-10 min-w-0 flex-1 bg-transparent px-3 text-sm focus:outline-none" : inputClassName}
    />
  );
  return (
    <FieldShell ids={ids} error={fieldState.error?.message} {...chrome}>
      {prefix || suffix ? (
        <div
          className={`flex min-w-0 items-stretch rounded-sm border bg-surface focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand-700 ${
            fieldState.invalid ? "border-danger" : "border-border"
          } ${disabled ? "bg-surface-muted opacity-70" : ""}`}
        >
          {prefix && <Adornment>{prefix}</Adornment>}
          {input}
          {suffix && <Adornment>{suffix}</Adornment>}
        </div>
      ) : (
        input
      )}
      {showCount && maxLength !== undefined && (
        <p className="text-end text-xs text-muted-foreground tabular-nums">{t("counter", { count: format.number(value.length), max: format.number(maxLength) })}</p>
      )}
      {after}
    </FieldShell>
  );
}

/* ------------------------------------------------------------------ */
/* TextareaField                                                       */
/* ------------------------------------------------------------------ */

export interface TextareaFieldProps<TFieldValues extends FieldValues, TName, TTransformed> extends ControlledFieldProps<TFieldValues, TName, TTransformed> {
  rows?: number;
  placeholder?: string;
  maxLength?: number;
  showCount?: boolean;
  lang?: string;
}

export function TextareaField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPathByValue<TFieldValues, TextValue> = FieldPathByValue<TFieldValues, TextValue>,
  TTransformed = TFieldValues,
>({ name, control, rows = 4, placeholder, maxLength, showCount = maxLength !== undefined, lang, disabled, ...chrome }: TextareaFieldProps<TFieldValues, TName, TTransformed>) {
  const { field, fieldState } = useFieldController<TFieldValues, TTransformed>(name, control);
  const t = useTranslations("admin.form");
  const format = useFormatter();
  const ids = useFieldIds(Boolean(chrome.description), Boolean(fieldState.error?.message));
  const value = (field.value as TextValue) ?? "";
  return (
    <FieldShell ids={ids} error={fieldState.error?.message} {...chrome}>
      <textarea
        ref={field.ref}
        id={ids.inputId}
        name={field.name}
        rows={rows}
        value={value}
        onChange={(event) => field.onChange(event.target.value)}
        onBlur={field.onBlur}
        disabled={disabled || field.disabled}
        placeholder={placeholder}
        maxLength={maxLength}
        lang={lang}
        aria-invalid={fieldState.invalid || undefined}
        aria-required={chrome.required || undefined}
        aria-describedby={ids.describedBy}
        className={`${inputClassName} h-auto resize-y py-2 leading-relaxed`}
      />
      {showCount && maxLength !== undefined && (
        <p className="text-end text-xs text-muted-foreground tabular-nums">{t("counter", { count: format.number(value.length), max: format.number(maxLength) })}</p>
      )}
    </FieldShell>
  );
}

/* ------------------------------------------------------------------ */
/* NumberField                                                         */
/* ------------------------------------------------------------------ */

export interface NumberFieldProps<TFieldValues extends FieldValues, TName, TTransformed> extends ControlledFieldProps<TFieldValues, TName, TTransformed> {
  /** Maximum decimal places shown after blur (default 2; 0 = integer keyboard). */
  decimals?: number;
  /** Always show `decimals` places after blur (prices: 12.50). */
  fixedDecimals?: boolean;
  placeholder?: string;
  prefix?: ReactNode;
  suffix?: ReactNode;
  autoFocus?: boolean;
}

/**
 * Decimal input that accepts the admin's locale format ("12,5" in de/fr/ru,
 * "12.5" in en) and stores a number (null when empty, NaN when unparsable so
 * the schema reports admin.form.errors.number). Digits are shown in Latin
 * script (native digits such as "১২" are accepted while typing). Bounds/decimals are enforced by
 * the schema (decimalField / moneyField / intField).
 */
export function NumberField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPathByValue<TFieldValues, NumberValue> = FieldPathByValue<TFieldValues, NumberValue>,
  TTransformed = TFieldValues,
>({ name, control, decimals = 2, fixedDecimals = false, placeholder, prefix, suffix, autoFocus, disabled, ...chrome }: NumberFieldProps<TFieldValues, TName, TTransformed>) {
  const { field, fieldState } = useFieldController<TFieldValues, TTransformed>(name, control);
  const format = useFormatter();
  const ids = useFieldIds(Boolean(chrome.description), Boolean(fieldState.error?.message));
  const decimalSeparator = useMemo<"." | ",">(() => (format.number(1.5, { numberingSystem: "latn" }).includes(",") ? "," : "."), [format]);
  const value = field.value as NumberValue;
  const display = (number: NumberValue) =>
    typeof number === "number" && Number.isFinite(number)
      ? format.number(number, { useGrouping: false, numberingSystem: "latn", maximumFractionDigits: decimals, minimumFractionDigits: fixedDecimals ? decimals : 0 })
      : "";
  const [text, setText] = useState(() => display(value));
  const [focused, setFocused] = useState(false);
  // Follow external value changes (reset, server values) while the person is not typing.
  const shownText = focused ? text : typeof value === "number" && Number.isNaN(value) ? text : display(value);

  return (
    <FieldShell ids={ids} error={fieldState.error?.message} {...chrome}>
      <div
        className={`flex min-w-0 items-stretch rounded-sm border bg-surface focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand-700 ${
          fieldState.invalid ? "border-danger" : "border-border"
        } ${disabled ? "bg-surface-muted opacity-70" : ""}`}
      >
        {prefix && <Adornment>{prefix}</Adornment>}
        <input
          ref={field.ref}
          id={ids.inputId}
          name={field.name}
          type="text"
          inputMode={decimals === 0 ? "numeric" : "decimal"}
          autoComplete="off"
          autoFocus={autoFocus}
          value={shownText}
          placeholder={placeholder}
          disabled={disabled || field.disabled}
          onFocus={() => {
            setText(shownText);
            setFocused(true);
          }}
          onChange={(event) => {
            setText(event.target.value);
            field.onChange(parseDecimalInput(event.target.value, decimalSeparator));
          }}
          onBlur={() => {
            setFocused(false);
            const parsed = parseDecimalInput(text, decimalSeparator);
            setText(typeof parsed === "number" && Number.isFinite(parsed) ? display(parsed) : text);
            field.onBlur();
          }}
          aria-invalid={fieldState.invalid || undefined}
          aria-required={chrome.required || undefined}
          aria-describedby={ids.describedBy}
          className="h-10 w-full min-w-0 flex-1 bg-transparent px-3 text-sm tabular-nums focus:outline-none"
        />
        {suffix && <Adornment>{suffix}</Adornment>}
      </div>
    </FieldShell>
  );
}

/* ------------------------------------------------------------------ */
/* SelectField                                                         */
/* ------------------------------------------------------------------ */

export interface SelectOption {
  value: string | number;
  label: string;
  disabled?: boolean;
}

export interface SelectFieldProps<TFieldValues extends FieldValues, TName, TTransformed> extends ControlledFieldProps<TFieldValues, TName, TTransformed> {
  options: readonly SelectOption[];
  /** Adds an empty first option (value null), e.g. "No brand". */
  placeholder?: string;
}

/** Native select; the stored value keeps the option's type (number ids stay numbers), empty → null. */
export function SelectField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPathByValue<TFieldValues, ChoiceValue> = FieldPathByValue<TFieldValues, ChoiceValue>,
  TTransformed = TFieldValues,
>({ name, control, options, placeholder, disabled, ...chrome }: SelectFieldProps<TFieldValues, TName, TTransformed>) {
  const { field, fieldState } = useFieldController<TFieldValues, TTransformed>(name, control);
  const ids = useFieldIds(Boolean(chrome.description), Boolean(fieldState.error?.message));
  const value = field.value as ChoiceValue;
  return (
    <FieldShell ids={ids} error={fieldState.error?.message} {...chrome}>
      <select
        ref={field.ref}
        id={ids.inputId}
        name={field.name}
        value={value === null || value === undefined ? "" : String(value)}
        onChange={(event) => {
          const option = options.find((item) => String(item.value) === event.target.value);
          field.onChange(option ? option.value : null);
        }}
        onBlur={field.onBlur}
        disabled={disabled || field.disabled}
        aria-invalid={fieldState.invalid || undefined}
        aria-required={chrome.required || undefined}
        aria-describedby={ids.describedBy}
        className={`${inputClassName} cursor-pointer pe-8`}
      >
        {(placeholder !== undefined || value === null || value === undefined) && <option value="">{placeholder ?? ""}</option>}
        {options.map((option) => (
          <option key={String(option.value)} value={String(option.value)} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

/* ------------------------------------------------------------------ */
/* CheckboxField / SwitchField                                         */
/* ------------------------------------------------------------------ */

export type CheckboxFieldProps<TFieldValues extends FieldValues, TName, TTransformed> = ControlledFieldProps<TFieldValues, TName, TTransformed>;

export function CheckboxField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPathByValue<TFieldValues, BooleanValue> = FieldPathByValue<TFieldValues, BooleanValue>,
  TTransformed = TFieldValues,
>({ name, control, label, description, disabled, className, hideLabel, required }: CheckboxFieldProps<TFieldValues, TName, TTransformed>) {
  const { field, fieldState } = useFieldController<TFieldValues, TTransformed>(name, control);
  const ids = useFieldIds(Boolean(description), Boolean(fieldState.error?.message));
  return (
    <div className={`min-w-0 space-y-1 ${className ?? ""}`}>
      <div className="flex items-start gap-2.5">
        <input
          ref={field.ref}
          id={ids.inputId}
          name={field.name}
          type="checkbox"
          checked={Boolean(field.value)}
          onChange={(event) => field.onChange(event.target.checked)}
          onBlur={field.onBlur}
          disabled={disabled || field.disabled}
          aria-invalid={fieldState.invalid || undefined}
          aria-required={required || undefined}
          aria-describedby={ids.describedBy}
          className="mt-0.5 size-4 shrink-0 cursor-pointer accent-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        />
        <div className="min-w-0">
          <label id={ids.labelId} htmlFor={ids.inputId} className={hideLabel ? "sr-only" : "cursor-pointer text-sm font-medium text-foreground"}>
            {label}
          </label>
          {description && (
            <div id={ids.descriptionId} className="text-xs text-muted-foreground">
              {description}
            </div>
          )}
        </div>
      </div>
      <FieldError id={ids.errorId} message={fieldState.error?.message} />
    </div>
  );
}

/** On/off toggle (role="switch") for flags such as "Active" or "Send status emails". */
export function SwitchField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPathByValue<TFieldValues, BooleanValue> = FieldPathByValue<TFieldValues, BooleanValue>,
  TTransformed = TFieldValues,
>({ name, control, label, description, disabled, className, hideLabel }: CheckboxFieldProps<TFieldValues, TName, TTransformed>) {
  const { field, fieldState } = useFieldController<TFieldValues, TTransformed>(name, control);
  const ids = useFieldIds(Boolean(description), Boolean(fieldState.error?.message));
  const on = Boolean(field.value);
  return (
    <div className={`min-w-0 space-y-1 ${className ?? ""}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <span id={ids.labelId} className={hideLabel ? "sr-only" : "text-sm font-medium text-foreground"}>
            {label}
          </span>
          {description && (
            <div id={ids.descriptionId} className="text-xs text-muted-foreground">
              {description}
            </div>
          )}
        </div>
        <button
          ref={field.ref}
          id={ids.inputId}
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={ids.labelId}
          aria-describedby={ids.describedBy}
          disabled={disabled || field.disabled}
          onClick={() => field.onChange(!on)}
          onBlur={field.onBlur}
          className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-50 ${
            on ? "justify-end bg-brand-700" : "justify-start bg-neutral-300"
          }`}
        >
          <span aria-hidden="true" className="size-5 rounded-full bg-white shadow-sm" />
        </button>
      </div>
      <FieldError id={ids.errorId} message={fieldState.error?.message} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* DateTimeField                                                       */
/* ------------------------------------------------------------------ */

export interface DateTimeFieldProps<TFieldValues extends FieldValues, TName, TTransformed> extends ControlledFieldProps<TFieldValues, TName, TTransformed> {
  /** Wall-clock zone of the input (default: next-intl's time zone, i.e. the app's UTC). */
  timeZone?: string;
  /** Shows a "Clear" button (value → null) when not required. */
  clearable?: boolean;
}

/**
 * <input type="datetime-local"> bound to an ISO string ("2026-11-01T09:30:00.000Z")
 * or null. The wall-clock time is interpreted in `timeZone` (shown under the input).
 */
export function DateTimeField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPathByValue<TFieldValues, TextValue> = FieldPathByValue<TFieldValues, TextValue>,
  TTransformed = TFieldValues,
>({ name, control, timeZone, clearable = true, disabled, ...chrome }: DateTimeFieldProps<TFieldValues, TName, TTransformed>) {
  const { field, fieldState } = useFieldController<TFieldValues, TTransformed>(name, control);
  const t = useTranslations("admin.form");
  const appTimeZone = useTimeZone();
  const zone = timeZone ?? appTimeZone ?? "UTC";
  const ids = useFieldIds(true, Boolean(fieldState.error?.message));
  const value = field.value as TextValue;
  const description = (
    <>
      {chrome.description && <span className="block">{chrome.description}</span>}
      <span className="block">{t("timeZoneHint", { zone })}</span>
    </>
  );
  return (
    <FieldShell ids={ids} error={fieldState.error?.message} {...chrome} description={description}>
      <div className="flex min-w-0 items-center gap-2">
        <input
          ref={field.ref}
          id={ids.inputId}
          name={field.name}
          type="datetime-local"
          value={isoToZonedInput(value, zone)}
          onChange={(event) => {
            const local = event.target.value;
            field.onChange(local === "" ? null : (zonedInputToIso(local, zone) ?? local));
          }}
          onBlur={field.onBlur}
          disabled={disabled || field.disabled}
          aria-invalid={fieldState.invalid || undefined}
          aria-required={chrome.required || undefined}
          aria-describedby={ids.describedBy}
          className={`${inputClassName} max-w-64`}
        />
        {clearable && !chrome.required && value && (
          <button
            type="button"
            onClick={() => field.onChange(null)}
            disabled={disabled}
            className="rounded-sm px-2 py-1 text-sm text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            {t("clear")}
          </button>
        )}
      </div>
    </FieldShell>
  );
}

/* ------------------------------------------------------------------ */
/* ColorField                                                          */
/* ------------------------------------------------------------------ */

export type ColorFieldProps<TFieldValues extends FieldValues, TName, TTransformed> = ControlledFieldProps<TFieldValues, TName, TTransformed>;

/** Native colour picker + "#RRGGBB" text input (validated by hexColorField). */
export function ColorField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPathByValue<TFieldValues, TextValue> = FieldPathByValue<TFieldValues, TextValue>,
  TTransformed = TFieldValues,
>({ name, control, disabled, ...chrome }: ColorFieldProps<TFieldValues, TName, TTransformed>) {
  const { field, fieldState } = useFieldController<TFieldValues, TTransformed>(name, control);
  const t = useTranslations("admin.form");
  const ids = useFieldIds(Boolean(chrome.description), Boolean(fieldState.error?.message));
  const value = (field.value as TextValue) ?? "";
  const valid = HEX_COLOR_PATTERN.test(value);
  return (
    <FieldShell ids={ids} error={fieldState.error?.message} {...chrome}>
      <div className="flex min-w-0 items-center gap-2">
        <input
          type="color"
          value={valid ? value.toLowerCase() : "#000000"}
          onChange={(event) => field.onChange(event.target.value.toUpperCase())}
          disabled={disabled || field.disabled}
          aria-label={t("pickColor")}
          aria-describedby={ids.describedBy}
          className="h-10 w-12 shrink-0 cursor-pointer rounded-sm border border-border bg-surface p-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-700"
        />
        <input
          ref={field.ref}
          id={ids.inputId}
          name={field.name}
          type="text"
          value={value}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          placeholder="#6D28D9"
          dir="ltr"
          onChange={(event) => {
            const raw = event.target.value.trim();
            field.onChange(/^[0-9a-fA-F]{6}$/.test(raw) ? `#${raw}` : raw);
          }}
          onBlur={field.onBlur}
          disabled={disabled || field.disabled}
          aria-invalid={fieldState.invalid || undefined}
          aria-required={chrome.required || undefined}
          aria-describedby={ids.describedBy}
          className={`${inputClassName} max-w-36 font-mono uppercase`}
        />
        <span aria-hidden="true" className="size-8 shrink-0 rounded-sm border border-border" style={{ backgroundColor: valid ? value : "transparent" }} />
      </div>
    </FieldShell>
  );
}

/* ------------------------------------------------------------------ */
/* RichTextField / CategoryTreeField                                   */
/* ------------------------------------------------------------------ */

export interface RichTextFieldProps<TFieldValues extends FieldValues, TName, TTransformed> extends ControlledFieldProps<TFieldValues, TName, TTransformed> {
  rows?: number;
  maxLength?: number;
  placeholder?: string;
  lang?: string;
}

export function RichTextField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPathByValue<TFieldValues, TextValue> = FieldPathByValue<TFieldValues, TextValue>,
  TTransformed = TFieldValues,
>({ name, control, rows, maxLength, placeholder, lang, disabled, ...chrome }: RichTextFieldProps<TFieldValues, TName, TTransformed>) {
  const { field, fieldState } = useFieldController<TFieldValues, TTransformed>(name, control);
  const ids = useFieldIds(Boolean(chrome.description), Boolean(fieldState.error?.message));
  return (
    <FieldShell ids={ids} error={fieldState.error?.message} {...chrome}>
      <RichTextEditor
        id={ids.inputId}
        name={field.name}
        value={(field.value as TextValue) ?? ""}
        onChange={(next) => field.onChange(next)}
        onBlur={field.onBlur}
        rows={rows}
        maxLength={maxLength}
        placeholder={placeholder}
        lang={lang}
        disabled={disabled || field.disabled}
        invalid={fieldState.invalid}
        describedBy={ids.describedBy}
        textareaRef={field.ref as Ref<HTMLTextAreaElement>}
      />
    </FieldShell>
  );
}

export interface CategoryTreeFieldProps<TFieldValues extends FieldValues, TName, TTransformed> extends ControlledFieldProps<TFieldValues, TName, TTransformed> {
  tree: readonly CategoryTreeNode[];
  leafOnly?: boolean;
  disabledIds?: readonly number[];
  maxLevel?: number;
  allowClear?: boolean;
  placeholder?: string;
}

export function CategoryTreeField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPathByValue<TFieldValues, NumberValue> = FieldPathByValue<TFieldValues, NumberValue>,
  TTransformed = TFieldValues,
>({ name, control, tree, leafOnly, disabledIds, maxLevel, allowClear, placeholder, disabled, ...chrome }: CategoryTreeFieldProps<TFieldValues, TName, TTransformed>) {
  const { field, fieldState } = useFieldController<TFieldValues, TTransformed>(name, control);
  const ids = useFieldIds(Boolean(chrome.description), Boolean(fieldState.error?.message));
  const value = field.value as NumberValue;
  return (
    <FieldShell ids={ids} error={fieldState.error?.message} {...chrome} labelFor={false}>
      <CategoryTreePicker
        id={ids.inputId}
        tree={tree}
        value={typeof value === "number" ? value : null}
        onChange={(next) => field.onChange(next)}
        onBlur={field.onBlur}
        leafOnly={leafOnly}
        disabledIds={disabledIds}
        maxLevel={maxLevel}
        allowClear={allowClear}
        placeholder={placeholder}
        labelledBy={ids.labelId}
        describedBy={ids.describedBy}
        invalid={fieldState.invalid}
        disabled={disabled || field.disabled}
        buttonRef={field.ref as Ref<HTMLButtonElement>}
      />
    </FieldShell>
  );
}

/* ------------------------------------------------------------------ */
/* CustomField                                                         */
/* ------------------------------------------------------------------ */

export interface CustomFieldProps<TFieldValues extends FieldValues, TName extends FieldPath<TFieldValues>, TTransformed>
  extends ControlledFieldProps<TFieldValues, TName, TTransformed> {
  /** Render your control; spread `ids`/`aria` onto it and call field.onChange / onBlur. */
  render: (props: {
    field: UseControllerReturn<TFieldValues, FieldPath<TFieldValues>>["field"];
    invalid: boolean;
    ids: FieldIds;
    aria: { id: string; "aria-invalid": true | undefined; "aria-describedby": string | undefined; "aria-required": true | undefined };
  }) => ReactNode;
}

/** Any custom control with the standard label / description / error chrome. */
export function CustomField<TFieldValues extends FieldValues = FieldValues, TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>, TTransformed = TFieldValues>({
  name,
  control,
  render,
  ...chrome
}: CustomFieldProps<TFieldValues, TName, TTransformed>) {
  const { field, fieldState } = useFieldController<TFieldValues, TTransformed>(name, control);
  const ids = useFieldIds(Boolean(chrome.description), Boolean(fieldState.error?.message));
  return (
    <FieldShell ids={ids} error={fieldState.error?.message} {...chrome}>
      {render({
        field,
        invalid: fieldState.invalid,
        ids,
        aria: { id: ids.inputId, "aria-invalid": fieldState.invalid || undefined, "aria-describedby": ids.describedBy, "aria-required": chrome.required || undefined },
      })}
    </FieldShell>
  );
}
