/**
 * Access-checked image upload for staff (server only). The "use server"
 * wrapper is src/actions/admin/uploads.ts; this module holds the logic so it
 * can be tested with explicit users and so the user-trusting function is
 * never exposed as a server action.
 *
 * Rules: product images → assertProductAccess (admins: any product; sellers:
 * only their own, others are `forbidden`, missing ids `not_found`);
 * category / brand / banner images → ADMIN only (`forbidden` for sellers,
 * checked before existence so sellers learn nothing), then the row must exist.
 */
import { z } from "zod";
import { AdminAccessError, assertProductAccess, isAdmin, type StaffUser } from "@/lib/admin/access";
import { prisma } from "@/lib/prisma";
import { ImageUploadError, processImageUpload, type ProcessImageOptions } from "./images";
import { MAX_IMAGE_UPLOAD_BYTES, UPLOAD_KINDS, type UploadErrorCode, type UploadKind } from "./limits";

export interface UploadImageInput {
  kind: UploadKind;
  entityId: number;
  file: Blob;
}

export type UploadImageResult =
  | { ok: true; url: string; thumbUrl: string; width: number; height: number }
  | { ok: false; error: UploadErrorCode };

const uploadFormSchema = z.object({
  kind: z.enum(UPLOAD_KINDS),
  entityId: z.coerce.number().int().positive().max(2_147_483_647),
  file: z.custom<Blob>((value) => typeof Blob !== "undefined" && value instanceof Blob),
});

/**
 * Reads `kind`, `entityId` and `file` from multipart form data. Returns null
 * when a field is missing or malformed (a string instead of a file, an
 * unknown kind, a non-positive id, a repeated field).
 */
export function parseUploadFormData(formData: FormData): UploadImageInput | null {
  if (typeof FormData === "undefined" || !(formData instanceof FormData)) return null;
  const single = (name: string): FormDataEntryValue | undefined => {
    const values = formData.getAll(name);
    return values.length === 1 ? values[0] : undefined;
  };
  const parsed = uploadFormSchema.safeParse({ kind: single("kind"), entityId: single("entityId"), file: single("file") });
  return parsed.success ? parsed.data : null;
}

async function entityExists(kind: Exclude<UploadKind, "product">, id: number): Promise<boolean> {
  switch (kind) {
    case "category":
      return (await prisma.category.count({ where: { id } })) > 0;
    case "brand":
      return (await prisma.brand.count({ where: { id } })) > 0;
    case "banner":
      return (await prisma.banner.count({ where: { id } })) > 0;
  }
}

/**
 * Checks that `user` may attach an image to the entity, then validates and
 * stores it (see processImageUpload). Never throws for expected failures;
 * storage / unexpected errors are logged and returned as `unknown`.
 */
export async function uploadImageAs(user: StaffUser, input: UploadImageInput, options: ProcessImageOptions = {}): Promise<UploadImageResult> {
  try {
    if (input.kind === "product") {
      await assertProductAccess(user, input.entityId);
    } else {
      if (!isAdmin(user)) throw new AdminAccessError("forbidden", `seller account ${user.id} tried to upload a ${input.kind} image`);
      if (!(await entityExists(input.kind, input.entityId))) return { ok: false, error: "not_found" };
    }
  } catch (error) {
    if (error instanceof AdminAccessError) {
      if (error.code === "forbidden") console.warn(`[uploads] forbidden: ${error.message}`);
      return { ok: false, error: error.code };
    }
    throw error;
  }

  if (input.file.size === 0) return { ok: false, error: "empty_file" };
  if (input.file.size > MAX_IMAGE_UPLOAD_BYTES) return { ok: false, error: "too_large" };

  try {
    const image = await processImageUpload(input.kind, input.entityId, input.file, options);
    return { ok: true, url: image.url, thumbUrl: image.thumbUrl, width: image.width, height: image.height };
  } catch (error) {
    if (error instanceof ImageUploadError) return { ok: false, error: error.code };
    console.error(`[uploads] ${input.kind} ${input.entityId} upload by user ${user.id} failed:`, error);
    return { ok: false, error: "unknown" };
  }
}
