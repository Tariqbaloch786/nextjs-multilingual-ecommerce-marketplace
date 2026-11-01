"use client";

import { CircleAlert, MapPin, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import {
  createAddressAction,
  deleteAddressAction,
  setDefaultAddressAction,
  updateAddressAction,
  type AddressActionResult,
} from "@/actions/addresses";
import { AddressCard } from "@/components/address/AddressCard";
import { AddressForm, type AddressFormHandle } from "@/components/address/AddressForm";
import {
  addressToFormValues,
  defaultCountryFor,
  emptyAddressFormValues,
  type AddressFormValues,
} from "@/components/address/address-values";
import { isLocaleCode } from "@/config/site";
import type { AddressDto } from "@/lib/addresses";
import { useToastStore } from "@/stores/toast";

type Editor = { kind: "create" } | { kind: "edit"; id: number };

/** Where focus goes after the next render: the list heading, the add button, or one address card. */
type FocusTarget = "heading" | "add" | { addressId: number };

type Props = {
  initialAddresses: AddressDto[];
  /** MAX_ADDRESSES_PER_USER (passed from the server; the lib is server-only). */
  max: number;
  /** Prefill for a new address: the account's name and phone. */
  defaults: { fullName: string; phone: string };
};

type ActionFailure = Exclude<AddressActionResult, { ok: true }>;

/**
 * Address book: saved addresses as AddressCards (default badge, edit, set
 * default, delete with inline confirmation) and the stage-1 AddressForm in
 * "book" mode for adding and editing. Every action returns the full sorted
 * list, which replaces the local state. After a save or delete, focus moves
 * to the list heading so keyboard users keep their place; after "Set as
 * default" (whose button disappears while the card moves to the top) it
 * moves to that card.
 */
export function AddressBook({ initialAddresses, max, defaults }: Props) {
  const t = useTranslations("account.addresses");
  const tForm = useTranslations("addressForm");
  const pageLocale = useLocale();
  const showToast = useToastStore((state) => state.show);
  const headingId = useId();

  const [addresses, setAddresses] = useState(initialAddresses);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [values, setValues] = useState<AddressFormValues>(() => emptyAddressFormValues());
  const [makeDefault, setMakeDefault] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string> | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [listBusy, setListBusy] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<AddressFormHandle>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef(new Map<number, HTMLLIElement>());
  const pendingFocus = useRef<FocusTarget | null>(null);

  const atLimit = addresses.length >= max;
  const editingAddress = editor?.kind === "edit" ? addresses.find((address) => address.id === editor.id) : undefined;
  // The default address cannot be "made default" again; the first address becomes default anyway.
  const showDefaultCheckbox = !(editingAddress?.isDefault ?? false) && (editor?.kind === "edit" || addresses.length > 0);

  // Focus the first field when an editor opens; after it closes, move focus where the action asked.
  useEffect(() => {
    if (editor) {
      editorRef.current?.scrollIntoView({ block: "nearest" });
      formRef.current?.focus("fullName");
    }
  }, [editor, formKey]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if (typeof target === "object") {
      const item = itemRefs.current.get(target.addressId);
      if (item) {
        item.focus();
        return;
      }
    }
    // The heading is gone once the last address is deleted; fall back to the add button.
    (target === "add" ? addButtonRef.current : (headingRef.current ?? addButtonRef.current))?.focus();
  });

  function failureText(result: ActionFailure): string {
    switch (result.error) {
      case "auth_required":
        return tForm("errors.authRequired");
      case "not_found":
        return tForm("errors.notFound");
      case "limit_reached":
        return tForm("errors.limitReached", { max: result.max });
      default:
        return tForm("errors.generic");
    }
  }

  function resetEditorState() {
    setFieldErrors(undefined);
    setFormError(null);
    setFormKey((key) => key + 1);
  }

  function openCreate() {
    if (atLimit) return;
    const country = isLocaleCode(pageLocale) ? defaultCountryFor(pageLocale) : "";
    setValues(emptyAddressFormValues({ country, fullName: defaults.fullName, phone: defaults.phone }));
    setMakeDefault(false);
    resetEditorState();
    setEditor({ kind: "create" });
  }

  function openEdit(address: AddressDto) {
    setValues(addressToFormValues(address));
    // Unticked: the default stays where it is unless the user ticks the box (the default's own box is hidden).
    setMakeDefault(false);
    resetEditorState();
    setEditor({ kind: "edit", id: address.id });
  }

  function closeEditor(focus: "heading" | "add") {
    pendingFocus.current = focus;
    setEditor(null);
    setFieldErrors(undefined);
    setFormError(null);
  }

  async function save() {
    if (!editor || submitting) return;
    setSubmitting(true);
    setFormError(null);
    try {
      // Only a box the user can see (and ticked) moves the default.
      const moveDefault = showDefaultCheckbox && makeDefault;
      const result =
        editor.kind === "create"
          ? await createAddressAction({ values, makeDefault: moveDefault })
          : await updateAddressAction({ id: editor.id, values, makeDefault: moveDefault });
      if (result.ok) {
        setAddresses(result.addresses);
        closeEditor("heading");
        showToast(t("saved"));
        return;
      }
      if (result.error === "validation") {
        setFieldErrors(result.fieldErrors);
        if (Object.keys(result.fieldErrors).length === 0) setFormError(tForm("errors.generic"));
        return;
      }
      setFormError(failureText(result));
    } catch (error) {
      console.error("[account] address save failed", error);
      setFormError(tForm("errors.generic"));
    } finally {
      setSubmitting(false);
    }
  }

  async function runListAction(action: () => Promise<AddressActionResult>, success: string, focusAfter: FocusTarget | null) {
    setListError(null);
    setListBusy(true);
    try {
      const result = await action();
      if (result.ok) {
        setAddresses(result.addresses);
        if (editor?.kind === "edit") {
          const edited = result.addresses.find((address) => address.id === editor.id);
          if (!edited) setEditor(null);
          // The default moved to or away from the address being edited: a tick from before no longer reflects a choice.
          else if (edited.isDefault !== editingAddress?.isDefault) setMakeDefault(false);
        }
        if (focusAfter) pendingFocus.current = focusAfter;
        showToast(success);
      } else {
        setListError(failureText(result));
      }
    } catch (error) {
      console.error("[account] address action failed", error);
      setListError(tForm("errors.generic"));
    } finally {
      setListBusy(false);
    }
  }

  const editorForm = (title: string) => (
    <div ref={editorRef} className="rounded-md border border-brand-300 bg-surface p-4 md:p-5">
      <AddressForm
        key={formKey}
        ref={formRef}
        mode="book"
        legend={title}
        value={values}
        onChange={(next) => setValues(next)}
        errors={fieldErrors}
        showDefaultCheckbox={showDefaultCheckbox}
        makeDefaultChecked={makeDefault}
        onMakeDefaultChange={setMakeDefault}
        onSubmit={() => void save()}
        onCancel={() => closeEditor(editor?.kind === "create" ? "add" : "heading")}
        submitting={submitting}
        formError={formError}
      />
    </div>
  );

  return (
    <div className="@container space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">{t("intro")}</p>
        <button
          ref={addButtonRef}
          type="button"
          onClick={openCreate}
          aria-disabled={atLimit || undefined}
          aria-expanded={editor?.kind === "create"}
          className="inline-flex min-h-10 items-center gap-2 rounded-sm bg-brand-700 px-4 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
        >
          <Plus aria-hidden="true" className="size-4" />
          {tForm("addNew")}
        </button>
      </div>

      {atLimit && <p className="text-sm text-muted-foreground">{tForm("errors.limitReached", { max })}</p>}

      {listError && (
        <p role="alert" className="flex items-start gap-2 rounded-sm border border-danger bg-surface p-3 text-sm text-danger">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 wrap-break-word">{listError}</span>
        </p>
      )}

      {editor?.kind === "create" && editorForm(tForm("newTitle"))}

      {addresses.length === 0 ? (
        editor === null && (
          <div className="rounded-md border border-border bg-surface px-4 py-10 text-center">
            <span aria-hidden="true" className="mx-auto flex size-14 items-center justify-center rounded-full bg-brand-50 text-brand-700">
              <MapPin className="size-7" />
            </span>
            <p className="mt-4 text-lg font-semibold wrap-break-word">{tForm("empty")}</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground wrap-break-word">{tForm("emptyHint")}</p>
          </div>
        )
      ) : (
        <section aria-labelledby={headingId}>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 id={headingId} ref={headingRef} tabIndex={-1} className="rounded-xs text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
              {t("listLabel")}
            </h2>
            <p className="text-sm text-muted-foreground">{t("countOfMax", { count: addresses.length, max })}</p>
          </div>
          <ul className="grid gap-3 @2xl:grid-cols-2">
            {addresses.map((address) =>
              editor?.kind === "edit" && editor.id === address.id ? (
                <li key={address.id} className="min-w-0 @2xl:col-span-2">
                  {editorForm(tForm("editTitle"))}
                </li>
              ) : (
                <li
                  key={address.id}
                  ref={(node) => {
                    if (node) itemRefs.current.set(address.id, node);
                    return () => {
                      itemRefs.current.delete(address.id);
                    };
                  }}
                  // Focus target after "Set as default" (the card's own button disappears); not in the tab order.
                  tabIndex={-1}
                  className="min-w-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >
                  <AddressCard
                    address={address}
                    busy={listBusy || submitting}
                    onEdit={() => openEdit(address)}
                    onSetDefault={() =>
                      runListAction(() => setDefaultAddressAction({ id: address.id }), t("defaultChanged"), { addressId: address.id })
                    }
                    onDelete={() => runListAction(() => deleteAddressAction({ id: address.id }), t("deleted"), "heading")}
                    className="h-full"
                  />
                </li>
              ),
            )}
          </ul>
        </section>
      )}
    </div>
  );
}
