/**
 * Storage key validation and safe path resolution (server only, Node path).
 *
 * A key is 1–6 "/"-separated segments. Each segment starts and ends with an
 * ASCII letter or digit and may contain `.`, `_` and `-` in between (never
 * `..`), at most 128 characters; Windows device names (CON, NUL, COM1, …) are
 * refused. That rules out `..`, `.`, empty segments, backslashes, drive
 * letters, `:` (NTFS streams), NUL bytes, percent escapes and trailing dots or
 * spaces, so a valid key always maps to a path inside the storage root.
 * `resolveWithinRoot` re-checks the resolved path anyway (defence in depth).
 */
import path from "node:path";
import { StorageError } from "./types";

export const MAX_KEY_SEGMENTS = 6;
export const MAX_KEY_LENGTH = 400;

const SEGMENT = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,126}[A-Za-z0-9])?$/;
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)$/i;

/** True when `segment` is a safe single path segment (see the module comment). */
export function isSafeSegment(segment: string): boolean {
  if (typeof segment !== "string" || !SEGMENT.test(segment) || segment.includes("..")) return false;
  const stem = segment.split(".")[0] ?? "";
  return !WINDOWS_DEVICE.test(stem);
}

/** Segments of a valid key, or null. */
export function parseStorageKey(key: string): string[] | null {
  if (typeof key !== "string" || key.length === 0 || key.length > MAX_KEY_LENGTH) return null;
  const segments = key.split("/");
  if (segments.length > MAX_KEY_SEGMENTS) return null;
  return segments.every(isSafeSegment) ? segments : null;
}

/** Segments of a valid key; throws StorageError("invalid_key") otherwise. */
export function assertStorageKey(key: string): string[] {
  const segments = parseStorageKey(key);
  if (!segments) throw new StorageError("invalid_key", `Invalid storage key: ${JSON.stringify(key).slice(0, 120)}`);
  return segments;
}

/**
 * Absolute path of `segments` below `root`, or null when the result would not
 * be strictly inside `root` (the root itself is refused too).
 */
export function resolveWithinRoot(root: string, segments: readonly string[]): string | null {
  if (segments.length === 0 || !segments.every(isSafeSegment)) return null;
  const absoluteRoot = path.resolve(root);
  const target = path.resolve(absoluteRoot, ...segments);
  const relative = path.relative(absoluteRoot, target);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return target;
}

/** True when `child` is strictly inside `parent` (both absolute, already resolved). */
export function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}
