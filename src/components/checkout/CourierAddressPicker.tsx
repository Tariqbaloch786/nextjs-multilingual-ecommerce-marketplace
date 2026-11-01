"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useImperativeHandle, useRef, type Ref } from "react";
import { AddressCard } from "@/components/address/AddressCard";
import { AddressForm, type AddressFormHandle } from "@/components/address/AddressForm";
import type { AddressFormValues } from "@/components/address/address-values";
import type { AddressDto } from "@/lib/addresses";
import { FieldError, optionCardClass, radioClass } from "./ui";

/** A saved address id, or "new" for the inline form. */
export type AddressChoice = number | "new";

export interface CourierPickerHandle {
  /** Shows the form's errors and focuses the first invalid field, or focuses the address choice. */
  reveal(): void;
}

interface Props {
  addresses: readonly AddressDto[];
  choice: AddressChoice;
  onChoiceChange: (choice: AddressChoice) => void;
  values: AddressFormValues;
  onValuesChange: (values: AddressFormValues) => void;
  saveAddress: boolean;
  onSaveChange: (checked: boolean) => void;
  /** `fieldErrors` from an address_invalid result (keys under addressForm.errors). */
  serverErrors?: Readonly<Record<string, string>>;
  /** Translated section-level error (e.g. the saved address was deleted meanwhile). */
  error: string | null;
  ref?: Ref<CourierPickerHandle>;
}

/**
 * Courier destination: saved addresses as radio cards (stage-1 AddressCard
 * with `selection`) plus a "New address" option that reveals the stage-1
 * AddressForm in "courier" mode with "Save this address for next time".
 * Without saved addresses the form is shown directly. Recipient name and
 * phone live in the Recipient section.
 */
export function CourierAddressPicker({ addresses, choice, onChoiceChange, values, onValuesChange, saveAddress, onSaveChange, serverErrors, error, ref }: Props) {
  const t = useTranslations("checkout.delivery.courier");
  const baseId = useId();
  const errorId = `${baseId}-error`;
  const groupName = `${baseId}-address`;
  const formRef = useRef<AddressFormHandle>(null);
  const listRef = useRef<HTMLFieldSetElement>(null);
  const showForm = addresses.length === 0 || choice === "new";

  useImperativeHandle(ref, () => ({
    reveal: () => {
      if (showForm) {
        formRef.current?.validate();
        return;
      }
      const checked = listRef.current?.querySelector<HTMLInputElement>("input[type=radio]:checked");
      (checked ?? listRef.current?.querySelector<HTMLInputElement>("input[type=radio]"))?.focus();
    },
  }));

  const form = (
    <AddressForm
      ref={formRef}
      mode="courier"
      value={values}
      onChange={(next) => onValuesChange(next)}
      errors={serverErrors}
      showSaveCheckbox
      saveChecked={saveAddress}
      onSaveChange={onSaveChange}
      legend={t("formLegend")}
    />
  );

  return (
    <div className="min-w-0 space-y-4">
      {addresses.length > 0 && (
        <fieldset ref={listRef} className="min-w-0">
          <legend className="mb-2 max-w-full text-sm font-semibold wrap-break-word">{t("savedLabel")}</legend>
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            {addresses.map((address) => (
              <AddressCard
                key={address.id}
                address={address}
                selection={{ name: groupName, checked: choice === address.id, onSelect: () => onChoiceChange(address.id) }}
              />
            ))}
            <label className={`${optionCardClass} p-4`}>
              <input
                type="radio"
                name={groupName}
                value="new"
                checked={choice === "new"}
                onChange={() => onChoiceChange("new")}
                aria-describedby={error ? errorId : undefined}
                className={radioClass}
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <Plus aria-hidden="true" className="size-4 shrink-0 text-brand-700" />
                  <span className="min-w-0 wrap-break-word">{t("newAddress")}</span>
                </span>
                <span className="mt-0.5 block text-sm wrap-break-word text-muted-foreground">{t("newAddressDescription")}</span>
              </span>
            </label>
          </div>
        </fieldset>
      )}
      {error && <FieldError id={errorId}>{error}</FieldError>}
      {showForm && <div className={addresses.length > 0 ? "border-t border-border pt-4" : undefined}>{form}</div>}
    </div>
  );
}
