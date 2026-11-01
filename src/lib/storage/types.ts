/**
 * Storage abstraction for uploaded files. Keys are relative, "/"-separated
 * paths such as `products/12/0f8c….webp`; every implementation validates them
 * with `assertStorageKey` (src/lib/storage/keys.ts) so a key can never escape
 * the storage root. Server only.
 */

export interface StoredObject {
  /** Public URL of the stored file (LocalStorage: `/uploads/<key>`). */
  url: string;
  /** The key it was stored under. */
  key: string;
}

export interface Storage {
  /** Stores `data` under `key` (overwrites), returns its public URL. Throws StorageError on an invalid key. */
  put(key: string, data: Buffer, contentType: string): Promise<StoredObject>;
  /** Deletes the file stored under `key`; a missing file is not an error. */
  remove(key: string): Promise<void>;
  /** Deletes every file whose key starts with `prefix/` (e.g. `products/12`). */
  removePrefix(prefix: string): Promise<void>;
  /** Public URL for a key (no I/O). */
  urlFor(key: string): string;
  /** Key behind a public URL produced by this storage, or null for any other URL (remote seed images, …). */
  keyFromUrl(url: string): string | null;
}

export type StorageErrorCode = "invalid_key" | "io";

export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "StorageError";
    this.code = code;
  }
}
