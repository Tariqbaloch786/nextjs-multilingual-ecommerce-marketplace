"use server";

/**
 * Admin product actions (staff; sellers only for their own products — enforced in
 * src/lib/admin/products.ts through productScope / assertProductAccess).
 *
 *   saveProduct({ id, locale, values, concurrency })     → { id, created, editor }   one transaction (see saveProductAs)
 *   setProductsActive({ ids, active })                   → { updated }
 *   deleteProducts({ ids })                              → { deleted } | in_use + inUseIds + blocked { ordered, reviewed (sellers), banners }
 *   uploadProductImage(FormData { productId, file })     → { image }                 F4 pipeline + ProductImage row
 *   removeProductImage({ productId, imageId })
 *   reorderProductImages({ productId, imageIds })
 *   saveProductImageAlt({ productId, imageId, alt })     → { alt }
 *
 * Failures: { ok: false, error: AdminActionError, fieldErrors?, message? } (message = an
 * admin.products.errors.* key for the form banner). Image actions return `error` as an
 * AdminActionError code, an upload error code or an encoded admin.* key (ImageUploader
 * translates all three). Every write is audited in src/lib/admin/products.ts and revalidates the
 * product's storefront pages (product page in every locale, category chain, brand, seller, home).
 */
import { z } from "zod";
import type { ProductEditorData, ProductEditorImage } from "@/components/admin/products/editor-types";
import { saveProductInputSchema } from "@/components/admin/products/product-schema";
import { parseAdminInput } from "@/components/admin/form/schema";
import { LOCALE_CODES, type LocaleCode } from "@/config/site";
import { requireStaffAction, runAdminAction, type AdminActionFailure } from "@/lib/admin/access";
import { planStorefrontRevalidation, revalidateStorefront } from "@/lib/admin/revalidate";
import {
  addProductImageAs,
  deleteProductsAs,
  getProductEditorData,
  removeProductImageAs,
  reorderProductImagesAs,
  saveProductAs,
  saveProductImageAltAs,
  setProductsActiveAs,
} from "@/lib/admin/products";
import type { DeleteProductsBlocked } from "@/lib/admin/products";

type Failure = AdminActionFailure & { message?: string };
type Result<T extends object> = ({ ok: true } & T) | Failure;

const MAX_BULK = 100;
const idSchema = z.number().int().positive().max(2_147_483_647);
const idsSchema = z.array(idSchema).min(1).max(MAX_BULK);

const invalid = (fieldErrors: Record<string, string>): Failure => ({ ok: false, error: "validation", fieldErrors });

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

/**
 * Creates (id null) or updates a product: main fields, pricing (money rule), variants
 * (+ facet sync), specs and translations in one transaction. Returns the fresh editor
 * data so the form can reset to what is stored.
 */
export async function saveProduct(input: unknown): Promise<Result<{ id: number; created: boolean; editor: ProductEditorData | null }>> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    const parsed = parseAdminInput(saveProductInputSchema, input);
    if (!parsed.ok) return invalid(parsed.fieldErrors);
    const { id, locale, values, concurrency } = parsed.data;
    const outcome = await saveProductAs(user, { id, values, concurrency });
    if (!outcome.ok) return outcome;
    await revalidateStorefront({ products: [outcome.id] });
    const editor = await getProductEditorData(user, locale, outcome.id);
    return { ok: true, id: outcome.id, created: outcome.created, editor };
  });
}

// ---------------------------------------------------------------------------
// List actions
// ---------------------------------------------------------------------------

const activeSchema = z.object({ ids: idsSchema, active: z.boolean() });

/** Activates or deactivates products (one product outside the scope refuses the batch). */
export async function setProductsActive(input: unknown): Promise<Result<{ updated: number }>> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    const parsed = parseAdminInput(activeSchema, input);
    if (!parsed.ok) return invalid(parsed.fieldErrors);
    const updated = await setProductsActiveAs(user, parsed.data.ids, parsed.data.active);
    await revalidateStorefront({ products: parsed.data.ids });
    return { ok: true, updated };
  });
}

