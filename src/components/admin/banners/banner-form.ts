/**
 * Banner editor contract — ISOMORPHIC (no "use client"): the drawer form and
 * the saveBanner action parse the same schema.
 *
 *   values = { id, position, isActive, startsAt, endsAt, link, translations: { en: { title, subtitle, imageUrl }, … } }
 *
 * Link → Banner.linkUrl:
 *   none     → null (the slide links to the home page)
 *   category → "/c/{id}"  (the storefront redirects to the localized slug)
 *   product  → "/p/{id}"  (redirects to the product's slug)
 *   url      → a relative storefront path WITHOUT the locale prefix ("/search?q=dress"),
 *              or an absolute https:// URL
 * Relative links go through next-intl's <Link>, which adds the shopper's locale.
 *
 * Translation rows (the save rule of every admin translation editor): per locale,
 * all fields empty → no row (English is required); otherwise the title is
 * required and — once the banner exists — the image too. A new banner is saved
 * without images (uploads need the banner id); its rows keep imageUrl "" until
 * an image is uploaded, and the storefront skips rows without an image.
 */
import { z } from "zod";
import { endAfterStart, formError, optionalDateTimeField, optionalIdField } from "@/components/admin/form/schema";
import { DEFAULT_LOCALE, LOCALE_CODES, type LocaleCode } from "@/config/site";

export const BANNER_POSITIONS = ["hero", "strip", "sidebar"] as const;
export type BannerPositionCode = (typeof BANNER_POSITIONS)[number];

export const BANNER_LINK_KINDS = ["none", "category", "product", "url"] as const;
export type BannerLinkKind = (typeof BANNER_LINK_KINDS)[number];

/** Column limits (BannerTranslation.title/subtitle VARCHAR(191), imageUrl and Banner.linkUrl VARCHAR(500)). */
export const BANNER_TITLE_MAX = 191;
export const BANNER_SUBTITLE_MAX = 191;
export const BANNER_IMAGE_URL_MAX = 500;
export const BANNER_LINK_MAX = 500;

/** Error keys of this area ("key" or "key|{json}", rendered by <FieldError>). */
export const BANNER_ERRORS = {
  linkUrl: "admin.banners.errors.linkUrl",
  localePrefix: "admin.banners.errors.localePrefix",
  linkTarget: "admin.banners.errors.linkTarget",
  imageRequired: "admin.banners.errors.imageRequired",
  imageInvalid: "admin.banners.errors.imageInvalid",
  englishRequired: "admin.banners.errors.englishRequired",
} as const;

const text = (max: number) =>
  z
    .string({ error: formError("invalid") })
    .trim()
    .max(max, formError("tooLong", { max }))
    .optional()
    .default("");

export const bannerTranslationSchema = z.object({
  title: text(BANNER_TITLE_MAX),
  subtitle: text(BANNER_SUBTITLE_MAX),
  imageUrl: text(BANNER_IMAGE_URL_MAX),
});
export type BannerTranslationValues = z.output<typeof bannerTranslationSchema>;

export const bannerLinkSchema = z.object({
  kind: z.enum(BANNER_LINK_KINDS, { error: formError("option") }),
  categoryId: optionalIdField(),
  productId: optionalIdField(),
  url: text(BANNER_LINK_MAX),
});
export type BannerLinkValues = z.output<typeof bannerLinkSchema>;

const LOCALE_PREFIX = new RegExp(`^/(?:${LOCALE_CODES.map((code) => code.replace("-", "\\-")).join("|")})(?:/|\\?|#|$)`, "i");

