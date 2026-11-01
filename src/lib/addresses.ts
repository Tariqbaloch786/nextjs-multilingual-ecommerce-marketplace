/**
 * Address book (server-side only).
 *
 * Invariants, enforced inside one transaction per mutation while holding a
 * row lock on the owner's `User` row (so concurrent requests for the same
 * user are serialised):
 *   - a user with at least one address has EXACTLY ONE default address;
 *   - the first address a user saves becomes the default;
 *   - deleting the default promotes the newest remaining address;
 *   - every read and write is scoped by `userId`: an id that belongs to
 *     someone else behaves exactly like an id that does not exist
 *     (`not_found`), so ids cannot be probed (no IDOR).
 *
 * Inputs are the OUTPUT of `addressInputSchema` (src/lib/validation/address.ts);
 * validate untrusted input there first (the server actions in
 * src/actions/addresses.ts do).
 */
import type { Address, Prisma } from "@prisma/client";
import type { AddressValues } from "@/lib/validation/address";
import { prisma } from "@/lib/prisma";

/** A saved address, safe to pass to client components. */
export interface AddressDto {
  id: number;
  fullName: string;
  /** E.164, e.g. "+15550100003". */
  phone: string;
  /** ISO 3166-1 alpha-2 (normally one of SUPPORTED_COUNTRIES). */
  country: string;
  city: string;
  street: string;
  building: string;
  apartment: string | null;
  postalCode: string;
  comment: string | null;
  isDefault: boolean;
}

/** Upper bound per user, so the address book cannot be used to fill the database. */
export const MAX_ADDRESSES_PER_USER = 20;

export type AddressMutationError = "not_found" | "limit_reached";

export type AddressResult = { ok: true; address: AddressDto } | { ok: false; error: AddressMutationError };

type Db = Prisma.TransactionClient;

export interface AddressWriteOptions {
  /** Make this address the default (the previous default loses the flag). */
  makeDefault?: boolean;
  /**
   * Run inside the caller's interactive transaction (e.g. saving the address
   * while placing an order). Without it the function opens its own.
   */
  db?: Db;
}

const ORDER: Prisma.AddressOrderByWithRelationInput[] = [{ isDefault: "desc" }, { createdAt: "desc" }, { id: "desc" }];
const NEWEST_FIRST: Prisma.AddressOrderByWithRelationInput[] = [{ createdAt: "desc" }, { id: "desc" }];

function toDto(row: Address): AddressDto {
  return {
    id: row.id,
    fullName: row.fullName,
    phone: row.phone,
    country: row.country,
    city: row.city,
    street: row.street,
    building: row.building,
    apartment: row.apartment,
    postalCode: row.postalCode,
    comment: row.comment,
    isDefault: row.isDefault,
  };
}

function toData(values: AddressValues) {
  return {
    fullName: values.fullName,
    phone: values.phone,
    country: values.country,
    city: values.city,
    street: values.street,
    building: values.building,
    apartment: values.apartment ?? null,
    postalCode: values.postalCode,
    comment: values.comment ?? null,
  };
}

/** Runs `work` in the given transaction, or in a new one. */
function inTransaction<T>(db: Db | undefined, work: (tx: Db) => Promise<T>): Promise<T> {
  return db ? work(db) : prisma.$transaction(work);
}

/**
 * Locks the user's row until the transaction ends (serialises address
 * mutations per user). Returns false when the user does not exist.
 */
async function lockUser(tx: Db, userId: number): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
  return rows.length > 0;
}

/**
 * Makes `preferredId` the only default, or — without one — repairs the
 * invariant: keeps the newest existing default, or promotes the newest
 * address when there is none. No-op for a user without addresses.
 */
async function settleDefault(tx: Db, userId: number, preferredId?: number): Promise<void> {
  let keepId = preferredId;
  if (keepId === undefined) {
    const current = await tx.address.findFirst({ where: { userId, isDefault: true }, orderBy: NEWEST_FIRST, select: { id: true } });
    const fallback = current ?? (await tx.address.findFirst({ where: { userId }, orderBy: NEWEST_FIRST, select: { id: true } }));
    if (!fallback) return;
    keepId = fallback.id;
  }
  await tx.address.updateMany({ where: { userId, isDefault: true, id: { not: keepId } }, data: { isDefault: false } });
  await tx.address.updateMany({ where: { userId, id: keepId, isDefault: false }, data: { isDefault: true } });
}

