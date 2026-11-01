"use client";

import { Pencil, Star, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { countryName } from "@/components/address/address-values";
import type { AddressDto } from "@/lib/addresses";

export interface AddressCardSelection {
  /** Radio group name shared by the cards of one list. */
  name: string;
  checked: boolean;
  onSelect: () => void;
}

export interface AddressCardProps {
  address: AddressDto;
  /** Address book actions; each button renders only when its handler is given. */
  onEdit?: () => void;
  /** Called after the inline "Delete this address?" confirmation. */
  onDelete?: () => void | Promise<unknown>;
  onSetDefault?: () => void | Promise<unknown>;
  /** Disables the action buttons (e.g. while another request runs). */
  busy?: boolean;
  /** Checkout: renders the card as a radio option ("use this address"). */
  selection?: AddressCardSelection;
  className?: string;
}

const actionClass =
  "inline-flex min-h-9 items-center gap-1.5 rounded-sm px-2 text-sm text-muted-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700 disabled:pointer-events-none disabled:opacity-50";

/**
 * One saved address: recipient, address lines (country name localised with
 * Intl.DisplayNames), phone, courier note and a "Default" badge; optional
 * edit / set-default / delete actions (delete asks inline first) or radio
 * selection for checkout.
 */
export function AddressCard({ address, onEdit, onDelete, onSetDefault, busy = false, selection, className = "" }: AddressCardProps) {
  const t = useTranslations("addressForm");
  const locale = useLocale();
  const baseId = useId();
  const summaryId = `${baseId}-summary`;
  const confirmTextId = `${baseId}-confirm`;
  const radioId = `${baseId}-radio`;
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);

  useEffect(() => {
    if (confirming) confirmButtonRef.current?.focus();
    else if (wasConfirming.current) deleteButtonRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  const disabled = busy || pending;

  async function run(action: (() => void | Promise<unknown>) | undefined) {
    if (!action || disabled) return;
    setPending(true);
    try {
      await action();
    } finally {
      setPending(false);
    }
  }

  async function confirmDelete() {
    await run(onDelete);
    setConfirming(false);
  }

  function handleConfirmKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      setConfirming(false);
    }
  }

  const details = (
    <span id={summaryId} className="block min-w-0">
      <span className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 truncate text-sm font-semibold text-foreground">{address.fullName}</span>
        {address.isDefault && (
          <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">{t("defaultBadge")}</span>
        )}
      </span>
      <span className="mt-1 block text-sm text-foreground">
        <span className="block break-words">{t("lines.street", { street: address.street, building: address.building })}</span>
        {address.apartment && <span className="block break-words">{t("lines.apartment", { apartment: address.apartment })}</span>}
        <span className="block break-words">{t("lines.city", { postalCode: address.postalCode, city: address.city })}</span>
        <span className="block">{countryName(locale, address.country)}</span>
      </span>
      <span className="mt-1 block text-sm text-muted-foreground">
        {/* Phone numbers read left to right in every locale. */}
        <span dir="ltr">{address.phone}</span>
      </span>
      {address.comment && <span className="mt-1 line-clamp-2 block break-words text-xs text-muted-foreground">{address.comment}</span>}
    </span>
  );

  const hasActions = Boolean(onEdit || onDelete || (onSetDefault && !address.isDefault));
  const selected = selection?.checked ?? false;

  return (
    <div
      className={`min-w-0 rounded-md border bg-surface p-4 ${selected ? "border-brand-700 ring-1 ring-brand-700" : "border-border"} ${className}`}
    >
      {selection ? (
        <div className="flex items-start gap-3">
          <input
            id={radioId}
            type="radio"
            name={selection.name}
            value={address.id}
            checked={selection.checked}
            onChange={selection.onSelect}
            className="mt-0.5 size-4 shrink-0 accent-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          />
          <label htmlFor={radioId} className="min-w-0 flex-1 cursor-pointer">
            <span className="sr-only">{t("useThisAddress")}</span>
            {details}
          </label>
        </div>
      ) : (
        details
      )}

      {hasActions && (
        <div className={`mt-3 flex flex-wrap items-center gap-1 border-t border-border pt-2 ${selection ? "ps-7" : ""}`}>
          {confirming ? (
            <div role="group" aria-labelledby={confirmTextId} onKeyDown={handleConfirmKeyDown} className="flex flex-wrap items-center gap-2">
              <span id={confirmTextId} className="text-sm font-medium text-foreground">
                {t("deleteConfirm")}
              </span>
              <button
                ref={confirmButtonRef}
                type="button"
                onClick={confirmDelete}
                disabled={disabled}
                aria-describedby={summaryId}
                className="min-h-9 rounded-sm bg-danger px-3 text-sm font-semibold text-danger-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60"
              >
                {t("deleteConfirmYes")}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                disabled={pending}
                className="min-h-9 rounded-sm border border-border px-3 text-sm text-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                {t("cancel")}
              </button>
            </div>
          ) : (
            <>
              {onEdit && (
                <button type="button" onClick={onEdit} disabled={disabled} aria-describedby={summaryId} className={`${actionClass} hover:text-brand-700`}>
                  <Pencil aria-hidden="true" className="size-4" />
                  {t("edit")}
                </button>
              )}
              {onSetDefault && !address.isDefault && (
                <button type="button" onClick={() => run(onSetDefault)} disabled={disabled} aria-describedby={summaryId} className={`${actionClass} hover:text-brand-700`}>
                  <Star aria-hidden="true" className="size-4" />
                  {t("makeDefault")}
                </button>
              )}
              {onDelete && (
                <button
                  ref={deleteButtonRef}
                  type="button"
                  onClick={() => setConfirming(true)}
                  disabled={disabled}
                  aria-describedby={summaryId}
                  className={`${actionClass} hover:text-danger`}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  {t("delete")}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
