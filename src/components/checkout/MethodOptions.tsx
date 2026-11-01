"use client";

import { useId, type ReactNode } from "react";
import { optionCardClass, radioClass } from "./ui";

export interface MethodOption<T extends string> {
  value: T;
  title: string;
  description: string;
  icon: ReactNode;
  /** Small text at the end of the card (e.g. the delivery fee). */
  note?: string;
}

/** A radio group rendered as side-by-side cards (stacked on narrow phones). */
export function MethodOptions<T extends string>({
  legend,
  value,
  options,
  onChange,
}: {
  legend: string;
  value: T;
  options: readonly MethodOption<T>[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{legend}</legend>
      <div className="grid min-w-0 gap-2 min-[420px]:grid-cols-2">
        {options.map((option) => (
          <label key={option.value} className={optionCardClass}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className={radioClass}
            />
            <span aria-hidden="true" className="mt-px shrink-0 text-brand-700">
              {option.icon}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold wrap-break-word text-foreground">{option.title}</span>
              <span className="mt-0.5 block text-xs wrap-break-word text-muted-foreground">{option.description}</span>
              {option.note && <span className="mt-1 block text-xs font-medium wrap-break-word text-foreground">{option.note}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
