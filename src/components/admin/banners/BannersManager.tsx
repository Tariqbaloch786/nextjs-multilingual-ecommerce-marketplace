"use client";

import { AlertTriangle, ArrowDown, ArrowUp, GalleryHorizontalEnd, GripVertical, ImageOff, Pencil, Plus, Power, PowerOff, Trash2 } from "lucide-react";
import Image from "next/image";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { deleteBanner, reorderBanners, setBannerActive } from "@/actions/admin/banners";
import { BannerEditorDrawer, STATUS_TONES } from "@/components/admin/banners/BannerEditorDrawer";
import { BANNER_POSITIONS, type BannerPositionCode } from "@/components/admin/banners/banner-form";
import type { BannerPreviewLabels } from "@/components/admin/banners/preview-labels";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { RowActionsMenu, type RowAction } from "@/components/admin/ui/data-table-columns";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import type { CategoryTreeNode } from "@/components/admin/ui/tree-utils";
import { LOCALE_CODES, getLocaleConfig, type LocaleCode } from "@/config/site";
import { useRouter } from "@/i18n/navigation";
import type { AdminBannerDto } from "@/lib/admin/banners";
import { moveItem } from "@/components/admin/ui/ImageUploader";

export type BannerEditorTarget = { mode: "edit"; id: number } | { mode: "new"; position: BannerPositionCode } | null;

const DOT = { translated: "bg-success", needsReview: "bg-amber-500", missing: "bg-neutral-300" } as const;
const KEY_COMMIT_MS = 600;

