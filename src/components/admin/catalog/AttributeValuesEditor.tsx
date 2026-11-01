"use client";

import { ArrowDown, ArrowUp, GripVertical, Pencil, Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { deleteAttributeValueAction, loadAttributeEditor, reorderAttributeValuesAction } from "@/actions/admin/catalog";
import { AttributeValueModal } from "@/components/admin/catalog/AttributeValueModal";
import { TranslationDots } from "@/components/admin/catalog/TranslationDots";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { RowActionsMenu } from "@/components/admin/ui/data-table-columns";
import { moveItem } from "@/components/admin/ui/ImageUploader";
import { isLocaleCode } from "@/config/site";
import type { AttributeValueRow } from "@/lib/admin/catalog";
import { SOURCE_LOCALE } from "@/lib/admin/translatable";

const KEY_COMMIT_DELAY_MS = 600;

/**
 * Values of one attribute inside its drawer: ordered list with swatches (colour
 * attributes), labels, keys, usage and translation status; reorder by dragging the
 * handle (mouse / touch / pen) or with ↑ / ↓ on the focused handle (saved 600 ms after
 * the last key), or with the row menu; add / edit in a modal; delete only when no
 * product spec or variant uses the value.
 */
export function AttributeValuesEditor({
  attribute,
  values: initial,
  onChanged,
}: {
  attribute: { id: number; name: string; isColor: boolean };
  values: AttributeValueRow[];
  /** A value was saved / deleted / moved (refresh counts behind the drawer). */
  onChanged: () => void;
}) {
  const t = useTranslations("admin.attributes.values");
  const tUsage = useTranslations("admin.attributes.usageDetails");
  const adminLocale = useLocale();
  const locale = isLocaleCode(adminLocale) ? adminLocale : SOURCE_LOCALE;
  const notify = useAdminToast();
  const { confirm, dialog } = useConfirm();
  const [values, setValues] = useState(initial);
  const [order, setOrder] = useState<number[] | null>(null);
  const [editing, setEditing] = useState<{ value: AttributeValueRow | null } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const dragRef = useRef<{ id: number; pointerId: number } | null>(null);
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(values);
  useEffect(() => {
    latest.current = values;
  }, [values]);
  useEffect(
    () => () => {
      if (commitTimer.current !== null) clearTimeout(commitTimer.current);
    },
    [],
  );

  const shown = order ? order.map((id) => values.find((value) => value.id === id)).filter((value): value is AttributeValueRow => value !== undefined) : values;

  async function commit(ids: number[]) {
    setOrder(null);
    const before = latest.current;
    if (ids.join() === before.map((value) => value.id).join()) return;
    setValues(ids.map((id) => before.find((value) => value.id === id)).filter((value): value is AttributeValueRow => value !== undefined));
    const result = await reorderAttributeValuesAction({ attributeId: attribute.id, ids, locale });
    if (!result.ok) {
      setValues(before);
      notify.actionError(result.error);
      return;
    }
    setValues(result.values);
    notify.success(t("reordered"));
    onChanged();
  }

  function moveTo(id: number, target: number, announce: boolean): number[] {
    const current = order ?? latest.current.map((value) => value.id);
    const from = current.indexOf(id);
    if (from < 0) return current;
    const next = moveItem(current, from, target);
    setOrder(next);
    if (announce) {
      const value = latest.current.find((entry) => entry.id === id);
      setAnnouncement(t("moved", { name: value?.label ?? "", position: next.indexOf(id) + 1, count: next.length }));
    }
    return next;
  }

  function scheduleCommit(ids: number[]) {
    if (commitTimer.current !== null) clearTimeout(commitTimer.current);
    commitTimer.current = setTimeout(() => {
      commitTimer.current = null;
      void commit(ids);
    }, KEY_COMMIT_DELAY_MS);
  }

  function onHandleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, id: number, position: number) {
    const target = event.key === "ArrowUp" ? position - 1 : event.key === "ArrowDown" ? position + 1 : event.key === "Home" ? 0 : event.key === "End" ? shown.length - 1 : null;
    if (target === null) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const next = moveTo(id, target, true);
    requestAnimationFrame(() => handle.focus());
    scheduleCommit(next);
  }

  function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>, id: number) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { id, pointerId: event.pointerId };
    setDraggingId(id);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const over = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-value-id]");
    const overId = Number(over?.dataset.valueId);
    if (!overId || overId === drag.id) return;
    const current = order ?? latest.current.map((value) => value.id);
    moveTo(drag.id, current.indexOf(overId), false);
  }

  function onPointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDraggingId(null);
    if (order) {
      const ids = order;
      const value = latest.current.find((entry) => entry.id === drag.id);
      setAnnouncement(t("moved", { name: value?.label ?? "", position: ids.indexOf(drag.id) + 1, count: ids.length }));
      void commit(ids);
    }
  }

  /** Reloads the list (after machine translation / review in the value modal). */
  async function refreshValues() {
    const result = await loadAttributeEditor({ id: attribute.id, locale });
    if (result.ok) setValues(result.data.values);
  }

  async function remove(value: AttributeValueRow) {
    if (value.productCount > 0 || value.variantCount > 0) {
      notify.error(t("blocked", { name: value.label, details: usageText(value.productCount, value.variantCount) }));
      return;
    }
    const ok = await confirm({ title: t("deleteTitle", { name: value.label }), description: t("deleteDescription"), destructive: true });
    if (!ok) return;
    const result = await deleteAttributeValueAction({ id: value.id, locale });
    if (!result.ok) {
      if (result.error === "in_use") notify.error(t("blocked", { name: value.label, details: usageText(result.usage?.productAttributes ?? 0, result.usage?.variants ?? 0) }));
      else notify.actionError(result.error);
      return;
    }
    setValues(result.values);
    notify.success(t("deleted", { name: value.label }));
    onChanged();
  }

  function usageText(specs: number, variants: number): string {
    const parts = [specs > 0 ? tUsage("productAttributes", { count: specs }) : null, variants > 0 ? tUsage("variants", { count: variants }) : null].filter((part): part is string => part !== null);
    return parts.length === 2 ? tUsage("and", { first: parts[0], second: parts[1] }) : (parts[0] ?? "");
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t("count", { count: values.length })}</p>
        <Button size="sm" variant="primary" icon={Plus} onClick={() => setEditing({ value: null })}>
          {t("add")}
        </Button>
      </div>
      {values.length > 1 && (
        <p id={`values-hint-${attribute.id}`} className="text-xs text-muted-foreground">
          {t("reorderHint")}
        </p>
      )}
      {values.length === 0 ? (
        <p className="rounded-sm border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul aria-label={t("listLabel", { name: attribute.name })} className="divide-y divide-border rounded-md border border-border">
          {shown.map((value, position) => (
            <li key={value.id} data-value-id={value.id} className={`flex min-h-12 items-center gap-2 px-2 py-1.5 ${draggingId === value.id ? "bg-brand-50 ring-2 ring-brand-500 ring-inset" : ""}`}>
              {shown.length > 1 ? (
                <button
                  type="button"
                  aria-label={t("handle", { name: value.label })}
                  aria-describedby={`values-hint-${attribute.id}`}
                  onKeyDown={(event) => onHandleKeyDown(event, value.id, position)}
                  onPointerDown={(event) => onPointerDown(event, value.id)}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={() => {
                    dragRef.current = null;
                    setDraggingId(null);
                    setOrder(null);
                  }}
                  className="flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700 active:cursor-grabbing"
                >
                  <GripVertical aria-hidden="true" className="size-4" />
                </button>
              ) : (
                <span aria-hidden="true" className="size-8 shrink-0" />
              )}
              {attribute.isColor && (
                <span aria-hidden="true" className="size-6 shrink-0 rounded-full border border-border" style={{ backgroundColor: value.colorHex ?? "transparent" }} />
              )}
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => setEditing({ value })}
                  lang={value.labelLocale ?? undefined}
                  className="max-w-full truncate rounded-xs text-start text-sm font-medium hover:text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >
                  {value.label}
                </button>
                <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  <code dir="ltr">{value.key}</code>
                  {attribute.isColor && value.colorHex && <span dir="ltr">{value.colorHex}</span>}
                  <span>{t("usedBy", { products: value.productCount, variants: value.variantCount })}</span>
                </p>
              </div>
              <TranslationDots statuses={value.statuses} className="shrink-0" />
              <RowActionsMenu
                rowLabel={value.label}
                actions={[
                  { label: t("edit", { name: value.label }), icon: Pencil, onSelect: () => setEditing({ value }) },
                  { label: t("moveUp", { name: value.label }), icon: ArrowUp, disabled: position === 0, onSelect: () => void commit(moveItem(shown.map((entry) => entry.id), position, position - 1)) },
                  {
                    label: t("moveDown", { name: value.label }),
                    icon: ArrowDown,
                    disabled: position === shown.length - 1,
                    onSelect: () => void commit(moveItem(shown.map((entry) => entry.id), position, position + 1)),
                  },
                  { label: t("delete", { name: value.label }), icon: Trash2, destructive: true, onSelect: () => remove(value) },
                ]}
              />
            </li>
          ))}
        </ul>
      )}
      <p className="sr-only" aria-live="assertive">
        {announcement}
      </p>
      {editing && (
        <AttributeValueModal
          key={editing.value?.id ?? "new"}
          attribute={{ id: attribute.id, isColor: attribute.isColor }}
          value={editing.value}
          onClose={() => setEditing(null)}
          onSaved={(next, id) => {
            setValues(next);
            setEditing({ value: next.find((entry) => entry.id === id) ?? null });
            onChanged();
          }}
          onServerChange={() => {
            void refreshValues();
            onChanged();
          }}
        />
      )}
      {dialog}
    </div>
  );
}
