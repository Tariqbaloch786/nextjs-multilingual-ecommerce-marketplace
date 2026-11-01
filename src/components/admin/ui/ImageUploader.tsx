"use client";

import { AlertCircle, GripVertical, ImagePlus, RotateCcw, Text, Trash2, Upload, X } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { toast } from "sonner";
import { decodeMessage, type MessageValues } from "@/components/admin/form/schema";
import { isAdminActionErrorCode } from "@/components/admin/ui/action-errors";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { Modal } from "@/components/admin/ui/Modal";
import { Spinner } from "@/components/admin/ui/Spinner";
import { DEFAULT_LOCALE, getLocaleConfig, LOCALE_CODES, type LocaleCode } from "@/config/site";

/**
 * Image manager for products (many images) and categories / brands / banners
 * (`multiple={false}`). It never talks to the server itself: every operation
 * goes through an injected async callback (wire them to the F4 `uploadImage`
 * action and your own image actions). Controlled: the parent owns `images` and
 * receives every change through `onImagesChange` (optimistic for reorder,
 * reverted when the callback fails).
 *
 * - Drop zone (drag files in) + "Choose files" button; client-side checks of
 *   type (JPEG/PNG/WebP/AVIF), size (≤ maxSizeMb) and count (≤ maxFiles) —
 *   the server validates again by decoding.
 * - Uploads run one at a time with a preview + spinner per file; failures stay
 *   as a tile with Retry / Dismiss.
 * - Reorder: drag the grip handle (mouse, touch, pen) or focus it and use the
 *   arrow keys (Home/End = first/last); the first image is the main one.
 *   Keyboard moves are sent to `reorder` 600 ms after the last key press.
 * - Delete (with confirmation) and per-locale alt text (dialog).
 *
 * Callback errors may be an AdminActionError code ("forbidden" …) or an i18n
 * key under admin.* (e.g. "admin.upload.errors.type"); anything else shows
 * admin.upload.errors.failed.
 */
export interface UploaderImage {
  /** Stable id (the DB id as a string). */
  id: string;
  url: string;
  /** 400 px thumbnail when available (uploads); otherwise `url` is shown. */
  thumbUrl?: string | null;
  /** Alt text overrides per locale. */
  alt?: Partial<Record<LocaleCode, string>>;
}

export type UploadResult = { ok: true; image: UploaderImage } | { ok: false; error?: string };
export type ImageOpResult = { ok: boolean; error?: string };

export interface ImageUploaderProps {
  images: readonly UploaderImage[];
  onImagesChange: (images: UploaderImage[]) => void;
  upload: (file: File) => Promise<UploadResult>;
  /** Without it there is no delete button. */
  remove?: (image: UploaderImage) => Promise<ImageOpResult>;
  /** Without it the images cannot be reordered. */
  reorder?: (ids: string[]) => Promise<ImageOpResult>;
  /** Without it there is no alt-text button. */
  saveAlt?: (image: UploaderImage, alt: Partial<Record<LocaleCode, string>>) => Promise<ImageOpResult>;
  altLocales?: readonly LocaleCode[];
  /** Default true; false = one image, a new upload replaces it (then `remove(old)` is called when given). */
  multiple?: boolean;
  maxFiles?: number;
  maxSizeMb?: number;
  accept?: readonly string[];
  /** Accessible name of the drop zone (default admin.upload.label). */
  label?: string;
  disabled?: boolean;
  className?: string;
}

export const DEFAULT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"] as const;
export const ALT_TEXT_MAX = 300;

interface PendingUpload {
  key: string;
  file: File;
  preview: string;
  status: "queued" | "uploading" | "error";
  error?: string;
}

function isOptimizable(src: string): boolean {
  return /^https:\/\/picsum\.photos\//.test(src);
}

/** Validates files before upload; returns accepted files and rejection messages (keys + values). */
export function screenFiles(
  files: readonly File[],
  { accept, maxSizeMb, slots }: { accept: readonly string[]; maxSizeMb: number; slots: number },
): { accepted: File[]; rejected: { name: string; reason: "type" | "size" | "tooMany" }[] } {
  const accepted: File[] = [];
  const rejected: { name: string; reason: "type" | "size" | "tooMany" }[] = [];
  for (const file of files) {
    if (!accept.includes(file.type)) rejected.push({ name: file.name, reason: "type" });
    else if (file.size > maxSizeMb * 1024 * 1024) rejected.push({ name: file.name, reason: "size" });
    else if (accepted.length >= slots) rejected.push({ name: file.name, reason: "tooMany" });
    else accepted.push(file);
  }
  return { accepted, rejected };
}

