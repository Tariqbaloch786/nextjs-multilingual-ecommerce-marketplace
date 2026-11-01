"use server";

/**
 * Admin banner actions (ADMIN only; Zod-parsed input; typed results).
 *
 *   saveBanner({ values, version, locale? })  → { ok, id, created, banner }   create (values.id null) or update
 *   deleteBanner({ id })                      → { ok }
 *   reorderBanners({ position, ids })         → { ok }   ids = every banner of the position, in the new order
 *   setBannerActive({ id, isActive })         → { ok }
 *   loadBanner({ id, locale? })               → { ok, banner }   fresh editor data (after translating / reviewing)
 *   uploadBannerImage(FormData)               → { ok, url, thumbUrl, width, height }   kind must be "banner"
 *   searchBannerProducts({ q, locale? })      → { ok, products }  link picker
 *
 * `locale` is the admin UI locale (names of linked categories and products).
 * Sellers get `forbidden` before anything is looked up. Every write is audited in
 * src/lib/admin/banners.ts (uploads here, as banner.upload) and revalidates the banner
 * pages: the ISR home page (hero / strip) and the category pages (sidebar).
 */
import { z } from "zod";
import { BANNER_POSITIONS, bannerFormSchema } from "@/components/admin/banners/banner-form";
import { parseAdminInput } from "@/components/admin/form/schema";
import { DEFAULT_LOCALE, LOCALE_CODES } from "@/config/site";
import { requireAdminAction, runAdminAction, type AdminActionResult } from "@/lib/admin/access";
import { writeAdminLog } from "@/lib/admin/audit";
import {
  deleteBannerAs,
  getAdminBanner,
  reorderBannersAs,
  saveBannerAs,
  searchLinkProducts,
  setBannerActiveAs,
  type AdminBannerDto,
  type BannerLinkProduct,
} from "@/lib/admin/banners";
import { revalidateStorefront } from "@/lib/admin/revalidate";
import { prisma } from "@/lib/prisma";
import { parseUploadFormData, uploadImageAs, type UploadImageResult } from "@/lib/storage/upload-image";

const idSchema = z.number().int().min(1).max(2_147_483_647);
const MAX_BANNERS_PER_POSITION = 200;

/** Admin UI locale (names of linked categories / products); English when omitted. */
const localeSchema = z.enum(LOCALE_CODES).optional().default(DEFAULT_LOCALE);

const saveSchema = z.object({
  values: z.unknown(),
  locale: localeSchema,
  /** Version of the banner the editor loaded (required for updates). */
  version: z.string().max(64).nullable().optional(),
});

/** Creates or updates a banner with its translations (see saveBannerAs). */
export async function saveBanner(input: unknown): Promise<AdminActionResult<{ id: number; created: boolean; banner: AdminBannerDto }>> {
  return runAdminAction(async (): Promise<AdminActionResult<{ id: number; created: boolean; banner: AdminBannerDto }>> => {
    const user = await requireAdminAction();
    const envelope = saveSchema.safeParse(input);
    if (!envelope.success) return { ok: false, error: "validation", fieldErrors: {} };
    const parsed = parseAdminInput(bannerFormSchema, envelope.data.values);
    if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
    const result = await saveBannerAs(user, envelope.data.locale, parsed.data, envelope.data.version ?? null);
    if (!result.ok) return result;
    await revalidateStorefront({ banners: true });
    return result;
  });
}

const idInput = z.object({ id: idSchema });
const loadSchema = z.object({ id: idSchema, locale: localeSchema });

/** Deletes a banner and its uploaded images. */
export async function deleteBanner(input: unknown): Promise<AdminActionResult> {
  return runAdminAction(async (): Promise<AdminActionResult> => {
    const user = await requireAdminAction();
    const parsed = idInput.safeParse(input);
    if (!parsed.success) return { ok: false, error: "not_found" };
    const result = await deleteBannerAs(user, parsed.data.id);
    if (result.ok) await revalidateStorefront({ banners: true });
    return result;
  });
}

const reorderSchema = z.object({
  position: z.enum(BANNER_POSITIONS),
  ids: z.array(idSchema).min(1).max(MAX_BANNERS_PER_POSITION),
});

/** Saves the order of one position's banners. */
export async function reorderBanners(input: unknown): Promise<AdminActionResult> {
  return runAdminAction(async (): Promise<AdminActionResult> => {
    const user = await requireAdminAction();
    const parsed = reorderSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "validation", fieldErrors: {} };
    const result = await reorderBannersAs(user, parsed.data.position, parsed.data.ids);
    if (result.ok) await revalidateStorefront({ banners: true });
    return result;
  });
}

const activeSchema = z.object({ id: idSchema, isActive: z.boolean() });

/** Switches a banner on or off from the list. */
export async function setBannerActive(input: unknown): Promise<AdminActionResult> {
  return runAdminAction(async (): Promise<AdminActionResult> => {
    const user = await requireAdminAction();
    const parsed = activeSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "validation", fieldErrors: {} };
    const result = await setBannerActiveAs(user, parsed.data.id, parsed.data.isActive);
    if (result.ok) await revalidateStorefront({ banners: true });
    return result;
  });
}

/** Fresh editor data of one banner (e.g. after "Translate from English" wrote rows). */
export async function loadBanner(input: unknown): Promise<AdminActionResult<{ banner: AdminBannerDto }>> {
  return runAdminAction(async (): Promise<AdminActionResult<{ banner: AdminBannerDto }>> => {
    const user = await requireAdminAction();
    const parsed = loadSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "not_found" };
    const banner = await getAdminBanner(user, parsed.data.locale, parsed.data.id);
    return banner ? { ok: true, banner } : { ok: false, error: "not_found" };
  });
}

/**
 * Banner image upload: FormData { kind: "banner", entityId, file } → the stored
 * URLs (F4's pipeline: decoded, re-encoded to WebP, main + thumbnail). Nothing
 * is attached yet; saveBanner stores the URL on a translation row. Same
 * contract as uploadImage in src/actions/admin/uploads.ts, limited to banners.
 */
export async function uploadBannerImage(formData: FormData): Promise<UploadImageResult> {
  return runAdminAction(async (): Promise<UploadImageResult> => {
    // Guard before touching the body.
    const user = await requireAdminAction();
    const input = parseUploadFormData(formData);
    if (!input || input.kind !== "banner") return { ok: false, error: "validation" };
    const result = await uploadImageAs(user, input);
    if (result.ok) await writeAdminLog(prisma, user, { action: "banner.upload", entity: "banner", entityId: input.entityId, before: null, after: { url: result.url } });
    return result;
  });
}

const searchSchema = z.object({ q: z.string().max(200), locale: localeSchema });

/** Product search for the banner link picker. */
export async function searchBannerProducts(input: unknown): Promise<AdminActionResult<{ products: BannerLinkProduct[] }>> {
  return runAdminAction(async (): Promise<AdminActionResult<{ products: BannerLinkProduct[] }>> => {
    const user = await requireAdminAction();
    const parsed = searchSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "validation", fieldErrors: {} };
    return { ok: true, products: await searchLinkProducts(user, parsed.data.locale, parsed.data.q) };
  });
}
