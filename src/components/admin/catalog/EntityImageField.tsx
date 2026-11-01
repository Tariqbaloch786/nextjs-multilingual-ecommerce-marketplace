"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { uploadCatalogImageAction, type CatalogActionResult } from "@/actions/admin/catalog";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { ImageUploader, type ImageOpResult, type UploaderImage, type UploadResult } from "@/components/admin/ui/ImageUploader";
import { UPLOAD_ERROR_MESSAGE_KEYS, type UploadKind } from "@/lib/storage/limits";

export interface EntityImageFieldProps {
  kind: Extract<UploadKind, "category" | "brand">;
  entityId: number;
  url: string | null;
  thumbUrl: string | null;
  /** Stores the uploaded URL (or null = remove) on the entity; deletes the old upload. */
  save: (url: string | null) => Promise<CatalogActionResult<{ thumbUrl: string | null }>>;
  label: string;
  savedMessage: string;
  removedMessage: string;
  /** After a stored change (refresh lists showing the thumbnail). */
  onChanged?: () => void;
}

/**
 * One image of a saved category / brand: upload (F4 pipeline) → the entity action
 * stores the URL right away; replacing deletes the previous upload on the server,
 * removing clears it. Seeded remote images can be replaced or removed the same way.
 */
export function EntityImageField({ kind, entityId, url, thumbUrl, save, label, savedMessage, removedMessage, onChanged }: EntityImageFieldProps) {
  const tCommon = useTranslations("admin.common");
  const notify = useAdminToast();
  const [images, setImages] = useState<UploaderImage[]>(() => (url ? [{ id: url, url, thumbUrl }] : []));
  // The URL the entity holds right now (replace = upload + save; the replaced one is then already gone).
  const current = useRef<string | null>(url);

  async function upload(file: File): Promise<UploadResult> {
    const formData = new FormData();
    formData.set("kind", kind);
    formData.set("entityId", String(entityId));
    formData.set("file", file);
    const uploaded = await uploadCatalogImageAction(formData);
    if (!uploaded.ok) return { ok: false, error: UPLOAD_ERROR_MESSAGE_KEYS[uploaded.error] };
    const stored = await save(uploaded.url);
    if (!stored.ok) return { ok: false, error: stored.error };
    current.current = uploaded.url;
    notify.success(savedMessage);
    onChanged?.();
    return { ok: true, image: { id: uploaded.url, url: uploaded.url, thumbUrl: stored.thumbUrl ?? uploaded.thumbUrl } };
  }

  async function remove(image: UploaderImage): Promise<ImageOpResult> {
    if (image.url !== current.current) return { ok: true };
    const stored = await save(null);
    if (!stored.ok) return { ok: false, error: stored.error };
    current.current = null;
    notify.success(removedMessage);
    onChanged?.();
    return { ok: true };
  }

  return (
    <ImageUploader
      images={images}
      onImagesChange={setImages}
      upload={upload}
      remove={remove}
      multiple={false}
      label={label || tCommon("edit")}
    />
  );
}
