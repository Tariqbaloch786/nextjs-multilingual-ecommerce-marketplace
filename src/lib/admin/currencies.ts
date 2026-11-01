/**
 * Display currencies for the admin Settings page (server only, ADMIN only — every
 * function refuses sellers with AdminAccessError("forbidden") behind the page /
 * action guards).
 *
 *   getCurrencySettings(user)                → every currency (+ the locales using it), the mapping, the USD delivery settings
 *   saveCurrency(user, originalCode, values) → create (originalCode null) or update; the code itself never changes
 *   deleteCurrency(user, code)               → refused for USD and for currencies a locale is mapped to
 *   saveLocaleCurrencies(user, mapping)      → locale → currency for every storefront locale
 *
 * Every write runs in one transaction with its AdminLog entry (entity "currency" with
 * the code; the mapping is entity "settings", entityId "localeCurrency"). Callers
 * revalidate with revalidateStorefront({ currency: true }) after the commit.
 *
 * USD is the base currency: rate 1, no delivery overrides (the delivery settings ARE
 * its pricing), never deleted. A locale without a LocaleCurrency row shows USD; saving
 * the mapping writes a row for every locale (creating the USD row when it is missing).
 */
import { Prisma } from "@prisma/client";
import { DEFAULT_CURRENCY, LOCALE_CODES, type LocaleCode } from "@/config/site";
import { AdminAccessError, isAdmin, type StaffUser } from "@/lib/admin/access";
import type { AdminFieldErrors } from "@/lib/admin/action-result";
import { changedFields, hasChanges, writeAdminLog } from "@/lib/admin/audit";
import { loadCurrencyData, type CurrencyRow } from "@/lib/currency";
import { fromDbLocale, toDbLocale } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";
import { loadStoreSettings } from "@/lib/settings";
import { formError } from "@/components/admin/form/schema";
import { currencyError, type CurrencyFormOutput, type LocaleCurrencyFormOutput } from "@/lib/validation/settings";

function assertAdmin(user: StaffUser, what: string): void {
  if (!isAdmin(user)) throw new AdminAccessError("forbidden", `seller account ${user.id} tried to ${what}`);
}

export interface AdminCurrencyRow extends CurrencyRow {
  /** Storefront locales mapped to this currency (switcher order). */
  locales: LocaleCode[];
  /** True for the base currency (USD). */
  isBase: boolean;
}

export interface CurrencySettingsData {
  /** USD first, then by code. The base row is listed even when the table has none yet. */
  currencies: AdminCurrencyRow[];
  /** Every locale → its currency code (USD where no row exists). */
  mapping: Record<LocaleCode, string>;
  /** The USD delivery settings the overrides default to (converted at the rate). */
  base: { deliveryFee: number; freeDeliveryThreshold: number };
}

/** Uncached: the Settings page must start from what is stored right now. */
export async function getCurrencySettings(user: StaffUser): Promise<CurrencySettingsData> {
  assertAdmin(user, "read the currencies");
  const [data, settings] = await Promise.all([loadCurrencyData(), loadStoreSettings()]);
  const mapping = Object.fromEntries(LOCALE_CODES.map((code) => [code, data.mapping[code] ?? DEFAULT_CURRENCY])) as Record<LocaleCode, string>;
  const rows: CurrencyRow[] = data.currencies.some((row) => row.code === DEFAULT_CURRENCY)
    ? data.currencies
    : [{ code: DEFAULT_CURRENCY, symbolPosition: "auto", rate: 1, deliveryFee: null, freeDeliveryThreshold: null, updatedAt: "" }, ...data.currencies];
  const currencies = rows
    .map((row) => ({ ...row, isBase: row.code === DEFAULT_CURRENCY, locales: LOCALE_CODES.filter((code) => mapping[code] === row.code) }))
    .sort((a, b) => (a.isBase === b.isBase ? a.code.localeCompare(b.code) : a.isBase ? -1 : 1));
  return { currencies, mapping, base: { deliveryFee: settings.deliveryFee, freeDeliveryThreshold: settings.freeDeliveryThreshold } };
}

export type SaveCurrencyResult =
  | { ok: true; code: string; created: boolean; changed: boolean }
  | { ok: false; error: "validation" | "conflict"; fieldErrors: AdminFieldErrors };