const deleteSchema = z.object({ ids: idsSchema });

/**
 * Deletes products; refused with `in_use` (+ inUseIds, and `blocked` per reason) when any
 * of them was ordered, is linked from a banner, or — for sellers — has reviews or questions.
 */
export async function deleteProducts(input: unknown): Promise<Result<{ deleted: number }> | (Failure & { inUseIds: number[]; blocked: DeleteProductsBlocked })> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    const parsed = parseAdminInput(deleteSchema, input);
    if (!parsed.ok) return invalid(parsed.fieldErrors);
    // Resolve the pages while the products (and their slugs) still exist.
    const revalidate = await planStorefrontRevalidation({ products: parsed.data.ids });
    const outcome = await deleteProductsAs(user, parsed.data.ids);
    if (!outcome.ok) return outcome;
    revalidate();
    return { ok: true, deleted: outcome.deleted };
  });
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

type ImageFailure = { ok: false; error: string };

const uploadSchema = z.object({
  productId: z.coerce.number().int().positive().max(2_147_483_647),
  file: z.custom<Blob>((value) => typeof Blob !== "undefined" && value instanceof Blob),
});

/** FormData { productId, file }: validates and stores the image, then appends a ProductImage row. */
export async function uploadProductImage(formData: FormData): Promise<{ ok: true; image: ProductEditorImage } | ImageFailure> {
  return runAdminAction(async () => {
    // Guard before touching the body so anonymous requests do no work.
    const user = await requireStaffAction();
    if (typeof FormData === "undefined" || !(formData instanceof FormData)) return { ok: false as const, error: "validation" };
    const single = (name: string) => {
      const values = formData.getAll(name);
      return values.length === 1 ? values[0] : undefined;
    };
    const parsed = uploadSchema.safeParse({ productId: single("productId"), file: single("file") });
    if (!parsed.success) return { ok: false as const, error: "validation" };
    const outcome = await addProductImageAs(user, parsed.data.productId, parsed.data.file);
    if (outcome.ok) await revalidateStorefront({ products: [parsed.data.productId] });
    return outcome;
  });
}

const imageRefSchema = z.object({ productId: idSchema, imageId: idSchema });

export async function removeProductImage(input: unknown): Promise<{ ok: true } | ImageFailure> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    const parsed = imageRefSchema.safeParse(input);
    if (!parsed.success) return { ok: false as const, error: "validation" };
    const outcome = await removeProductImageAs(user, parsed.data.productId, parsed.data.imageId);
    if (outcome.ok) await revalidateStorefront({ products: [parsed.data.productId] });
    return outcome;
  });
}

const reorderSchema = z.object({ productId: idSchema, imageIds: z.array(idSchema).min(1).max(200) });

export async function reorderProductImages(input: unknown): Promise<{ ok: true } | ImageFailure> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    const parsed = reorderSchema.safeParse(input);
    if (!parsed.success) return { ok: false as const, error: "validation" };
    const outcome = await reorderProductImagesAs(user, parsed.data.productId, parsed.data.imageIds);
    if (outcome.ok) await revalidateStorefront({ products: [parsed.data.productId] });
    return outcome;
  });
}

const altSchema = imageRefSchema.extend({
  alt: z.partialRecord(z.enum(LOCALE_CODES), z.string().max(1000)),
});

export async function saveProductImageAlt(input: unknown): Promise<{ ok: true; alt: Partial<Record<LocaleCode, string>> } | ImageFailure> {
  return runAdminAction(async () => {
    const user = await requireStaffAction();
    const parsed = altSchema.safeParse(input);
    if (!parsed.success) return { ok: false as const, error: "validation" };
    const outcome = await saveProductImageAltAs(user, parsed.data.productId, parsed.data.imageId, parsed.data.alt);
    if (outcome.ok) await revalidateStorefront({ products: [parsed.data.productId] });
    return outcome;
  });
}