/** URL of this page with the editor state (?edit= / ?new=1&position=), other params kept. */
function editorUrl(target: BannerEditorTarget): string {
  const url = new URL(window.location.href);
  url.searchParams.delete("edit");
  url.searchParams.delete("new");
  url.searchParams.delete("position");
  if (target?.mode === "edit") url.searchParams.set("edit", String(target.id));
  if (target?.mode === "new") {
    url.searchParams.set("new", "1");
    url.searchParams.set("position", target.position);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export interface BannersManagerProps {
  banners: AdminBannerDto[];
  tree: CategoryTreeNode[];
  /** Editor to open on load (from ?edit= / ?new=1). */
  initialEditor: BannerEditorTarget;
  /** ?edit= named a banner that does not exist. */
  missingEdit: boolean;
  /** Storefront strings around the banner in every language (editor preview; loadBannerPreviewLabels). */
  previewLabels: Record<LocaleCode, BannerPreviewLabels>;
}

/**
 * /admin/banners body: one section per position (hero, strip, sidebar) with
 * the banners in display order. Reorder by dragging the grip handle (mouse,
 * touch, pen), with the arrow keys on the focused handle, or with "Move up /
 * down" in the row menu. The editor drawer opens from ?edit={id} / ?new=1 and
 * keeps the URL in sync while it is open.
 */
export function BannersManager({ banners, tree, initialEditor, missingEdit, previewLabels }: BannersManagerProps) {
  const t = useTranslations("admin.banners");
  const notify = useAdminToast();
  const router = useRouter();
  const [editor, setEditor] = useState<BannerEditorTarget>(initialEditor);
  // A new key per opened editor (not when a new banner becomes saved inside it).
  const [editorKey, setEditorKey] = useState(0);
  const [orders, setOrders] = useState<Partial<Record<BannerPositionCode, number[]>>>({});
  const [announcement, setAnnouncement] = useState("");
  // The banner a save just returned: keeps the drawer open until router.refresh() brings the new list.
  const [lastSaved, setLastSaved] = useState<AdminBannerDto | null>(null);
  const missingShown = useRef(false);

  useEffect(() => {
    if (missingEdit && !missingShown.current) {
      missingShown.current = true;
      notify.error(t("notFound"));
      window.history.replaceState(null, "", editorUrl(null));
    }
  }, [missingEdit, notify, t]);

  // Fresh server data replaces optimistic orders.
  useEffect(() => setOrders({}), [banners]);

  const byId = new Map(banners.map((banner) => [banner.id, banner]));
  const listOf = (position: BannerPositionCode): AdminBannerDto[] => {
    const own = banners.filter((banner) => banner.position === position);
    const order = orders[position];
    if (!order) return own;
    const ordered = order.map((id) => byId.get(id)).filter((banner): banner is AdminBannerDto => banner !== undefined && banner.position === position);
    return ordered.length === own.length ? ordered : own;
  };

  function open(target: BannerEditorTarget) {
    setEditor(target);
    setEditorKey((key) => key + 1);
    window.history.replaceState(null, "", editorUrl(target));
  }

  function closeEditor() {
    setEditor(null);
    window.history.replaceState(null, "", editorUrl(null));
  }

  async function commitOrder(position: BannerPositionCode, ids: number[], before: number[]) {
    if (ids.join() === before.join()) return;
    setOrders((current) => ({ ...current, [position]: ids }));
    try {
      const result = await reorderBanners({ position, ids });
      if (result.ok) {
        notify.success(t("reordered"));
        router.refresh();
        return;
      }
      setOrders((current) => ({ ...current, [position]: before }));
      notify.actionError(result.error);
      if (result.error === "conflict") router.refresh();
    } catch {
      setOrders((current) => ({ ...current, [position]: before }));
      notify.actionError("unknown");
    }
  }

  async function toggle(banner: AdminBannerDto) {
    try {
      const result = await setBannerActive({ id: banner.id, isActive: !banner.isActive });
      if (notify.result(result, banner.isActive ? t("deactivated") : t("activated"))) router.refresh();
    } catch {
      notify.actionError("unknown");
    }
  }

  async function remove(banner: AdminBannerDto) {
    try {
      const result = await deleteBanner({ id: banner.id });
      if (notify.result(result, t("deleted"))) {
        if (editor?.mode === "edit" && editor.id === banner.id) closeEditor();
        router.refresh();
      }
    } catch {
      notify.actionError("unknown");
    }
  }

  const editing = editor?.mode === "edit" ? (byId.get(editor.id) ?? (lastSaved?.id === editor.id ? lastSaved : null)) : null;
  const editorOpen = editor !== null && (editor.mode === "new" || editing !== null);

  return (
    <div className="space-y-6">
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      <p id="banners-reorder-hint" className="sr-only">
        {t("reorderHint")}
      </p>
      {banners.length === 0 && (
        <div className="rounded-md border border-border bg-surface">
          <EmptyState
            icon={GalleryHorizontalEnd}
            title={t("empty.title")}
            description={t("empty.description")}
            action={
              <Button variant="primary" icon={Plus} onClick={() => open({ mode: "new", position: "hero" })}>
                {t("add")}
              </Button>
            }
          />
        </div>
      )}
      {banners.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 text-sm text-muted-foreground">{t("intro")}</p>
          <Button variant="primary" icon={Plus} onClick={() => open({ mode: "new", position: "hero" })}>
            {t("add")}
          </Button>
        </div>
      )}
      {banners.length > 0 &&
        BANNER_POSITIONS.map((position) => (
          <PositionSection
            key={position}
            position={position}
            banners={listOf(position)}
            onAdd={() => open({ mode: "new", position })}
            onEdit={(banner) => open({ mode: "edit", id: banner.id })}
            onToggle={(banner) => void toggle(banner)}
            onDelete={(banner) => void remove(banner)}
            onPreviewOrder={(ids) => setOrders((current) => ({ ...current, [position]: ids }))}
            onCommitOrder={(ids, before) => void commitOrder(position, ids, before)}
            announce={setAnnouncement}
          />
        ))}

      {editorOpen && (
        <BannerEditorDrawer
          key={editorKey}
          banner={editing}
          defaultPosition={editor?.mode === "new" ? editor.position : "hero"}
          tree={tree}
          previewLabels={previewLabels}
          onClose={closeEditor}
          onSaved={(banner, created) => {
            setLastSaved(banner);
            if (created) {
              // Stay in the drawer, now editing the saved banner (images can be uploaded).
              setEditor({ mode: "edit", id: banner.id });
              window.history.replaceState(null, "", editorUrl({ mode: "edit", id: banner.id }));
            }
            router.refresh();
          }}
          onDeleted={() => {
            closeEditor();
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function PositionSection({
  position,
  banners,
  onAdd,
  onEdit,
  onToggle,
  onDelete,
  onPreviewOrder,
  onCommitOrder,
  announce,
}: {
  position: BannerPositionCode;
  banners: AdminBannerDto[];
  onAdd: () => void;
  onEdit: (banner: AdminBannerDto) => void;
  onToggle: (banner: AdminBannerDto) => void;
  onDelete: (banner: AdminBannerDto) => void;
  onPreviewOrder: (ids: number[]) => void;
  onCommitOrder: (ids: number[], before: number[]) => void;
  announce: (text: string) => void;
}) {
  const t = useTranslations("admin.banners");
  const headingId = `banners-${position}`;
  const ids = banners.map((banner) => banner.id);
  const drag = useRef<{ id: number; pointerId: number; before: number[] } | null>(null);
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const keyTimer = useRef<{ timer: ReturnType<typeof setTimeout>; before: number[] } | null>(null);
  const latest = useRef(ids);
  latest.current = ids;

  useEffect(
    () => () => {
      if (keyTimer.current) clearTimeout(keyTimer.current.timer);
    },
    [],
  );

  const titleOf = (banner: AdminBannerDto) => banner.title || t("untitled");

  function move(id: number, target: number, announceIt: boolean): number[] {
    const current = latest.current;
    const from = current.indexOf(id);
    if (from < 0) return current;
    const next = moveItem(current, from, target);
    onPreviewOrder(next);
    latest.current = next;
    const banner = banners.find((item) => item.id === id);
    if (announceIt && banner) announce(t("moved", { title: titleOf(banner), position: next.indexOf(id) + 1, count: next.length }));
    return next;
  }

  /** Menu "Move up / down": immediate save. */
  function step(banner: AdminBannerDto, delta: number) {
    const before = latest.current;
    const next = move(banner.id, before.indexOf(banner.id) + delta, true);
    onCommitOrder(next, before);
  }

  function onHandleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, banner: AdminBannerDto) {
    const index = latest.current.indexOf(banner.id);
    const target =
      event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1 : event.key === "Home" ? 0 : event.key === "End" ? latest.current.length - 1 : null;
    if (target === null) return;
    event.preventDefault();
    const before = keyTimer.current?.before ?? latest.current;
    if (keyTimer.current) clearTimeout(keyTimer.current.timer);
    const next = move(banner.id, target, true);
    const handle = event.currentTarget;
    requestAnimationFrame(() => handle.focus());
    keyTimer.current = {
      before,
      timer: setTimeout(() => {
        keyTimer.current = null;
        onCommitOrder(next, before);
      }, KEY_COMMIT_MS),
    };
  }

  function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>, banner: AdminBannerDto) {
    if (event.button !== 0 || banners.length < 2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: banner.id, pointerId: event.pointerId, before: latest.current };
    setDraggingId(banner.id);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const over = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(`[data-banner-position="${position}"]`);
    const overId = over ? Number(over.dataset.bannerId) : NaN;
    if (!Number.isFinite(overId) || overId === state.id) return;
    move(state.id, latest.current.indexOf(overId), false);
  }

  function onPointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    drag.current = null;
    setDraggingId(null);
    const next = latest.current;
    const banner = banners.find((item) => item.id === state.id);
    if (banner) announce(t("moved", { title: titleOf(banner), position: next.indexOf(state.id) + 1, count: next.length }));
    onCommitOrder(next, state.before);
  }

  return (
    <section aria-labelledby={headingId} className="rounded-md border border-border bg-surface">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 id={headingId} className="flex flex-wrap items-center gap-2 text-base font-semibold">
            {t(`positions.${position}`)}
            <span className="text-sm font-normal text-muted-foreground">{t("count", { count: banners.length })}</span>
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{t(`positionHints.${position}`)}</p>
        </div>
        <Button size="sm" icon={Plus} onClick={onAdd}>
          {t("addTo", { position: t(`positions.${position}`) })}
        </Button>
      </div>
      {banners.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t("emptyPosition")}</p>
      ) : (
        <ol className="divide-y divide-border">
          {banners.map((banner, index) => (
            <BannerRow
              key={banner.id}
              banner={banner}
              index={index}
              count={banners.length}
              dragging={draggingId === banner.id}
              onEdit={() => onEdit(banner)}
              onToggle={() => onToggle(banner)}
              onDelete={() => onDelete(banner)}
              onStep={(delta) => step(banner, delta)}
              handleProps={{
                onKeyDown: (event) => onHandleKeyDown(event, banner),
                onPointerDown: (event) => onPointerDown(event, banner),
                onPointerMove,
                onPointerUp,
                onPointerCancel: onPointerUp,
              }}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function BannerRow({
  banner,
  index,
  count,
  dragging,
  onEdit,
  onToggle,
  onDelete,
  onStep,
  handleProps,
}: {
  banner: AdminBannerDto;
  index: number;
  count: number;
  dragging: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onDelete: () => void;
  onStep: (delta: number) => void;
  handleProps: {
    onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
    onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void;
    onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void;
    onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  };
}) {
  const t = useTranslations("admin.banners");
  const tTabs = useTranslations("admin.translationTabs");
  const format = useFormatter();
  const title = banner.title || t("untitled");
  const ready = LOCALE_CODES.filter((code) => banner.statuses[code] !== "missing").length;
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const schedule =
    banner.startsAt && banner.endsAt
      ? t("schedule.range", { start: date(banner.startsAt), end: date(banner.endsAt) })
      : banner.startsAt
        ? t("schedule.from", { start: date(banner.startsAt) })
        : banner.endsAt
          ? t("schedule.until", { end: date(banner.endsAt) })
          : t("schedule.always");

  const target = banner.linkTarget;
  const linkText =
    banner.link.kind === "none"
      ? t("linkSummary.none")
      : banner.link.kind === "url"
        ? t("linkSummary.url", { url: banner.link.url })
        : target?.missing
          ? t(`linkSummary.missing.${banner.link.kind}`)
          : t(`linkSummary.${banner.link.kind}`, { name: target?.label ?? "" });

  const actions: RowAction[] = [
    { label: t("actions.edit"), icon: Pencil, onSelect: onEdit },
    { label: t("actions.moveUp"), icon: ArrowUp, onSelect: () => onStep(-1), disabled: index === 0 },
    { label: t("actions.moveDown"), icon: ArrowDown, onSelect: () => onStep(1), disabled: index === count - 1 },
    banner.isActive ? { label: t("actions.deactivate"), icon: PowerOff, onSelect: onToggle } : { label: t("actions.activate"), icon: Power, onSelect: onToggle },
    {
      label: t("actions.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: onDelete,
      confirm: { title: t("deleteTitle"), description: t("deleteText"), confirmLabel: t("actions.delete"), destructive: true },
    },
  ];

  return (
    <li
      data-banner-id={banner.id}
      data-banner-position={banner.position}
      className={`flex items-center gap-2 px-2 py-3 sm:gap-3 sm:px-4 ${dragging ? "bg-brand-50" : ""}`}
    >
      <button
        type="button"
        aria-label={t("actions.dragHandle", { title, position: index + 1, count })}
        aria-describedby="banners-reorder-hint"
        className={`flex size-8 shrink-0 touch-none items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700 ${
          count > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-default opacity-40"
        }`}
        {...handleProps}
      >
        <GripVertical aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        onClick={onEdit}
        className="relative hidden aspect-[16/5] w-28 shrink-0 overflow-hidden rounded-sm bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 sm:block md:w-40"
        tabIndex={-1}
        aria-hidden="true"
      >
        {banner.thumbUrl ? (
          <Image src={banner.thumbUrl} alt="" fill sizes="160px" unoptimized={banner.thumbUrl.startsWith("/uploads/")} className="object-cover" />
        ) : (
          <ImageOff aria-hidden="true" className="absolute inset-0 m-auto size-5 text-muted-foreground" />
        )}
      </button>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onEdit}
            lang={banner.titleLocale ?? undefined}
            className="min-w-0 truncate text-start text-sm font-semibold text-foreground hover:text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {title}
          </button>
          <StatusBadge tone={STATUS_TONES[banner.status]}>{t(`status.${banner.status}`)}</StatusBadge>
          {!banner.displayable && (
            <StatusBadge tone="warning" title={t("notDisplayableHint")}>
              {t("notDisplayable")}
            </StatusBadge>
          )}
        </div>
        <p className="truncate text-xs text-muted-foreground">{schedule}</p>
        <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          {target && (target.missing || target.inactive) && <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0 text-amber-600" />}
          <span className="truncate" dir="auto">
            {linkText}
            {target?.inactive && !target.missing && ` · ${t("linkSummary.inactive")}`}
          </span>
        </p>
        <div className="flex flex-wrap items-center gap-1.5" aria-label={t("languagesReady", { ready, total: LOCALE_CODES.length })} role="group">
          {LOCALE_CODES.map((code) => (
            <span
              key={code}
              title={`${getLocaleConfig(code).nativeName}: ${tTabs(`status.${banner.statuses[code]}`)}`}
              aria-hidden="true"
              className={`size-2 rounded-full ${DOT[banner.statuses[code]]}`}
            />
          ))}
          <span className="text-xs text-muted-foreground" aria-hidden="true">
            {t("languagesReady", { ready, total: LOCALE_CODES.length })}
          </span>
        </div>
      </div>
      <div className="hidden shrink-0 items-center gap-1 md:flex">
        <Button size="iconSm" variant="ghost" icon={ArrowUp} aria-label={t("actions.moveUpNamed", { title })} disabled={index === 0} onClick={() => onStep(-1)} />
        <Button size="iconSm" variant="ghost" icon={ArrowDown} aria-label={t("actions.moveDownNamed", { title })} disabled={index === count - 1} onClick={() => onStep(1)} />
        <Button size="sm" icon={Pencil} onClick={onEdit}>
          {t("actions.edit")}
        </Button>
      </div>
      <RowActionsMenu actions={actions} rowLabel={title} />
    </li>
  );
}