const auditShape = (row: { symbolPosition: string; rate: Prisma.Decimal | number; deliveryFee: Prisma.Decimal | number | null; freeDeliveryThreshold: Prisma.Decimal | number | null }) => ({
  symbolPosition: row.symbolPosition,
  rate: Number(row.rate),
  deliveryFee: row.deliveryFee === null ? null : Number(row.deliveryFee),
  freeDeliveryThreshold: row.freeDeliveryThreshold === null ? null : Number(row.freeDeliveryThreshold),
});

const isUniqueViolation = (error: unknown): boolean => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/**
 * Creates (`originalCode` null) or updates a currency. The code is the primary key
 * and cannot be renamed (`immutableCode`); an existing code on create is a conflict.
 * Throws AdminAccessError("not_found") when the currency to update does not exist.
 */
export async function saveCurrency(user: StaffUser, originalCode: string | null, values: CurrencyFormOutput): Promise<SaveCurrencyResult> {
  assertAdmin(user, "change a currency");
  if (originalCode !== null && originalCode !== values.code) {
    return { ok: false, error: "validation", fieldErrors: { code: currencyError("immutableCode") } };
  }
  const isBase = values.code === DEFAULT_CURRENCY;
  const data = {
    symbolPosition: values.symbolPosition,
    rate: new Prisma.Decimal(isBase ? 1 : values.rate),
    deliveryFee: isBase || values.deliveryFee === null ? null : new Prisma.Decimal(values.deliveryFee),
    freeDeliveryThreshold: isBase || values.freeDeliveryThreshold === null ? null : new Prisma.Decimal(values.freeDeliveryThreshold),
  };
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.currency.findUnique({ where: { code: values.code } });
      if (originalCode === null) {
        // The base row may be missing on a fresh database: "creating" USD then just stores it.
        if (existing) return { ok: false as const, error: "conflict" as const, fieldErrors: { code: currencyError("taken") } };
        await tx.currency.create({ data: { code: values.code, ...data } });
        await writeAdminLog(tx, user, { action: "currency.create", entity: "currency", entityId: values.code, before: null, after: auditShape(data) });
        return { ok: true as const, code: values.code, created: true, changed: true };
      }
      if (!existing) {
        if (!isBase) throw new AdminAccessError("not_found", `currency ${values.code} does not exist`);
        await tx.currency.create({ data: { code: values.code, ...data } });
        await writeAdminLog(tx, user, { action: "currency.create", entity: "currency", entityId: values.code, before: null, after: auditShape(data) });
        return { ok: true as const, code: values.code, created: true, changed: true };
      }
      const diff = changedFields(auditShape(existing), auditShape(data));
      if (!hasChanges(diff)) return { ok: true as const, code: values.code, created: false, changed: false };
      await tx.currency.update({ where: { code: values.code }, data });
      await writeAdminLog(tx, user, { action: "currency.update", entity: "currency", entityId: values.code, ...diff });
      return { ok: true as const, code: values.code, created: false, changed: true };
    });
  } catch (error) {
    // Two admins created the same code at once.
    if (isUniqueViolation(error)) return { ok: false, error: "conflict", fieldErrors: { code: currencyError("taken") } };
    throw error;
  }
}

export type DeleteCurrencyResult =
  | { ok: true }
  | { ok: false; error: "in_use"; locales: LocaleCode[] }
  | { ok: false; error: "invalid_state"; reason: "base_currency" };

const isForeignKeyViolation = (error: unknown): boolean => error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2003" || error.code === "P2014");

/**
 * Deletes a currency no locale is mapped to. USD is refused (invalid_state,
 * "base_currency"), a mapped currency with in_use + the locales. Historical orders
 * keep their own currency snapshot, so they are not affected. Throws
 * AdminAccessError("not_found") when the code does not exist.
 */