/** Why a custom link is not accepted (an i18n key), or null when it is fine. */
export function customLinkError(url: string): string | null {
  const value = url.trim();
  if (value === "") return formError("required");
  if (/[\s\\<>"'`]/.test(value)) return BANNER_ERRORS.linkUrl;
  if (value.startsWith("/")) {
    if (value.startsWith("//")) return BANNER_ERRORS.linkUrl;
    if (LOCALE_PREFIX.test(value)) return BANNER_ERRORS.localePrefix;
    return null;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && parsed.hostname !== "" ? null : BANNER_ERRORS.linkUrl;
  } catch {
    return BANNER_ERRORS.linkUrl;
  }
}

/** Stored Banner.linkUrl for the editor's link values (assumes they passed the schema). */
export function buildLinkUrl(link: BannerLinkValues): string | null {
  switch (link.kind) {
    case "category":
      return link.categoryId ? `/c/${link.categoryId}` : null;
    case "product":
      return link.productId ? `/p/${link.productId}` : null;
    case "url":
      return link.url.trim() || null;
    default:
      return null;
  }
}

/** Editor link values for a stored Banner.linkUrl. */
export function parseLinkUrl(linkUrl: string | null | undefined): BannerLinkValues {
  const value = (linkUrl ?? "").trim();
  const empty: BannerLinkValues = { kind: "none", categoryId: null, productId: null, url: "" };
  if (value === "") return empty;
  const category = /^\/c\/(\d{1,10})$/.exec(value);
  if (category) return { ...empty, kind: "category", categoryId: Number(category[1]) };
  const product = /^\/p\/(\d{1,10})$/.exec(value);
  if (product) return { ...empty, kind: "product", productId: Number(product[1]) };
  return { ...empty, kind: "url", url: value };
}

const translationsShape = Object.fromEntries(LOCALE_CODES.map((code) => [code, bannerTranslationSchema])) as Record<LocaleCode, typeof bannerTranslationSchema>;

const isFilled = (values: BannerTranslationValues | undefined): boolean =>
  Boolean(values && (values.title !== "" || values.subtitle !== "" || values.imageUrl !== ""));

export const bannerFormSchema = z
  .object({
    /** null for a new banner. */
    id: optionalIdField(),
    position: z.enum(BANNER_POSITIONS, { error: formError("option") }),
    isActive: z.boolean({ error: formError("invalid") }),
    startsAt: optionalDateTimeField(),
    endsAt: optionalDateTimeField(),
    link: bannerLinkSchema,
    translations: z.object(translationsShape),
  })
  .superRefine((value, ctx) => {
    endAfterStart("startsAt", "endsAt")(value, ctx);

    const { link } = value;
    if (link.kind === "category" && !link.categoryId) ctx.addIssue({ code: "custom", path: ["link", "categoryId"], message: formError("required") });
    if (link.kind === "product" && !link.productId) ctx.addIssue({ code: "custom", path: ["link", "productId"], message: formError("required") });
    if (link.kind === "url") {
      const error = customLinkError(link.url);
      if (error) ctx.addIssue({ code: "custom", path: ["link", "url"], message: error });
    }

    const saved = value.id !== null;
    for (const locale of LOCALE_CODES) {
      const row = value.translations[locale];
      if (!isFilled(row)) {
        if (locale === DEFAULT_LOCALE) ctx.addIssue({ code: "custom", path: ["translations", locale, "title"], message: BANNER_ERRORS.englishRequired });
        continue;
      }
      if (row.title === "") ctx.addIssue({ code: "custom", path: ["translations", locale, "title"], message: formError("required") });
      // Before the first save there is no banner id to upload to, so images come after creating it.
      if (saved && row.imageUrl === "") ctx.addIssue({ code: "custom", path: ["translations", locale, "imageUrl"], message: BANNER_ERRORS.imageRequired });
    }
  });

export type BannerFormInput = z.input<typeof bannerFormSchema>;
export type BannerFormValues = z.output<typeof bannerFormSchema>;

/** Locales whose fields have errors (red marker on the tabs). */
export function localesWithErrors(errors: { translations?: Partial<Record<LocaleCode, unknown>> } | undefined): LocaleCode[] {
  const byLocale = errors?.translations;
  if (!byLocale) return [];
  return LOCALE_CODES.filter((code) => byLocale[code] !== undefined);
}

// ---------------------------------------------------------------------------
// Schedule status (same rule as the storefront's getBanners)
// ---------------------------------------------------------------------------

export const BANNER_STATUSES = ["live", "scheduled", "expired", "inactive"] as const;
export type BannerStatus = (typeof BANNER_STATUSES)[number];

/**
 * inactive (switched off) → scheduled (starts later) → expired (ended) → live.
 * The storefront shows a banner while isActive and startsAt ≤ now ≤ endsAt.
 */
export function bannerStatus(banner: { isActive: boolean; startsAt: string | null; endsAt: string | null }, now: number = Date.now()): BannerStatus {
  if (!banner.isActive) return "inactive";
  if (banner.startsAt && Date.parse(banner.startsAt) > now) return "scheduled";
  if (banner.endsAt && Date.parse(banner.endsAt) < now) return "expired";
  return "live";
}
