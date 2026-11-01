/**
 * Image upload pipeline (server only, sharp).
 *
 * Every upload is DECODED, never trusted by name or MIME type: the file
 * signature must be JPEG, PNG, WebP or AVIF (else `unsupported_type`), libvips
 * must decode it (`failOn: "error"`: truncated or corrupt data →
 * `invalid_image`), and it must stay within MAX_IMAGE_UPLOAD_BYTES and
 * MAX_IMAGE_PIXELS (`too_large`). The image is auto-rotated from its EXIF orientation,
 * converted to sRGB, stripped of ALL metadata (EXIF incl. GPS, XMP, IPTC, ICC,
 * comments — sharp drops them unless asked to keep them), resized to fit the
 * kind's bounds without enlarging, and re-encoded as WebP together with a
 * 400 px wide thumbnail:
 *
 *   /uploads/{products|categories|brands|banners}/{entityId}/{uuid}.webp
 *   /uploads/{products|categories|brands|banners}/{entityId}/{uuid}-thumb.webp
 *
 * Re-encoding also neutralises polyglot files (e.g. an image with a script
 * appended): only freshly encoded pixels are ever stored.
 */
import { randomUUID } from "node:crypto";
import sharp, { type Metadata, type SharpOptions } from "sharp";
import { getStorage } from "./default";
import { parseStorageKey } from "./keys";
import {
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_UPLOAD_BYTES,
  THUMB_SUFFIX,
  UPLOAD_DIRECTORY,
  type AcceptedImageType,
  type UploadKind,
} from "./limits";
import type { Storage } from "./types";

export type ImageUploadErrorCode = "too_large" | "empty_file" | "unsupported_type" | "invalid_image";

/** A rejected upload; `code` maps 1:1 to the `uploadImage` action error. */
export class ImageUploadError extends Error {
  readonly code: ImageUploadErrorCode;

  constructor(code: ImageUploadErrorCode, message?: string, options?: { cause?: unknown }) {
    super(message ?? code, options);
    this.name = "ImageUploadError";
    this.code = code;
  }
}

/** Output bounds per kind (fit inside, never enlarged). Banners are wider for full-width heroes on retina screens. */
const MAIN_BOUNDS: Readonly<Record<UploadKind, { width: number; height: number }>> = {
  product: { width: 1200, height: 2400 },
  category: { width: 1200, height: 2400 },
  brand: { width: 1200, height: 2400 },
  banner: { width: 2400, height: 1200 },
};
const THUMB_BOUNDS = { width: 400, height: 800 } as const;
const MAIN_QUALITY = 82;
const THUMB_QUALITY = 76;

const DECODE_OPTIONS: SharpOptions = {
  failOn: "error",
  limitInputPixels: MAX_IMAGE_PIXELS,
  // First frame only for animated WebP/PNG.
  animated: false,
};

export interface NormalizedImage {
  /** Detected input format. */
  sourceType: AcceptedImageType;
  main: { data: Buffer; width: number; height: number };
  thumb: { data: Buffer; width: number; height: number };
}

export interface ProcessedImage {
  /** Public URL of the main WebP image (`/uploads/...`). */
  url: string;
  /** Public URL of the 400 px WebP thumbnail. */
  thumbUrl: string;
  /** Pixel size of the main image (after rotation and resizing). */
  width: number;
  height: number;
  /** Storage keys, e.g. for cleanup. */
  key: string;
  thumbKey: string;
  /** Bytes of the stored main image. */
  bytes: number;
}

export interface ProcessImageOptions {
  /** Defaults to getStorage(); tests pass a LocalStorage on a temporary root. */
  storage?: Storage;
}

function detectType(metadata: Metadata): AcceptedImageType | null {
  switch (metadata.format) {
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "heif":
      // HEIF container: only the AV1 flavour (AVIF) is accepted, not HEIC.
      return metadata.compression === "av1" || metadata.mediaType === "image/avif" ? "image/avif" : null;
    default:
      return null;
  }
}

const ascii = (input: Buffer, start: number, end: number): string => input.subarray(start, end).toString("latin1");

