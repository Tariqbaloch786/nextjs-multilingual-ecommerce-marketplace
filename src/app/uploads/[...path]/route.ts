/**
 * GET /uploads/<key> — serves admin-uploaded images from public/uploads.
 *
 * `next start` only serves the public/ files that existed when the server
 * started, so images uploaded at runtime would 404 without this route (in
 * `next dev`, and for files present at startup, Next serves public/ itself
 * and this handler is never reached). Paths are resolved by
 * `resolveUploadFile` (safe segments, resolve + prefix check, regular files
 * only, image extensions only); anything else is a bare 404. Pipeline names
 * (`<uuid>[-thumb].webp`) never change content, so they are cached forever.
 *
 * The middleware matcher skips paths with a dot, so no locale redirect or
 * session handling happens here. next/image can optimise these URLs: its
 * optimizer fetches local sources through the router, which reaches this route.
 */
import { readFile } from "node:fs/promises";
import { resolveUploadFile } from "@/lib/storage/local";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const IMMUTABLE = "public, max-age=31536000, immutable";
const SHORT = "public, max-age=3600, must-revalidate";

const notFound = (): Response => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const { path } = await context.params;
  const file = await resolveUploadFile(path);
  if (!file) return notFound();

  const etag = `"${file.size.toString(16)}-${Math.floor(file.mtimeMs).toString(16)}"`;
  const headers = new Headers({
    "Content-Type": file.contentType,
    "Cache-Control": file.immutable ? IMMUTABLE : SHORT,
    ETag: etag,
    "Last-Modified": new Date(file.mtimeMs).toUTCString(),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });

  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && ifNoneMatch.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag)) {
    return new Response(null, { status: 304, headers });
  }

  let data: Uint8Array<ArrayBuffer>;
  try {
    // Copied into an ArrayBuffer-backed view (BodyInit); uploads are small WebP files.
    data = new Uint8Array(await readFile(file.path));
  } catch {
    return notFound(); // removed between resolve and read
  }
  headers.set("Content-Length", String(data.byteLength));
  return new Response(data, { status: 200, headers });
}
