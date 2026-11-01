"use client";

import { EyeOff, MoveRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useMemo, useState } from "react";
import { checkPlacement, childIds, heightOf, MAX_CATEGORY_DEPTH, subtreeOf, type CategoryIndex } from "@/components/admin/catalog/category-rules";
import { inputClassName } from "@/components/admin/form/fields";
import { Button } from "@/components/admin/ui/Button";
import { CategoryTreePicker } from "@/components/admin/ui/CategoryTreePicker";
import { Modal } from "@/components/admin/ui/Modal";
import type { CategoryTreeNode } from "@/components/admin/ui/tree-utils";
import type { AdminCategoryRow } from "@/lib/admin/catalog";

export interface DeleteBlock {
  id: number;
  name: string;
  nameLocale: string | null;
  isActive: boolean;
  children: number;
  products: number;
  promos: string[];
  /** Banners linking to `/c/{id}`. */
  banners: number;
}

/** Why a category cannot be deleted, with "Hide instead" for visible ones. */
export function DeleteBlockedDialog({ block, onClose, onHide }: { block: DeleteBlock; onClose: () => void; onHide: () => Promise<void> }) {
  const t = useTranslations("admin.categories.delete");
  const tCommon = useTranslations("admin.common");
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open
      onClose={onClose}
      role="alertdialog"
      dismissible={!busy}
      title={<span lang={block.nameLocale ?? undefined}>{t("blockedTitle", { name: block.name })}</span>}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {tCommon("close")}
          </Button>
          {block.isActive && (
            <Button
              variant="primary"
              icon={EyeOff}
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onHide();
                } finally {
                  setBusy(false);
                }
                onClose();
              }}
            >
              {t("hideInstead")}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>{t("blockedIntro")}</p>
        <ul className="list-disc space-y-1 ps-5">
          {block.children > 0 && <li>{t("children", { count: block.children })}</li>}
          {block.products > 0 && <li>{t("products", { count: block.products })}</li>}
          {block.promos.length > 0 && <li>{t("promos", { count: block.promos.length, codes: block.promos.join(", ") })}</li>}
          {block.banners > 0 && <li>{t("banners", { count: block.banners })}</li>}
        </ul>
        <p className="text-muted-foreground">{t("hint")}</p>
      </div>
    </Modal>
  );
}

/**
 * Keyboard-friendly alternative to drag-and-drop: pick the new parent in the tree
 * (own subtree, categories with products and levels that would not fit are disabled)
 * and the position among its subcategories.
 */
export function MoveCategoryDialog({
  row,
  index,
  rows,
  tree,
  onClose,
  onMove,
}: {
  row: AdminCategoryRow;
  index: CategoryIndex<AdminCategoryRow>;
  rows: readonly AdminCategoryRow[];
  tree: readonly CategoryTreeNode[];
  onClose: () => void;
  onMove: (parentId: number | null, position: number) => void;
}) {
  const t = useTranslations("admin.categories.moveDialog");
  const tErrors = useTranslations("admin.categories.errors");
  const tCommon = useTranslations("admin.common");
  const ids = useId();
  const [parentId, setParentId] = useState<number | null>(row.parentId);
  const [position, setPosition] = useState<string>("last");

  const { disabledIds, maxLevel } = useMemo(() => {
    const disabled = new Set<number>(subtreeOf(index, row.id));
    for (const entry of rows) if (entry.directProducts > 0 && entry.id !== row.parentId) disabled.add(entry.id);
    return { disabledIds: [...disabled], maxLevel: MAX_CATEGORY_DEPTH - heightOf(index, row.id) };
  }, [index, rows, row.id, row.parentId]);

  const siblings = childIds(index, parentId).filter((id) => id !== row.id);
  const problem = checkPlacement(index, row.id, parentId);
  const target = position === "first" ? 0 : position === "last" ? siblings.length : siblings.indexOf(Number(position)) + 1;

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={<span lang={row.nameLocale ?? undefined}>{t("title", { name: row.name })}</span>}
      description={t("description")}
      footer={
        <>
          <Button onClick={onClose}>{tCommon("cancel")}</Button>
          <Button
            variant="primary"
            icon={MoveRight}
            disabled={problem !== null}
            onClick={() => {
              onMove(parentId, Math.max(0, target));
              onClose();
            }}
          >
            {t("submit")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <p id={`${ids}-parent`} className="text-sm font-medium">
            {t("parent")}
          </p>
          <p id={`${ids}-parent-hint`} className="text-xs text-muted-foreground">
            {t("parentHint")}
          </p>
          <CategoryTreePicker
            tree={tree}
            value={parentId}
            onChange={(next) => {
              setParentId(next);
              setPosition("last");
            }}
            disabledIds={disabledIds}
            maxLevel={Math.max(maxLevel, 1)}
            disabled={maxLevel < 1}
            allowClear
            placeholder={t("topLevel")}
            labelledBy={`${ids}-parent`}
            describedBy={`${ids}-parent-hint${problem ? ` ${ids}-problem` : ""}`}
            invalid={problem !== null}
          />
          {problem && problem !== "notFound" && (
            <p id={`${ids}-problem`} role="alert" className="text-xs text-danger">
              {tErrors(problem)}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${ids}-position`} className="text-sm font-medium">
            {t("position")}
          </label>
          <select id={`${ids}-position`} value={position} onChange={(event) => setPosition(event.target.value)} className={`${inputClassName} cursor-pointer pe-8`}>
            <option value="first">{t("first")}</option>
            {siblings.map((id) => (
              <option key={id} value={String(id)}>
                {t("after", { name: index.byId.get(id)?.name ?? `#${id}` })}
              </option>
            ))}
            <option value="last">{t("last")}</option>
          </select>
        </div>
      </div>
    </Modal>
  );
}
