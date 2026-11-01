"use client";

import { ChevronDown } from "lucide-react";
import { useLocale } from "next-intl";
import { useMemo, type Ref, type SelectHTMLAttributes } from "react";
import { countryName, countryOptions, isCountryCode } from "@/components/address/address-values";
import { SUPPORTED_COUNTRIES, type CountryCode } from "@/lib/validation/address";

export interface CountrySelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "value" | "defaultValue" | "onChange" | "children"> {
  /** ISO 3166-1 alpha-2 code, or "" for none. */
  value: string;
  onChange: (code: CountryCode | "") => void;
  /** Text of the empty option, shown while nothing is selected. */
  placeholder?: string;
  /** Countries to offer (default: SUPPORTED_COUNTRIES). */
  countries?: readonly CountryCode[];
  invalid?: boolean;
  ref?: Ref<HTMLSelectElement>;
}

/**
 * Native country <select>: labels from Intl.DisplayNames in the UI locale
 * (falling back to the code), sorted by the locale's collation. A value that
 * is not in the list (legacy data) stays visible so it can be corrected.
 */
export function CountrySelect({
  value,
  onChange,
  placeholder,
  countries = SUPPORTED_COUNTRIES,
  invalid = false,
  className = "",
  ref,
  ...rest
}: CountrySelectProps) {
  const locale = useLocale();
  const options = useMemo(() => countryOptions(locale, countries), [locale, countries]);
  const unknownValue = value !== "" && !options.some((option) => option.code === value);

  return (
    <div className="relative min-w-0">
      <select
        ref={ref}
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          onChange(isCountryCode(next) ? next : "");
        }}
        aria-invalid={invalid || undefined}
        className={`block h-11 w-full min-w-0 appearance-none truncate rounded-sm border bg-surface ps-3 pe-9 text-base focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-muted-foreground sm:text-sm ${
          invalid ? "border-danger" : "border-border hover:border-brand-300"
        } ${value === "" ? "text-muted-foreground" : "text-foreground"} ${className}`}
        {...rest}
      >
        {value === "" && (
          <option value="" disabled>
            {placeholder ?? ""}
          </option>
        )}
        {unknownValue && (
          <option value={value} suppressHydrationWarning>
            {countryName(locale, value)}
          </option>
        )}
        {options.map((option) => (
          // Intl data can differ slightly between Node and the browser; the label is not worth a re-render.
          <option key={option.code} value={option.code} className="text-foreground" suppressHydrationWarning>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
    </div>
  );
}
