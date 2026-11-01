/**
 * Upload storage entry point (server only).
 *
 *   getStorage()                         the configured Storage (LocalStorage → public/uploads)
 *   processImageUpload(kind, id, file)   validate + normalise an image, store main + thumbnail
 *   deleteUploadedImage(url)             remove an uploaded image (and its thumbnail); ignores non-/uploads URLs
 *   deleteUploadedImages(urls)           the same for several URLs
 *   deleteEntityUploads(kind, id)        remove every upload of one entity (e.g. when a product is deleted)
 *   isUploadUrlForEntity(url, kind, id)  does a client-sent URL point into that entity's upload folder?
 *   resolveUploadFile(segments)          URL segments → servable file (used by the /uploads route)
 *
 * Client-safe constants and types live in ./limits — import `@/lib/storage/limits`
 * from client components, never this module.
 */
export type { Storage, StoredObject, StorageErrorCode } from "./types";
export { StorageError } from "./types";
export { getStorage } from "./default";
export { LocalStorage, DEFAULT_UPLOADS_ROOT, UPLOAD_CONTENT_TYPES, resolveUploadFile, type LocalStorageOptions, type ResolvedUploadFile } from "./local";
export {
  ImageUploadError,
  deleteEntityUploads,
  deleteUploadedImage,
  deleteUploadedImages,
  isUploadUrlForEntity,
  normalizeImage,
  processImageUpload,
  sniffImageType,
  type ImageUploadErrorCode,
  type NormalizedImage,
  type ProcessImageOptions,
  type ProcessedImage,
} from "./images";
export * from "./limits";