/** Moves the item at `from` to `to` (returns a new array). */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from < 0 || from >= next.length) return next;
  const target = Math.max(0, Math.min(next.length - 1, to));
  const [item] = next.splice(from, 1);
  next.splice(target, 0, item);
  return next;
}

export function ImageUploader({
  images,
  onImagesChange,
  upload,
  remove,
  reorder,
  saveAlt,
  altLocales = LOCALE_CODES,
  multiple = true,
  maxFiles = 20,
  maxSizeMb = 10,
  accept = DEFAULT_IMAGE_TYPES,
  label,
  disabled = false,
  className,
}: ImageUploaderProps) {
  const t = useTranslations("admin.upload");
  const tRoot = useTranslations();
  const baseId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const latest = useRef<UploaderImage[]>([...images]);
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const [rejections, setRejections] = useState<{ name: string; reason: "type" | "size" | "tooMany" }[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [order, setOrder] = useState<string[] | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [altFor, setAltFor] = useState<{ image: UploaderImage; values: Partial<Record<LocaleCode, string>>; saving: boolean } | null>(null);
  const dragRef = useRef<{ id: string; pointerId: number } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const queueRef = useRef<PendingUpload[]>([]);
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const uploading = useRef(false);
  const { confirm, dialog } = useConfirm();

  useEffect(() => {
    latest.current = [...images];
  }, [images]);

  useEffect(
    () => () => {
      if (commitTimer.current !== null) clearTimeout(commitTimer.current);
    },
    [],
  );

  // Revoke preview URLs of uploads that left the list.
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const live = new Set(pending.map((item) => item.preview));
    for (const url of previews.current) {
      if (!live.has(url)) {
        URL.revokeObjectURL(url);
        previews.current.delete(url);
      }
    }
    for (const url of live) previews.current.add(url);
  }, [pending]);
  useEffect(() => {
    const urls = previews.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);

  const byId = new Map(images.map((image) => [image.id, image]));
  const shown: UploaderImage[] = order ? order.map((id) => byId.get(id)).filter((image): image is UploaderImage => image !== undefined) : [...images];
  const limit = multiple ? maxFiles : 1;

  /** Action code, admin.* key or encoded "key|{json}" (see form/schema.ts) → text; {name}/{size}/{count} default to this file and the limits. */
  const errorText = (error: string | undefined, name = ""): string => {
    if (error && isAdminActionErrorCode(error)) return tRoot(`admin.common.errors.${error}`);
    const loose = tRoot as unknown as { (key: string, values?: MessageValues): string; has(key: string): boolean };
    const decoded = decodeMessage(error ?? "");
    if (decoded.key.startsWith("admin.") && loose.has(decoded.key)) return loose(decoded.key, { name, size: maxSizeMb, count: limit, ...decoded.values });
    return t("errors.failed");
  };

  const setImages = (next: UploaderImage[]) => {
    latest.current = next;
    onImagesChange(next);
  };

  /* ---------------- uploads ---------------- */
  /** Adds uploads to the queue and drains it one file at a time (a second drop while uploading just queues). */
  async function processQueue(items: PendingUpload[]) {
    queueRef.current.push(...items);
    if (uploading.current) return;
    uploading.current = true;
    try {
      for (let item = queueRef.current.shift(); item; item = queueRef.current.shift()) {
        setPending((list) => list.map((entry) => (entry.key === item.key ? { ...entry, status: "uploading", error: undefined } : entry)));
        let result: UploadResult;
        try {
          result = await upload(item.file);
        } catch {
          result = { ok: false };
        }
        if (result.ok) {
          const previous = latest.current;
          if (multiple) {
            setImages([...previous, result.image]);
          } else {
            setImages([result.image]);
            for (const old of previous) {
              if (old.id !== result.image.id && remove) {
                const removed = await remove(old).catch((): ImageOpResult => ({ ok: false }));
                if (!removed.ok) toast.error(errorText(removed.error));
              }
            }
          }
          setPending((list) => list.filter((entry) => entry.key !== item.key));
          setAnnouncement(t("uploaded", { name: item.file.name }));
        } else {
          setPending((list) => list.map((entry) => (entry.key === item.key ? { ...entry, status: "error", error: result.ok ? undefined : result.error } : entry)));
          setAnnouncement(t("uploadFailed", { name: item.file.name }));
        }
      }
    } finally {
      uploading.current = false;
    }
  }

  function addFiles(list: FileList | readonly File[] | null) {
    if (!list || disabled) return;
    const files = [...list];
    if (files.length === 0) return;
    const occupied = multiple ? latest.current.length + pending.filter((item) => item.status !== "error").length : 0;
    const slots = multiple ? Math.max(0, limit - occupied) : 1;
    const { accepted, rejected } = screenFiles(multiple ? files : files.slice(0, 1), { accept, maxSizeMb, slots });
    setRejections(rejected);
    if (accepted.length === 0) return;
    const queue = accepted.map((file, index): PendingUpload => ({
      key: `${Date.now()}-${index}-${file.name}`,
      file,
      preview: URL.createObjectURL(file),
      status: "queued",
    }));
    setPending((current) => [...current, ...queue]);
    void processQueue(queue);
  }

  function retry(item: PendingUpload) {
    void processQueue([item]);
  }

  /* ---------------- reorder ---------------- */
  async function commitOrder(ids: string[]) {
    const before = latest.current;
    const next = ids.map((id) => before.find((image) => image.id === id)).filter((image): image is UploaderImage => image !== undefined);
    setOrder(null);
    if (next.map((image) => image.id).join() === before.map((image) => image.id).join()) return;
    setImages(next);
    if (!reorder) return;
    const result = await reorder(next.map((image) => image.id)).catch((): ImageOpResult => ({ ok: false }));
    if (!result.ok) {
      setImages(before);
      toast.error(errorText(result.error));
    }
  }

  function moveTo(id: string, target: number, announce: boolean) {
    const current = order ?? images.map((image) => image.id);
    const from = current.indexOf(id);
    if (from < 0) return current;
    const next = moveItem(current, from, target);
    setOrder(next);
    if (announce) setAnnouncement(t("moved", { position: next.indexOf(id) + 1, count: next.length }));
    return next;
  }

  function onHandleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, id: string, index: number) {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const earlier = event.key === "ArrowUp" || event.key === (rtl ? "ArrowRight" : "ArrowLeft");
    const later = event.key === "ArrowDown" || event.key === (rtl ? "ArrowLeft" : "ArrowRight");
    const target = earlier ? index - 1 : later ? index + 1 : event.key === "Home" ? 0 : event.key === "End" ? shown.length - 1 : null;
    if (target === null) return;
    event.preventDefault();
    const next = moveTo(id, target, true);
    const handle = event.currentTarget;
    requestAnimationFrame(() => handle.focus());
    if (commitTimer.current !== null) clearTimeout(commitTimer.current);
    commitTimer.current = setTimeout(() => {
      commitTimer.current = null;
      void commitOrder(next);
    }, 600);
  }

  function onHandlePointerDown(event: ReactPointerEvent<HTMLButtonElement>, id: string) {
    if (disabled || !reorder || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { id, pointerId: event.pointerId };
    setDraggingId(id);
  }

  function onHandlePointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const over = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-image-id]");
    const overId = over?.dataset.imageId;
    if (!overId || overId === drag.id) return;
    const current = order ?? images.map((image) => image.id);
    moveTo(drag.id, current.indexOf(overId), false);
  }

  function onHandlePointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDraggingId(null);
    if (order) {
      const ids = order;
      setAnnouncement(t("moved", { position: ids.indexOf(drag.id) + 1, count: ids.length }));
      void commitOrder(ids);
    }
  }

  /* ---------------- delete / alt ---------------- */
  async function removeImage(image: UploaderImage) {
    if (!remove) return;
    const ok = await confirm({ title: t("deleteTitle"), description: t("deleteText"), destructive: true });
    if (!ok) return;
    const result = await remove(image).catch((): ImageOpResult => ({ ok: false }));
    if (result.ok) {
      setImages(latest.current.filter((item) => item.id !== image.id));
      setAnnouncement(t("deleted"));
    } else {
      toast.error(errorText(result.error));
    }
  }

  async function saveAltText() {
    if (!altFor || !saveAlt) return;
    setAltFor({ ...altFor, saving: true });
    const cleaned: Partial<Record<LocaleCode, string>> = {};
    for (const locale of altLocales) {
      const value = (altFor.values[locale] ?? "").trim().slice(0, ALT_TEXT_MAX);
      if (value) cleaned[locale] = value;
    }
    const result = await saveAlt(altFor.image, cleaned).catch((): ImageOpResult => ({ ok: false }));
    if (result.ok) {
      setImages(latest.current.map((item) => (item.id === altFor.image.id ? { ...item, alt: cleaned } : item)));
      setAltFor(null);
      toast.success(t("altSaved"));
    } else {
      setAltFor({ ...altFor, saving: false });
      toast.error(errorText(result.error));
    }
  }

  /* ---------------- drop zone ---------------- */
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    addFiles(event.dataTransfer.files);
  };
  const canAddMore = !disabled && (multiple ? images.length + pending.filter((item) => item.status !== "error").length < limit : true);
  const hintId = `${baseId}-hint`;
  const instructionsId = `${baseId}-instructions`;
  const typeNames = accept.map((type) => type.replace("image/", "").toUpperCase()).join(", ");

  return (
    <div className={`min-w-0 space-y-3 ${className ?? ""}`}>
      <p id={instructionsId} className="sr-only">
        {t("reorderInstructions")}
      </p>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {(shown.length > 0 || pending.length > 0) && (
        <ul className={`grid gap-3 ${multiple ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4" : "max-w-56 grid-cols-1"}`}>
          {shown.map((image, index) => {
            const src = image.thumbUrl || image.url;
            return (
              <li
                key={image.id}
                data-image-id={image.id}
                className={`group relative overflow-hidden rounded-md border bg-surface ${index === 0 && multiple ? "border-brand-300" : "border-border"} ${draggingId === image.id ? "opacity-70 ring-2 ring-brand-500" : ""}`}
              >
                <div className="relative aspect-square bg-surface-muted">
                  <Image src={src} alt={t("imageAlt", { position: index + 1 })} fill sizes="(min-width: 1024px) 200px, (min-width: 640px) 30vw, 45vw" unoptimized={!isOptimizable(src)} className="object-cover" />
                  {index === 0 && multiple && (
                    <span className="absolute start-2 top-2 rounded-xs bg-brand-700 px-1.5 py-0.5 text-[11px] font-semibold text-brand-foreground">{t("main")}</span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-1 border-t border-border p-1">
                  {reorder && multiple && shown.length > 1 ? (
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={t("reorderHandle", { position: index + 1, count: shown.length })}
                      aria-describedby={instructionsId}
                      onKeyDown={(event) => onHandleKeyDown(event, image.id, index)}
                      onPointerDown={(event) => onHandlePointerDown(event, image.id)}
                      onPointerMove={onHandlePointerMove}
                      onPointerUp={onHandlePointerUp}
                      onPointerCancel={onHandlePointerUp}
                      className="flex size-8 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700 active:cursor-grabbing disabled:opacity-50"
                    >
                      <GripVertical aria-hidden="true" className="size-4" />
                    </button>
                  ) : (
                    <span />
                  )}
                  <div className="flex items-center gap-0.5">
                    {saveAlt && (
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={t("editAlt", { position: index + 1 })}
                        title={t("editAlt", { position: index + 1 })}
                        onClick={() => setAltFor({ image, values: { ...image.alt }, saving: false })}
                        className="flex size-8 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700 disabled:opacity-50"
                      >
                        <Text aria-hidden="true" className="size-4" />
                      </button>
                    )}
                    {remove && (
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={t("delete", { position: index + 1 })}
                        title={t("delete", { position: index + 1 })}
                        onClick={() => void removeImage(image)}
                        className="flex size-8 items-center justify-center rounded-sm text-muted-foreground hover:bg-red-50 hover:text-danger focus-visible:outline-2 focus-visible:outline-brand-700 disabled:opacity-50"
                      >
                        <Trash2 aria-hidden="true" className="size-4" />
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
          {pending.map((item) => (
            <li key={item.key} className="relative overflow-hidden rounded-md border border-dashed border-border bg-surface" aria-busy={item.status !== "error" || undefined}>
              <div className="relative aspect-square bg-surface-muted">
                <Image src={item.preview} alt="" fill unoptimized sizes="200px" className={`object-cover ${item.status === "error" ? "opacity-40" : "opacity-60"}`} />
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-2 text-center text-xs">
                  {item.status === "error" ? (
                    <>
                      <AlertCircle aria-hidden="true" className="size-5 text-danger" />
                      <span className="font-medium text-danger" role="alert">
                        {errorText(item.error, item.file.name)}
                      </span>
                    </>
                  ) : (
                    <>
                      <Spinner className="size-5 text-brand-700" />
                      <span className="font-medium text-foreground">{item.status === "queued" ? t("queued") : t("uploading")}</span>
                    </>
                  )}
                </div>
              </div>
              <div className="flex items-center justify-between gap-1 border-t border-border p-1">
                <span className="min-w-0 truncate px-1 text-xs text-muted-foreground" title={item.file.name}>
                  {item.file.name}
                </span>
                {item.status === "error" && (
                  <span className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      aria-label={t("retry", { name: item.file.name })}
                      title={t("retry", { name: item.file.name })}
                      onClick={() => retry(item)}
                      className="flex size-8 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700"
                    >
                      <RotateCcw aria-hidden="true" className="size-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={t("dismiss", { name: item.file.name })}
                      title={t("dismiss", { name: item.file.name })}
                      onClick={() => setPending((list) => list.filter((entry) => entry.key !== item.key))}
                      className="flex size-8 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700"
                    >
                      <X aria-hidden="true" className="size-4" />
                    </button>
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {canAddMore && (
        <div
          role="group"
          aria-label={label ?? t("label")}
          aria-describedby={hintId}
          onDragEnter={(event) => {
            if (event.dataTransfer.types.includes("Files")) {
              event.preventDefault();
              setDragOver(true);
            }
          }}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes("Files")) event.preventDefault();
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(false);
          }}
          onDrop={onDrop}
          className={`flex flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed px-4 py-6 text-center transition-colors ${
            dragOver ? "border-brand-500 bg-brand-50" : "border-border bg-surface-muted/50"
          }`}
        >
          {multiple ? <ImagePlus aria-hidden="true" className="size-7 text-muted-foreground" /> : <Upload aria-hidden="true" className="size-7 text-muted-foreground" />}
          <p className="text-sm font-medium">{multiple ? t("dropHere") : images.length > 0 ? t("dropToReplace") : t("dropHereSingle")}</p>
          <Button size="sm" variant="secondary" disabled={disabled} onClick={() => inputRef.current?.click()}>
            {multiple ? t("chooseFiles") : t("chooseFile")}
          </Button>
          <p id={hintId} className="text-xs text-muted-foreground">
            {multiple ? t("hint", { types: typeNames, size: maxSizeMb, count: limit }) : t("hintSingle", { types: typeNames, size: maxSizeMb })}
          </p>
          <input
            ref={inputRef}
            type="file"
            accept={accept.join(",")}
            multiple={multiple}
            tabIndex={-1}
            aria-hidden="true"
            className="sr-only"
            onChange={(event) => {
              addFiles(event.target.files);
              event.target.value = "";
            }}
          />
        </div>
      )}

      {rejections.length > 0 && (
        <div role="alert" className="flex items-start gap-2 rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <ul className="min-w-0 flex-1 space-y-0.5">
            {rejections.map((item, index) => (
              <li key={index} className="wrap-break-word">
                {t(`errors.${item.reason}`, { name: item.name, size: maxSizeMb, count: limit })}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => setRejections([])}
            aria-label={t("dismissErrors")}
            className="flex size-6 shrink-0 items-center justify-center rounded-sm hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>
      )}

      <Modal
        open={altFor !== null}
        onClose={() => setAltFor(null)}
        dismissible={!altFor?.saving}
        title={t("altTitle")}
        description={t("altDescription")}
        size="md"
        footer={
          <>
            <Button onClick={() => setAltFor(null)} disabled={altFor?.saving}>
              {tRoot("admin.common.cancel")}
            </Button>
            <Button variant="primary" loading={altFor?.saving} onClick={() => void saveAltText()}>
              {tRoot("admin.common.save")}
            </Button>
          </>
        }
      >
        {altFor && (
          <div className="space-y-3">
            {altLocales.map((locale) => {
              const inputId = `${baseId}-alt-${locale}`;
              return (
                <div key={locale} className="space-y-1">
                  <label htmlFor={inputId} className="flex items-center gap-2 text-sm font-medium">
                    <span lang={locale}>{getLocaleConfig(locale).nativeName}</span>
                    {locale === DEFAULT_LOCALE && <span className="text-xs font-normal text-muted-foreground">{t("altDefault")}</span>}
                  </label>
                  <input
                    id={inputId}
                    type="text"
                    lang={locale}
                    maxLength={ALT_TEXT_MAX}
                    value={altFor.values[locale] ?? ""}
                    onChange={(event) => setAltFor({ ...altFor, values: { ...altFor.values, [locale]: event.target.value } })}
                    className="h-10 w-full rounded-sm border border-border bg-surface px-3 text-sm focus-visible:outline-2 focus-visible:outline-brand-700"
                  />
                </div>
              );
            })}
          </div>
        )}
      </Modal>
      {dialog}
    </div>
  );
}
