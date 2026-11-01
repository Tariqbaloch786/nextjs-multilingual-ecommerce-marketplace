"use server";

/**
 * Admin image uploads.
 *
 *   uploadImage(formData)  FormData { kind: "product" | "category" | "brand" | "banner", entityId, file }
 *     → { ok: true, url, thumbUrl, width, height }
 *     | { ok: false, error: "too_large" | "empty_file" | "unsupported_type" | "invalid_image" | "validation"
 *                          | "not_found" | "forbidden" | "auth_required" | "unknown" }
 *
 * Staff only. Product images need assertProductAccess (sellers: own products
 * only); category, brand and banner images are ADMIN only. The file is decoded
 * and re-encoded on the server (see src/lib/storage/images.ts); the returned
 * URLs are NOT attached to anything yet — the feature action that saves the
 * entity stores them (validate them with isUploadUrlForEntity) and deletes
 * replaced ones with deleteUploadedImage. A stored file is audited as
 * "<kind>.upload" (entity = the kind, entityId = the entity id, after = { url }).
 *
 * Next.js limits server-action bodies to 1 MB and middleware-proxied bodies
 * to 10 MB by default; next.config.ts must raise both
 * (experimental.serverActions.bodySizeLimit and
 * experimental.middlewareClientMaxBodySize) above MAX_IMAGE_UPLOAD_BYTES.
 */
import { requireStaffAction, runAdminAction } from "@/lib/admin/access";
import { writeAdminLog } from "@/lib/admin/audit";
import { prisma } from "@/lib/prisma";
import { parseUploadFormData, uploadImageAs, type UploadImageResult } from "@/lib/storage/upload-image";

// A "use server" file may export only async functions: import the result type
// from @/lib/storage/upload-image, never re-export it here.

/** Validates, re-encodes and stores one image (see the module comment). */
export async function uploadImage(formData: FormData): Promise<UploadImageResult> {
  return runAdminAction(async (): Promise<UploadImageResult> => {
    // Guard before touching the body so anonymous requests do no work.
    const user = await requireStaffAction();
    const input = parseUploadFormData(formData);
    if (!input) return { ok: false, error: "validation" };
    const result = await uploadImageAs(user, input);
    if (result.ok) {
      await writeAdminLog(prisma, user, { action: `${input.kind}.upload`, entity: input.kind, entityId: input.entityId, before: null, after: { url: result.url } });
    }
    return result;
  });
}
