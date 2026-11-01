/**
 * LocalStorage: files under `<cwd>/public/uploads/<key>`, public URL
 * `/uploads/<key>` (server only).
 *
 * `next dev` serves new files in public/ immediately, but `next start` only
 * serves the public/ files that existed when the server STARTED (it scans the
 * folder once). Files uploaded later are served by
 * src/app/uploads/[...path]/route.ts through `resolveUploadFile` below, which
 * is the only way a URL path is mapped to a file: every segment is validated,
 * the path is resolved and prefix-checked against the uploads root, symlinks
 * and directories are refused, and only image extensions are served.
 */
import { randomUUID } from "node:crypto";
import { lstat, mkdir, realpath, rename, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { UPLOADS_URL_PREFIX } from "./limits";
import { assertStorageKey, isInside, isSafeSegment, MAX_KEY_SEGMENTS, parseStorageKey, resolveWithinRoot } from "./keys";
import { StorageError, type Storage, type StoredObject } from "./types";

/** Default root of uploaded files. */
export const DEFAULT_UPLOADS_ROOT = path.join(process.cwd(), "public", "uploads");

/** Extensions served by the uploads route, with their content types. */
export const UPLOAD_CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".avif": "image/avif",
};

/** Names written by the pipeline: `<uuid>.webp` / `<uuid>-thumb.webp` (content never changes → immutable). */
const HASHED_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:-thumb)?\.(?:webp|jpg|jpeg|png|avif)$/;

const isErrnoException = (error: unknown): error is NodeJS.ErrnoException =>
  error instanceof Error && typeof (error as NodeJS.ErrnoException).code === "string";

export interface LocalStorageOptions {
  /** Directory that holds the files (default `<cwd>/public/uploads`). */
  root?: string;
  /** URL prefix without a trailing slash (default `/uploads`). */
  baseUrl?: string;
}

export class LocalStorage implements Storage {
  readonly root: string;
  readonly baseUrl: string;

  constructor(options: LocalStorageOptions = {}) {
    this.root = path.resolve(options.root ?? DEFAULT_UPLOADS_ROOT);
    this.baseUrl = (options.baseUrl ?? UPLOADS_URL_PREFIX).replace(/\/+$/, "");
  }

  private pathFor(key: string): string {
    const target = resolveWithinRoot(this.root, assertStorageKey(key));
    if (!target) throw new StorageError("invalid_key", `Key escapes the storage root: ${key}`);
    return target;
  }

  async put(key: string, data: Buffer, contentType: string): Promise<StoredObject> {
    void contentType; // the extension decides the served type; kept for other backends (S3 etc.)
    const target = this.pathFor(key);
    await mkdir(path.dirname(target), { recursive: true });
    // Write to a temporary sibling, then rename, so a reader never sees a half-written file.
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, data, { flag: "wx" });
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw new StorageError("io", `Could not store ${key}`, { cause: error });
    }
    return { key, url: this.urlFor(key) };
  }

  async remove(key: string): Promise<void> {
    const target = this.pathFor(key);
    try {
      await unlink(target);
    } catch (error) {
      if (!isErrnoException(error) || error.code !== "ENOENT") throw new StorageError("io", `Could not remove ${key}`, { cause: error });
    }
    await this.pruneEmptyParents(path.dirname(target));
  }

  async removePrefix(prefix: string): Promise<void> {
    const target = this.pathFor(prefix.replace(/\/+$/, ""));
    try {
      await rm(target, { recursive: true, force: true });
    } catch (error) {
      throw new StorageError("io", `Could not remove ${prefix}`, { cause: error });
    }
    await this.pruneEmptyParents(path.dirname(target));
  }

  urlFor(key: string): string {
    return `${this.baseUrl}/${assertStorageKey(key).join("/")}`;
  }

  keyFromUrl(url: string): string | null {
    if (typeof url !== "string") return null;
    const pathname = url.split(/[?#]/, 1)[0] ?? "";
    const prefix = `${this.baseUrl}/`;
    if (!pathname.startsWith(prefix)) return null;
    let key: string;
    try {
      key = decodeURIComponent(pathname.slice(prefix.length));
    } catch {
      return null;
    }
    return parseStorageKey(key) ? key : null;
  }

  /** Removes now-empty directories between `directory` and the root (never the root itself). */
  private async pruneEmptyParents(directory: string): Promise<void> {
    let current = directory;
    while (isInside(this.root, current)) {
      try {
        await rmdir(current);
      } catch {
        return; // not empty (or already gone) — stop
      }
      current = path.dirname(current);
    }
  }
}

export interface ResolvedUploadFile {
  /** Absolute path of the file. */
  path: string;
  contentType: string;
  size: number;
  mtimeMs: number;
  /** Pipeline-generated name (`<uuid>[-thumb].webp`): safe to cache forever. */
  immutable: boolean;
}

/**
 * Maps the URL segments after `/uploads/` (Next's decoded catch-all params) to
 * a servable file, or null (→ 404) when a segment is unsafe, the extension is
 * not an image type, the path leaves the root, or the target is not a regular
 * file (directories and symlinks are refused; the real path must stay inside
 * the real root).
 */
export async function resolveUploadFile(segments: readonly string[], root: string = DEFAULT_UPLOADS_ROOT): Promise<ResolvedUploadFile | null> {
  if (!Array.isArray(segments) || segments.length < 1 || segments.length > MAX_KEY_SEGMENTS) return null;
  if (!segments.every((segment) => typeof segment === "string" && isSafeSegment(segment))) return null;
  const name = segments[segments.length - 1];
  const contentType = UPLOAD_CONTENT_TYPES[path.extname(name).toLowerCase()];
  if (!contentType) return null;
  const absoluteRoot = path.resolve(root);
  const target = resolveWithinRoot(absoluteRoot, segments);
  if (!target) return null;
  try {
    const stats = await lstat(target);
    if (!stats.isFile()) return null;
    const [realRoot, realTarget] = await Promise.all([realpath(absoluteRoot), realpath(target)]);
    if (!isInside(realRoot, realTarget)) return null;
    return { path: realTarget, contentType, size: stats.size, mtimeMs: stats.mtimeMs, immutable: HASHED_NAME.test(name) };
  } catch {
    return null;
  }
}
