/**
 * Client-safe upload constants and types (no Node imports), shared by the
 * server pipeline (src/lib/storage/images.ts, src/actions/admin/uploads.ts)
 * and the admin UI (ImageUploader: `accept` attribute, size pre-check, error
 * messages).
 */

/** Largest accepted upload, checked before decoding (10 MB). */
export const MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * Largest accepted image in pixels (width × height, 50 MP). Guards against
 * decompression bombs: a tiny file that declares a huge canvas.
 */
export const MAX_IMAGE_PIXELS = 50_000_000;

/** MIME types the pipeline decodes. The real format is detected from the bytes, never from the name. */
export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"] as const;
export type AcceptedImageType = (typeof ACCEPTED_IMAGE_TYPES)[number];

/** Value for `<input type="file" accept>`. */
export const IMAGE_ACCEPT_ATTRIBUTE = [".jpg", ".jpeg", ".png", ".webp", ".avif", ...ACCEPTED_IMAGE_TYPES].join(",");

/** What an upload belongs to. Products are seller-scoped; the other kinds are admin-only. */
export const UPLOAD_KINDS = ["product", "category", "brand", "banner"] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

/** Directory per kind under /uploads (proper plurals: /uploads/categories/…). */
export const UPLOAD_DIRECTORY: Readonly<Record<UploadKind, string>> = {
  product: "products",
  category: "categories",
  brand: "brands",
  banner: "banners",
};

/** Public URL prefix of uploaded files (served by public/ and src/app/uploads/[...path]/route.ts). */
export const UPLOADS_URL_PREFIX = "/uploads/";

/** Suffix of the 400 px thumbnail that sits next to every uploaded main image. */
export const THUMB_SUFFIX = "-thumb.webp";

/**
 * Error codes of a failed upload (`uploadImage` action):
 * - `too_large`        file above MAX_IMAGE_UPLOAD_BYTES or image above MAX_IMAGE_PIXELS
 * - `empty_file`       zero bytes
 * - `unsupported_type` the bytes are not JPEG / PNG / WebP / AVIF (whatever the file name or MIME type says)
 * - `invalid_image`    looks like one of those formats but cannot be decoded (truncated, corrupt)
 * - `validation`       malformed form data (missing file, bad kind or id)
 * - `not_found`        the target entity does not exist
 * - `forbidden`        signed in, but not allowed to change that entity
 * - `auth_required`    not signed in as staff
 * - `unknown`          storage or processing failure (logged on the server)
 */
export const UPLOAD_ERROR_CODES = [
  "too_large",
  "empty_file",
  "unsupported_type",
  "invalid_image",
  "validation",
  "not_found",
  "forbidden",
  "auth_required",
  "unknown",
] as const;
export type UploadErrorCode = (typeof UPLOAD_ERROR_CODES)[number];

/**
 * Message key per error code (existing keys of the admin form kit and shell).
 * `admin.upload.errors.size` / `.type` take `{ name, size }` / `{ name }`:
 *
 *   t(UPLOAD_ERROR_MESSAGE_KEYS[result.error], { name: file.name, size: MAX_IMAGE_UPLOAD_BYTES / (1024 * 1024) })
 */
export const UPLOAD_ERROR_MESSAGE_KEYS = {
  too_large: "admin.upload.errors.size",
  empty_file: "admin.upload.errors.invalidImage",
  unsupported_type: "admin.upload.errors.type",
  invalid_image: "admin.upload.errors.invalidImage",
  validation: "admin.upload.errors.failed",
  not_found: "admin.common.errors.not_found",
  forbidden: "admin.common.errors.forbidden",
  auth_required: "admin.common.errors.auth_required",
  unknown: "admin.upload.errors.failed",
} as const satisfies Readonly<Record<UploadErrorCode, string>>;

/** True for URLs produced by the upload pipeline (relative `/uploads/…`). */
export function isUploadedImageUrl(url: string | null | undefined): url is string {
  return typeof url === "string" && url.startsWith(UPLOADS_URL_PREFIX) && !url.includes("..");
}

/** Thumbnail URL of an uploaded main image (`/uploads/…/x.webp` → `/uploads/…/x-thumb.webp`), or null. */
export function thumbUrlFor(url: string | null | undefined): string | null {
  if (!isUploadedImageUrl(url) || !url.endsWith(".webp") || url.endsWith(THUMB_SUFFIX)) return null;
  return `${url.slice(0, -".webp".length)}${THUMB_SUFFIX}`;
}