export async function deleteCurrency(user: StaffUser, code: string): Promise<DeleteCurrencyResult> {
  assertAdmin(user, "delete a currency");
  if (code === DEFAULT_CURRENCY) return { ok: false, error: "invalid_state", reason: "base_currency" };
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.currency.findUnique({ where: { code }, include: { locales: { select: { locale: true } } } });
      if (!existing) throw new AdminAccessError("not_found", `currency ${code} does not exist`);
      if (existing.locales.length > 0) {
        const mapped = new Set(existing.locales.map((row) => fromDbLocale(row.locale)));
        return { ok: false as const, error: "in_use" as const, locales: LOCALE_CODES.filter((locale) => mapped.has(locale)) };
      }
      // ON DELETE RESTRICT: a mapping saved meanwhile makes this fail (caught below).
      await tx.currency.delete({ where: { code } });
      await writeAdminLog(tx, user, { action: "currency.delete", entity: "currency", entityId: code, before: auditShape(existing), after: null });
      return { ok: true as const };
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      const rows = await prisma.localeCurrency.findMany({ where: { currencyCode: code }, select: { locale: true } });
      const mapped = new Set(rows.map((row) => fromDbLocale(row.locale)));
      return { ok: false, error: "in_use", locales: LOCALE_CODES.filter((locale) => mapped.has(locale)) };
    }
    throw error;
  }
}

export type SaveLocaleCurrenciesResult =
  | { ok: true; changed: LocaleCode[] }
  | { ok: false; error: "validation"; fieldErrors: AdminFieldErrors };

/**
 * Stores the currency of every storefront locale. Every code must exist (USD is
 * created on the fly when its row is missing); unknown codes are field errors on
 * `mapping.<locale>`. Writes only the locales that changed and one AdminLog entry
 * (entity "settings", entityId "localeCurrency", before / after keyed by locale).
 */
export async function saveLocaleCurrencies(user: StaffUser, values: LocaleCurrencyFormOutput): Promise<SaveLocaleCurrenciesResult> {
  assertAdmin(user, "change the language currencies");
  const unknownErrors = (known: Set<string>): AdminFieldErrors => {
    const errors: AdminFieldErrors = {};
    for (const locale of LOCALE_CODES) {
      const code = values.mapping[locale];
      if (code !== DEFAULT_CURRENCY && !known.has(code)) errors[`mapping.${locale}`] = currencyError("unknownCurrency", { code });
    }
    return errors;
  };
  try {
    return await prisma.$transaction(async (tx) => {
      const codes = [...new Set(Object.values(values.mapping))];
      const existing = await tx.currency.findMany({ where: { code: { in: codes } }, select: { code: true } });
      const known = new Set(existing.map((row) => row.code));
      const fieldErrors = unknownErrors(known);
      if (Object.keys(fieldErrors).length > 0) return { ok: false as const, error: "validation" as const, fieldErrors };
      if (codes.includes(DEFAULT_CURRENCY) && !known.has(DEFAULT_CURRENCY)) {
        await tx.currency.create({ data: { code: DEFAULT_CURRENCY, rate: new Prisma.Decimal(1) } });
      }

      const rows = await tx.localeCurrency.findMany({ select: { locale: true, currencyCode: true } });
      const current = new Map(rows.map((row) => [fromDbLocale(row.locale), row.currencyCode]));
      const before: Record<string, string> = {};
      const after: Record<string, string> = {};
      const changed: LocaleCode[] = [];
      for (const locale of LOCALE_CODES) {
        const next = values.mapping[locale];
        const stored = current.get(locale);
        if (stored === next) continue;
        await tx.localeCurrency.upsert({ where: { locale: toDbLocale(locale) }, create: { locale: toDbLocale(locale), currencyCode: next }, update: { currencyCode: next } });
        // A missing row meant USD on the storefront; only a real change is logged.
        if ((stored ?? DEFAULT_CURRENCY) !== next) {
          before[locale] = stored ?? DEFAULT_CURRENCY;
          after[locale] = next;
          changed.push(locale);
        }
      }
      if (changed.length > 0) {
        await writeAdminLog(tx, user, { action: "settings.update", entity: "settings", entityId: "localeCurrency", before, after });
      }
      return { ok: true as const, changed };
    });
  } catch (error) {
    // A currency was deleted between the check and the write.
    if (isForeignKeyViolation(error)) {
      const existing = await prisma.currency.findMany({ select: { code: true } });
      const fieldErrors = unknownErrors(new Set(existing.map((row) => row.code)));
      return { ok: false, error: "validation", fieldErrors: Object.keys(fieldErrors).length > 0 ? fieldErrors : { root: formError("invalid") } };
    }
    throw error;
  }
}
