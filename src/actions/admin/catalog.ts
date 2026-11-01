"use server";

/**
 * Catalog admin actions: categories, brands, attributes, attribute values (ADMIN only —
 * requireAdminAction runs before the input is even parsed, so a seller gets `forbidden`
 * for every call, existing id or not). Inputs are Zod-parsed with the editor schemas
 * (src/components/admin/catalog/schemas.ts); the logic is in src/lib/admin/catalog.ts.
 *
 * Results: { ok: true, ... } | { ok: false, error, fieldErrors?, reason?, usage? }
 *   error     AdminActionError (admin.common.errors.<error>)
 *   reason    invalid_state / conflict detail: cycle | depth | parentHasProducts | systemAttribute | stale
 *             (stale also = a category tree write deadlocked twice with a concurrent write: reload, retry)
 *   usage     in_use detail: { products?, children?, promos?, banners?, productAttributes?, variants? }
 * Every write is audited in src/lib/admin/catalog.ts and revalidates what it changed on the
 * storefront (categories: the chain + header menu + home; brands: brand pages + home;
 * attributes: product and listing pages). Image uploads are audited as <kind>.upload.
 */
import { z } from "zod";
import { attributeFormSchema, attributeValueFormSchema, brandFormSchema, categoryFormSchema } from "@/components/admin/catalog/schemas";
import { parseAdminInput } from "@/components/admin/form/schema";
import { LOCALE_CODES } from "@/config/site";
import { AdminAccessError, requireAdminAction, runAdminAction, type AdminActionFailure, type StaffUser } from "@/lib/admin/access";
import { writeAdminLog } from "@/lib/admin/audit";
import * as catalog from "@/lib/admin/catalog";
import { planStorefrontRevalidation, revalidateStorefront } from "@/lib/admin/revalidate";
import { prisma } from "@/lib/prisma";
import type { AttributeEditorData, AttributeValueRow, BrandEditorData, CatalogFailureReason, CatalogUsage, CategoryEditorData } from "@/lib/admin/catalog";
import { parseUploadFormData, uploadImageAs, type UploadImageResult } from "@/lib/storage/upload-image";

export type CatalogActionFailure = AdminActionFailure & { reason?: CatalogFailureReason; usage?: CatalogUsage };
export type CatalogActionResult<T extends object = object> = ({ ok: true } & T) | CatalogActionFailure;

const idSchema = z.number().int().min(1).max(2_147_483_647);
const localeSchema = z.enum(LOCALE_CODES);
const urlSchema = z.string().max(500).nullable();

function isNextSignal(error: unknown): boolean {
  return typeof error === "object" && error !== null && "digest" in error && typeof error.digest === "string" && error.digest.startsWith("NEXT_");
}

/** Admin guard, CatalogError mapping, and a typed `unknown` for anything unexpected (logged). */
async function run<T extends object>(name: string, fn: (user: StaffUser) => Promise<CatalogActionResult<T>>): Promise<CatalogActionResult<T>> {
  return runAdminAction(async () => {
    const user = await requireAdminAction();
    try {
      return await fn(user);
    } catch (error) {
      if (error instanceof catalog.CatalogError) {
        return { ok: false, error: error.code, fieldErrors: error.fieldErrors, reason: error.reason, usage: error.usage };
      }
      // Access errors are mapped by runAdminAction; Next.js control flow passes through.
      if (error instanceof AdminAccessError || isNextSignal(error)) throw error;
      console.error(`[admin/catalog] ${name} failed`, error);
      return { ok: false, error: "unknown" };
    }
  });
}

