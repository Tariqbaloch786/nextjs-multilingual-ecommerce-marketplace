/**
 * Pickup point form schema (ISOMORPHIC: the editor drawer validates with it and
 * src/actions/admin/pickup-points.ts re-parses the same values on the server).
 *
 * Translations follow the Phase 6 save rule: for each locale all fields empty →
 * no row (English is required); partially filled → required-field errors on the
 * empty fields. Every field is required per the translation registry and limited
 * to the column length.
 */
import { z } from "zod";
import { encodeMessage, formError, optionalDecimalField, optionalText } from "@/components/admin/form/schema";
import { DEFAULT_LOCALE, LOCALE_CODES, type LocaleCode } from "@/config/site";
import { getEntityDef } from "@/lib/admin/translatable";

export const PICKUP_FIELDS = ["name", "address", "hours"] as const;
export type PickupField = (typeof PICKUP_FIELDS)[number];

const limitOf = (name: PickupField): number => getEntityDef("pickupPoint").fields.find((field) => field.name === name)?.maxLength ?? 191;

/** Column length of name / address / hours (the inputs' maxLength). */
export const PICKUP_FIELD_MAX = Math.min(...PICKUP_FIELDS.map(limitOf));

const translationSchema = z.object({
  name: optionalText({ max: limitOf("name") }),
  address: optionalText({ max: limitOf("address") }),
  hours: optionalText({ max: limitOf("hours") }),
});

const translationsShape = Object.fromEntries(LOCALE_CODES.map((code) => [code, translationSchema])) as Record<LocaleCode, typeof translationSchema>;

/** Coordinates: both or none, WGS 84 degrees with up to 6 decimals (≈ 10 cm). */
export const COORDINATE_DECIMALS = 6;

export const pickupPointFormSchema = z
  .object({
    isActive: z.boolean(),
    lat: optionalDecimalField({ min: -90, max: 90, decimals: COORDINATE_DECIMALS }),
    lng: optionalDecimalField({ min: -180, max: 180, decimals: COORDINATE_DECIMALS }),
    translations: z.object(translationsShape),
  })
  .superRefine((value, ctx) => {
    if ((value.lat === null) !== (value.lng === null)) {
      ctx.addIssue({ code: "custom", path: [value.lat === null ? "lat" : "lng"], message: encodeMessage("admin.pickupPoints.errors.coordinatesPair") });
    }
    for (const code of LOCALE_CODES) {
      const row = value.translations[code];
      const filled = PICKUP_FIELDS.filter((field) => row[field] !== null);
      if (filled.length === 0 && code !== DEFAULT_LOCALE) continue;
      for (const field of PICKUP_FIELDS) {
        if (row[field] === null) ctx.addIssue({ code: "custom", path: ["translations", code, field], message: formError("required") });
      }
    }
  });

export type PickupPointFormInput = z.input<typeof pickupPointFormSchema>;
export type PickupPointFormOutput = z.output<typeof pickupPointFormSchema>;

export type PickupTranslationValues = Record<PickupField, string | null>;

/** Empty form values for a new pickup point (active, no coordinates). */
export function emptyPickupPointValues(): PickupPointFormInput {
  const translations = Object.fromEntries(LOCALE_CODES.map((code) => [code, { name: "", address: "", hours: "" }])) as Record<LocaleCode, { name: string; address: string; hours: string }>;
  return { isActive: true, lat: null, lng: null, translations };
}
