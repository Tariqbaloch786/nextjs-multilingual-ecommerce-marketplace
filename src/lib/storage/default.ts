import { LocalStorage } from "./local";
import type { Storage } from "./types";

const globalForStorage = globalThis as unknown as { uploadStorage: Storage | undefined };

/**
 * The storage used for uploads (server only). Today always LocalStorage under
 * `<cwd>/public/uploads`; swap the implementation here (S3, R2, …) without
 * touching callers — they only see the Storage interface and public URLs.
 */
export function getStorage(): Storage {
  globalForStorage.uploadStorage ??= new LocalStorage();
  return globalForStorage.uploadStorage;
}