function parse<S extends z.ZodType>(schema: S, input: unknown): { ok: true; data: z.output<S> } | CatalogActionFailure {
  const parsed = parseAdminInput(schema, input);
  return parsed.ok ? parsed : { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
}

const byId = z.object({ id: idSchema });

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export async function loadCategoryEditor(input: unknown): Promise<CatalogActionResult<{ data: CategoryEditorData }>> {
  return run("loadCategoryEditor", async (user) => {
    const parsed = parse(byId, input);
    if (!parsed.ok) return parsed;
    return { ok: true, data: await catalog.getCategoryEditor(user, parsed.data.id) };
  });
}

const saveMeta = z.object({ id: idSchema.nullable(), updatedAt: z.string().max(40).nullable().optional(), values: z.unknown() });

export async function saveCategoryAction(input: unknown): Promise<CatalogActionResult<{ id: number; created: boolean }>> {
  return run("saveCategory", async (user) => {
    const meta = parse(saveMeta, input);
    if (!meta.ok) return meta;
    const values = parse(categoryFormSchema, meta.data.values);
    if (!values.ok) return values;
    const result = await catalog.saveCategory(user, { id: meta.data.id, updatedAt: meta.data.updatedAt ?? null, values: values.data });
    await revalidateStorefront({ categories: [result.id] });
    return { ok: true, ...result };
  });
}

const moveSchema = z.object({ id: idSchema, parentId: idSchema.nullable(), position: z.number().int().min(0).max(100_000) });

export async function moveCategoryAction(input: unknown): Promise<CatalogActionResult<{ changed: boolean }>> {
  return run("moveCategory", async (user) => {
    const parsed = parse(moveSchema, input);
    if (!parsed.ok) return parsed;
    const result = await catalog.moveCategory(user, parsed.data);
    if (result.changed) await revalidateStorefront({ categories: [parsed.data.id] });
    return { ok: true, ...result };
  });
}

export async function setCategoryActiveAction(input: unknown): Promise<CatalogActionResult> {
  return run("setCategoryActive", async (user) => {
    const parsed = parse(z.object({ id: idSchema, isActive: z.boolean() }), input);
    if (!parsed.ok) return parsed;
    await catalog.setCategoryActive(user, parsed.data);
    await revalidateStorefront({ categories: [parsed.data.id] });
    return { ok: true };
  });
}

export async function deleteCategoryAction(input: unknown): Promise<CatalogActionResult> {
  return run("deleteCategory", async (user) => {
    const parsed = parse(byId, input);
    if (!parsed.ok) return parsed;
    // Resolve the chain while the category (and its slugs) still exist.
    const revalidate = await planStorefrontRevalidation({ categories: [parsed.data.id] });
    await catalog.deleteCategory(user, parsed.data.id);
    revalidate();
    return { ok: true };
  });
}

/**
 * Uploads a category or brand image (same contract as uploadImage in
 * src/actions/admin/uploads.ts, limited to these kinds and ADMIN only — the guard runs
 * before the body is parsed). The URL is attached by setCategoryImageAction /
 * setBrandLogoAction. (Client components cannot import uploads.ts: its type re-export
 * breaks the "use server" transform in Next 15.5 / Turbopack.)
 */
export async function uploadCatalogImageAction(formData: FormData): Promise<UploadImageResult> {
  return runAdminAction(async (): Promise<UploadImageResult> => {
    const user = await requireAdminAction();
    const input = parseUploadFormData(formData);
    if (!input || (input.kind !== "category" && input.kind !== "brand")) return { ok: false, error: "validation" };
    const result = await uploadImageAs(user, input);
    if (result.ok) {
      await writeAdminLog(prisma, user, { action: `${input.kind}.upload`, entity: input.kind, entityId: input.entityId, before: null, after: { url: result.url } });
    }
    return result;
  });
}

export async function setCategoryImageAction(input: unknown): Promise<CatalogActionResult<{ imageUrl: string | null; thumbUrl: string | null }>> {
  return run("setCategoryImage", async (user) => {
    const parsed = parse(z.object({ id: idSchema, url: urlSchema }), input);
    if (!parsed.ok) return parsed;
    const result = await catalog.setCategoryImage(user, parsed.data);
    await revalidateStorefront({ categories: [parsed.data.id] });
    return { ok: true, ...result };
  });
}

// ---------------------------------------------------------------------------
// Brands
// ---------------------------------------------------------------------------

export async function loadBrandEditor(input: unknown): Promise<CatalogActionResult<{ data: BrandEditorData }>> {
  return run("loadBrandEditor", async (user) => {
    const parsed = parse(byId, input);
    if (!parsed.ok) return parsed;
    return { ok: true, data: await catalog.getBrandEditor(user, parsed.data.id) };
  });
}

export async function saveBrandAction(input: unknown): Promise<CatalogActionResult<{ id: number; created: boolean }>> {
  return run("saveBrand", async (user) => {
    const meta = parse(saveMeta, input);
    if (!meta.ok) return meta;
    const values = parse(brandFormSchema, meta.data.values);
    if (!values.ok) return values;
    const result = await catalog.saveBrand(user, { id: meta.data.id, values: values.data });
    await revalidateStorefront({ brands: [result.id] });
    return { ok: true, ...result };
  });
}

export async function deleteBrandAction(input: unknown): Promise<CatalogActionResult> {
  return run("deleteBrand", async (user) => {
    const parsed = parse(byId, input);
    if (!parsed.ok) return parsed;
    // Resolve the brand pages while the slug still exists.
    const revalidate = await planStorefrontRevalidation({ brands: [parsed.data.id] });
    await catalog.deleteBrand(user, parsed.data.id);
    revalidate();
    return { ok: true };
  });
}

export async function setBrandLogoAction(input: unknown): Promise<CatalogActionResult<{ logoUrl: string | null; thumbUrl: string | null }>> {
  return run("setBrandLogo", async (user) => {
    const parsed = parse(z.object({ id: idSchema, url: urlSchema }), input);
    if (!parsed.ok) return parsed;
    const result = await catalog.setBrandLogo(user, parsed.data);
    await revalidateStorefront({ brands: [parsed.data.id] });
    return { ok: true, ...result };
  });
}

export async function checkBrandSlugAction(input: unknown): Promise<CatalogActionResult<{ slug: string; valid: boolean; available: boolean; suggestion: string }>> {
  return run("checkBrandSlug", async (user) => {
    const parsed = parse(z.object({ slug: z.string().max(500), excludeId: idSchema.nullable().optional() }), input);
    if (!parsed.ok) return parsed;
    return { ok: true, ...(await catalog.checkBrandSlug(user, { slug: parsed.data.slug, excludeId: parsed.data.excludeId ?? null })) };
  });
}

// ---------------------------------------------------------------------------
// Attributes and values
// ---------------------------------------------------------------------------

export async function loadAttributeEditor(input: unknown): Promise<CatalogActionResult<{ data: AttributeEditorData }>> {
  return run("loadAttributeEditor", async (user) => {
    const parsed = parse(z.object({ id: idSchema, locale: localeSchema }), input);
    if (!parsed.ok) return parsed;
    return { ok: true, data: await catalog.getAttributeEditor(user, parsed.data.id, parsed.data.locale) };
  });
}

export async function saveAttributeAction(input: unknown): Promise<CatalogActionResult<{ id: number; created: boolean }>> {
  return run("saveAttribute", async (user) => {
    const meta = parse(saveMeta, input);
    if (!meta.ok) return meta;
    const values = parse(attributeFormSchema, meta.data.values);
    if (!values.ok) return values;
    const result = await catalog.saveAttribute(user, { id: meta.data.id, values: values.data });
    await revalidateStorefront({ attributes: true });
    return { ok: true, ...result };
  });
}

export async function deleteAttributeAction(input: unknown): Promise<CatalogActionResult> {
  return run("deleteAttribute", async (user) => {
    const parsed = parse(byId, input);
    if (!parsed.ok) return parsed;
    await catalog.deleteAttribute(user, parsed.data.id);
    await revalidateStorefront({ attributes: true });
    return { ok: true };
  });
}

const valueMeta = z.object({ attributeId: idSchema, id: idSchema.nullable(), locale: localeSchema, values: z.unknown() });

/** Creates / updates a value; returns the attribute's refreshed value list. */
export async function saveAttributeValueAction(input: unknown): Promise<CatalogActionResult<{ id: number; created: boolean; values: AttributeValueRow[] }>> {
  return run("saveAttributeValue", async (user) => {
    const meta = parse(valueMeta, input);
    if (!meta.ok) return meta;
    // The colour rule needs the attribute type; the library enforces it, the base schema the rest.
    const values = parse(attributeValueFormSchema(false), meta.data.values);
    if (!values.ok) return values;
    const result = await catalog.saveAttributeValue(user, { attributeId: meta.data.attributeId, id: meta.data.id, values: values.data });
    await revalidateStorefront({ attributes: true });
    return { ok: true, ...result, values: await catalog.getAttributeValueRows(user, meta.data.attributeId, meta.data.locale) };
  });
}

export async function deleteAttributeValueAction(input: unknown): Promise<CatalogActionResult<{ values: AttributeValueRow[] }>> {
  return run("deleteAttributeValue", async (user) => {
    const parsed = parse(z.object({ id: idSchema, locale: localeSchema }), input);
    if (!parsed.ok) return parsed;
    const { attributeId } = await catalog.deleteAttributeValue(user, parsed.data.id);
    await revalidateStorefront({ attributes: true });
    return { ok: true, values: await catalog.getAttributeValueRows(user, attributeId, parsed.data.locale) };
  });
}

export async function reorderAttributeValuesAction(input: unknown): Promise<CatalogActionResult<{ values: AttributeValueRow[] }>> {
  return run("reorderAttributeValues", async (user) => {
    const parsed = parse(z.object({ attributeId: idSchema, ids: z.array(idSchema).min(1).max(1000), locale: localeSchema }), input);
    if (!parsed.ok) return parsed;
    await catalog.reorderAttributeValues(user, { attributeId: parsed.data.attributeId, ids: parsed.data.ids });
    await revalidateStorefront({ attributes: true });
    return { ok: true, values: await catalog.getAttributeValueRows(user, parsed.data.attributeId, parsed.data.locale) };
  });
}
