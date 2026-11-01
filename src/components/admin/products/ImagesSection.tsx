"use client";

import { ImagePlus, Info } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { removeProductImage, reorderProductImages, saveProductImageAlt, uploadProductImage } from "@/actions/admin/products";
import type { ProductEditorImage } from "@/components/admin/products/editor-types";
import { Callout, EditorSection } from "@/components/admin/products/editor-ui";
import { MAX_PRODUCT_IMAGES } from "@/components/admin/products/product-schema";
import { isAdminActionErrorCode } from "@/components/admin/ui/action-errors";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { ImageUploader, type UploaderImage } from "@/components/admin/ui/ImageUploader";
import { ACCEPTED_IMAGE_TYPES, MAX_IMAGE_UPLOAD_BYTES, UPLOAD_ERROR_CODES, UPLOAD_ERROR_MESSAGE_KEYS, type UploadErrorCode } from "@/lib/storage/limits";

const toUploader = (image: ProductEditorImage): UploaderImage => ({ id: String(image.id), url: image.url, thumbUrl: image.thumbUrl, alt: image.alt });

/** Upload pipeline codes ("too_large" …) → the admin.* keys ImageUploader translates; action codes and keys pass through. */
function uploadErrorKey(error: string): string {
  if (isAdminActionErrorCode(error)) return error;
  if ((UPLOAD_ERROR_CODES as readonly string[]).includes(error)) return UPLOAD_ERROR_MESSAGE_KEYS[error as UploadErrorCode];
  return error;
}

/**
 * 3. Images (`id="images"`, the target of /admin/products/{id}#images): upload, reorder,
 * delete and per-locale alt text, each saved immediately through its own action. On a
 * new product the section asks to save first (images need the product row).
 */
export function ImagesSection({ productId, initial, variantImageCount }: { productId: number | null; initial: ProductEditorImage[]; variantImageCount: number }) {
  const t = useTranslations("admin.products.editor.images");
  const tSections = useTranslations("admin.products.editor.sections");
  const [images, setImages] = useState<UploaderImage[]>(() => initial.map(toUploader));

  if (productId === null) {
    return (
      <EditorSection id="images" title={tSections("images")}>
        <EmptyState compact icon={ImagePlus} title={t("saveFirstTitle")} description={t("saveFirstText")} />
      </EditorSection>
    );
  }

  const imageId = (image: UploaderImage) => Number(image.id);

  return (
    <EditorSection id="images" title={tSections("images")} description={t("description", { max: MAX_PRODUCT_IMAGES })}>
      <ImageUploader
        images={images}
        onImagesChange={setImages}
        label={t("label")}
        maxFiles={MAX_PRODUCT_IMAGES}
        maxSizeMb={MAX_IMAGE_UPLOAD_BYTES / (1024 * 1024)}
        accept={ACCEPTED_IMAGE_TYPES}
        upload={async (file) => {
          const formData = new FormData();
          formData.set("productId", String(productId));
          formData.set("file", file);
          const result = await uploadProductImage(formData);
          return result.ok ? { ok: true, image: toUploader(result.image) } : { ok: false, error: uploadErrorKey(result.error) };
        }}
        remove={async (image) => {
          const result = await removeProductImage({ productId, imageId: imageId(image) });
          return result.ok ? { ok: true } : { ok: false, error: uploadErrorKey(result.error) };
        }}
        reorder={async (ids) => {
          const result = await reorderProductImages({ productId, imageIds: ids.map(Number) });
          return result.ok ? { ok: true } : { ok: false, error: uploadErrorKey(result.error) };
        }}
        saveAlt={async (image, alt) => {
          const result = await saveProductImageAlt({ productId, imageId: imageId(image), alt });
          return result.ok ? { ok: true } : { ok: false, error: uploadErrorKey(result.error) };
        }}
      />
      <p className="text-xs text-muted-foreground">{t("altHint")}</p>
      {variantImageCount > 0 && (
        <Callout icon={<Info aria-hidden="true" className="size-4" />}>{t("variantImages", { count: variantImageCount })}</Callout>
      )}
    </EditorSection>
  );
}