/** The user's addresses: default first, then newest first. */
export async function listUserAddresses(userId: number, db: Db = prisma): Promise<AddressDto[]> {
  const rows = await db.address.findMany({ where: { userId }, orderBy: ORDER });
  return rows.map(toDto);
}

/** One of the user's addresses, or null when it does not exist or belongs to someone else. */
export async function getUserAddress(userId: number, addressId: number, db: Db = prisma): Promise<AddressDto | null> {
  const row = await db.address.findFirst({ where: { id: addressId, userId } });
  return row ? toDto(row) : null;
}

/** The user's default address, if any. */
export async function getDefaultAddress(userId: number, db: Db = prisma): Promise<AddressDto | null> {
  const row = await db.address.findFirst({ where: { userId }, orderBy: ORDER });
  return row ? toDto(row) : null;
}

/**
 * Saves a new address. It becomes the default when `makeDefault` is set or
 * when the user has no default yet (first address).
 * Errors: `not_found` (no such user), `limit_reached` (MAX_ADDRESSES_PER_USER).
 */
export function createUserAddress(userId: number, values: AddressValues, options: AddressWriteOptions = {}): Promise<AddressResult> {
  return inTransaction(options.db, async (tx): Promise<AddressResult> => {
    if (!(await lockUser(tx, userId))) return { ok: false, error: "not_found" };
    const count = await tx.address.count({ where: { userId } });
    if (count >= MAX_ADDRESSES_PER_USER) return { ok: false, error: "limit_reached" };
    const hasDefault = count > 0 && (await tx.address.count({ where: { userId, isDefault: true } })) > 0;
    const makeDefault = Boolean(options.makeDefault) || !hasDefault;
    const created = await tx.address.create({ data: { ...toData(values), userId, isDefault: false } });
    if (makeDefault) await settleDefault(tx, userId, created.id);
    else await settleDefault(tx, userId);
    const row = await tx.address.findUniqueOrThrow({ where: { id: created.id } });
    return { ok: true, address: toDto(row) };
  });
}

/**
 * Replaces the fields of one of the user's addresses. `makeDefault: true`
 * moves the default flag here; `false`/omitted leaves the flag as it is (the
 * default can only move by choosing another address, never be removed).
 */
export function updateUserAddress(
  userId: number,
  addressId: number,
  values: AddressValues,
  options: AddressWriteOptions = {},
): Promise<AddressResult> {
  return inTransaction(options.db, async (tx): Promise<AddressResult> => {
    if (!(await lockUser(tx, userId))) return { ok: false, error: "not_found" };
    const { count } = await tx.address.updateMany({ where: { id: addressId, userId }, data: toData(values) });
    if (count === 0) return { ok: false, error: "not_found" };
    await settleDefault(tx, userId, options.makeDefault ? addressId : undefined);
    const row = await tx.address.findUniqueOrThrow({ where: { id: addressId } });
    return { ok: true, address: toDto(row) };
  });
}

/**
 * Deletes one of the user's addresses. When it was the default, the newest
 * remaining address becomes the default. Orders keep their delivery
 * snapshot (Order.addressId is set to null by the database).
 */
export function deleteUserAddress(
  userId: number,
  addressId: number,
  options: Pick<AddressWriteOptions, "db"> = {},
): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  return inTransaction(options.db, async (tx): Promise<{ ok: true } | { ok: false; error: "not_found" }> => {
    if (!(await lockUser(tx, userId))) return { ok: false, error: "not_found" };
    const { count } = await tx.address.deleteMany({ where: { id: addressId, userId } });
    if (count === 0) return { ok: false, error: "not_found" };
    await settleDefault(tx, userId);
    return { ok: true };
  });
}

/** Makes one of the user's addresses the default (and only that one). */
export function setDefaultAddress(userId: number, addressId: number, options: Pick<AddressWriteOptions, "db"> = {}): Promise<AddressResult> {
  return inTransaction(options.db, async (tx): Promise<AddressResult> => {
    if (!(await lockUser(tx, userId))) return { ok: false, error: "not_found" };
    const row = await tx.address.findFirst({ where: { id: addressId, userId }, select: { id: true } });
    if (!row) return { ok: false, error: "not_found" };
    await settleDefault(tx, userId, row.id);
    const updated = await tx.address.findUniqueOrThrow({ where: { id: row.id } });
    return { ok: true, address: toDto(updated) };
  });
}