/**
 * Format from the file signature (magic bytes), so only the JPEG / PNG /
 * WebP / AVIF decoders ever see untrusted input — SVG, PDF, TIFF, GIF, … are
 * refused before libvips parses anything.
 */
export function sniffImageType(input: Buffer): AcceptedImageType | null {
  if (input.length >= 3 && input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff) return "image/jpeg";
  if (input.length >= 8 && input.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (input.length >= 12 && ascii(input, 0, 4) === "RIFF" && ascii(input, 8, 12) === "WEBP") return "image/webp";
  // ISO-BMFF: [size]["ftyp"][major brand][minor version][compatible brands…]
  if (input.length >= 16 && ascii(input, 4, 8) === "ftyp") {
    const boxSize = Math.min(input.readUInt32BE(0), input.length, 256);
    const brands = [ascii(input, 8, 12)];
    for (let offset = 16; offset + 4 <= boxSize; offset += 4) brands.push(ascii(input, offset, offset + 4));
    if (brands.some((brand) => brand === "avif" || brand === "avis")) return "image/avif";
  }
  return null;
}

const isPixelLimitError = (error: unknown): boolean => error instanceof Error && /pixel limit/i.test(error.message);

/**
 * Validates and normalises raw upload bytes (no storage I/O): returns the
 * WebP main image and thumbnail. Throws ImageUploadError.
 */
export async function normalizeImage(input: Buffer, kind: UploadKind): Promise<NormalizedImage> {
  if (input.length === 0) throw new ImageUploadError("empty_file");
  if (input.length > MAX_IMAGE_UPLOAD_BYTES) throw new ImageUploadError("too_large");
  const sniffed = sniffImageType(input);
  if (!sniffed) throw new ImageUploadError("unsupported_type", "Unknown file signature");

  let metadata: Metadata;
  try {
    metadata = await sharp(input, DECODE_OPTIONS).metadata();
  } catch (error) {
    if (isPixelLimitError(error)) throw new ImageUploadError("too_large", "Too many pixels", { cause: error });
    throw new ImageUploadError("invalid_image", "Not a readable image", { cause: error });
  }
  const sourceType = detectType(metadata);
  if (!sourceType || sourceType !== sniffed) throw new ImageUploadError("unsupported_type", `Unsupported format ${metadata.format}`);
  if (!metadata.width || !metadata.height) throw new ImageUploadError("invalid_image", "Image without dimensions");
  if (metadata.width * metadata.height > MAX_IMAGE_PIXELS) throw new ImageUploadError("too_large", "Too many pixels");

  const bounds = MAIN_BOUNDS[kind];
  try {
    const main = await sharp(input, DECODE_OPTIONS)
      .autoOrient()
      .resize({ width: bounds.width, height: bounds.height, fit: "inside", withoutEnlargement: true })
      .webp({ quality: MAIN_QUALITY, effort: 4 })
      .toBuffer({ resolveWithObject: true });
    const thumb = await sharp(main.data)
      .resize({ width: THUMB_BOUNDS.width, height: THUMB_BOUNDS.height, fit: "inside", withoutEnlargement: true })
      .webp({ quality: THUMB_QUALITY, effort: 4 })
      .toBuffer({ resolveWithObject: true });
    return {
      sourceType,
      main: { data: main.data, width: main.info.width, height: main.info.height },
      thumb: { data: thumb.data, width: thumb.info.width, height: thumb.info.height },
    };
  } catch (error) {
    if (isPixelLimitError(error)) throw new ImageUploadError("too_large", "Too many pixels", { cause: error });
    throw new ImageUploadError("invalid_image", "Image data could not be decoded", { cause: error });
  }
}

/** Storage key folder of one entity, e.g. `products/12`. */
function entityFolder(kind: UploadKind, entityId: number): string {
  if (!Number.isSafeInteger(entityId) || entityId <= 0) throw new RangeError(`Invalid entity id ${entityId}`);
  return `${UPLOAD_DIRECTORY[kind]}/${entityId}`;
}

/**
 * Validates, normalises and stores an uploaded image for `kind` / `entityId`
 * (main WebP ≤ 1200 px wide — banners ≤ 2400 px — plus a 400 px thumbnail).
 * Access control is the caller's job (see src/actions/admin/uploads.ts).
 * Throws ImageUploadError for rejected input, StorageError for I/O failures.
 */
export async function processImageUpload(
  kind: UploadKind,
  entityId: number,
  file: Blob,
  options: ProcessImageOptions = {},
): Promise<ProcessedImage> {
  const folder = entityFolder(kind, entityId);
  if (file.size === 0) throw new ImageUploadError("empty_file");
  // Checked before the bytes are read into memory.
  if (file.size > MAX_IMAGE_UPLOAD_BYTES) throw new ImageUploadError("too_large");
  const image = await normalizeImage(Buffer.from(await file.arrayBuffer()), kind);

  const storage = options.storage ?? getStorage();
  const id = randomUUID();
  const key = `${folder}/${id}.webp`;
  const thumbKey = `${folder}/${id}${THUMB_SUFFIX}`;
  const stored = await storage.put(key, image.main.data, "image/webp");
  try {
    const storedThumb = await storage.put(thumbKey, image.thumb.data, "image/webp");
    return {
      url: stored.url,
      thumbUrl: storedThumb.url,
      width: image.main.width,
      height: image.main.height,
      key,
      thumbKey,
      bytes: image.main.data.length,
    };
  } catch (error) {
    await storage.remove(key).catch(() => undefined);
    throw error;
  }
}

/**
 * True when `url` is an uploaded image inside the folder of `kind` /
 * `entityId` (e.g. `/uploads/products/12/<file>.webp`). Use it to validate
 * URLs a client sends back after `uploadImage` before saving them on an
 * entity, so nobody can attach another entity's (or a foreign) file.
 */
export function isUploadUrlForEntity(url: string, kind: UploadKind, entityId: number, storage: Storage = getStorage()): boolean {
  const key = storage.keyFromUrl(url);
  if (!key || !Number.isSafeInteger(entityId) || entityId <= 0) return false;
  const segments = parseStorageKey(key);
  return segments !== null && segments.length === 3 && segments[0] === UPLOAD_DIRECTORY[kind] && segments[1] === String(entityId);
}

/**
 * Deletes an uploaded image and, for a main image, its thumbnail. URLs that
 * are not uploads (remote seed images, null) are ignored and return false.
 * Pass `scope` to refuse URLs outside one entity's folder.
 */
export async function deleteUploadedImage(
  url: string | null | undefined,
  options: { scope?: { kind: UploadKind; entityId: number }; storage?: Storage } = {},
): Promise<boolean> {
  if (!url) return false;
  const storage = options.storage ?? getStorage();
  const key = storage.keyFromUrl(url);
  if (!key) return false;
  if (options.scope && !isUploadUrlForEntity(url, options.scope.kind, options.scope.entityId, storage)) return false;
  await storage.remove(key);
  if (key.endsWith(".webp") && !key.endsWith(THUMB_SUFFIX)) {
    await storage.remove(`${key.slice(0, -".webp".length)}${THUMB_SUFFIX}`);
  }
  return true;
}

/** deleteUploadedImage for several URLs (duplicates and non-upload URLs are skipped); returns how many were removed. */
export async function deleteUploadedImages(
  urls: readonly (string | null | undefined)[],
  options: { scope?: { kind: UploadKind; entityId: number }; storage?: Storage } = {},
): Promise<number> {
  let removed = 0;
  for (const url of new Set(urls)) {
    if (await deleteUploadedImage(url, options)) removed += 1;
  }
  return removed;
}

/** Removes the whole upload folder of one entity (call after deleting the entity). */
export async function deleteEntityUploads(kind: UploadKind, entityId: number, options: { storage?: Storage } = {}): Promise<void> {
  const storage = options.storage ?? getStorage();
  await storage.removePrefix(entityFolder(kind, entityId));
}
