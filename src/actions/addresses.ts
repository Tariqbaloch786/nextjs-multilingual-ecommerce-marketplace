"use server";

/**
 * Address book server actions (signed-in users only). Every action returns
 * the user's full, freshly ordered address list on success so the client can
 * replace its state in one step:
 *
 *   getMyAddresses()                               list
 *   createAddressAction({ values, makeDefault? })  add (first address becomes default)
 *   updateAddressAction({ id, values, makeDefault? })
 *   deleteAddressAction({ id })                    (default moves to the newest remaining)
 *   setDefaultAddressAction({ id })
 *
 * `values` is validated with `addressInputSchema`; on failure `fieldErrors`
 * maps each field to a key under `addressForm.errors`. Ids that do not exist
 * or belong to another user yield `not_found`.
 */
import { z } from "zod";
import {
  createUserAddress,
  deleteUserAddress,
  listUserAddresses,
  MAX_ADDRESSES_PER_USER,
  setDefaultAddress,
  updateUserAddress,
  type AddressDto,
} from "@/lib/addresses";
import { AuthRequiredError, requireSessionUser } from "@/lib/auth/session";
import { addressErrors, addressInputSchema } from "@/lib/validation/address";

export type AddressListResult = { ok: true; addresses: AddressDto[] } | { ok: false; error: "auth_required" };

export type AddressActionResult =
  | { ok: true; addresses: AddressDto[] }
  | { ok: false; error: "auth_required" }
  | { ok: false; error: "validation"; fieldErrors: Record<string, string> }
  | { ok: false; error: "not_found" }
  | { ok: false; error: "limit_reached"; max: number };

const idSchema = z.number().int().positive().max(2_147_483_647);

const createSchema = z.object({ values: z.unknown(), makeDefault: z.boolean().optional() });
const updateSchema = z.object({ id: idSchema, values: z.unknown(), makeDefault: z.boolean().optional() });
const idOnlySchema = z.object({ id: idSchema });

/** The signed-in user's id, or null when signed out (other errors propagate). */
async function currentUserId(): Promise<number | null> {
  try {
    return (await requireSessionUser()).id;
  } catch (error) {
    if (error instanceof AuthRequiredError) return null;
    throw error;
  }
}

async function listed(userId: number): Promise<AddressActionResult> {
  return { ok: true, addresses: await listUserAddresses(userId) };
}

const AUTH_REQUIRED = { ok: false, error: "auth_required" } as const;
const NOT_FOUND = { ok: false, error: "not_found" } as const;
const INVALID_REQUEST = { ok: false, error: "validation", fieldErrors: {} } as const;

/** The signed-in user's addresses (default first, then newest). */
export async function getMyAddresses(): Promise<AddressListResult> {
  const userId = await currentUserId();
  if (userId === null) return AUTH_REQUIRED;
  return { ok: true, addresses: await listUserAddresses(userId) };
}

/** Adds an address; `makeDefault` moves the default flag to it. */
export async function createAddressAction(input: unknown): Promise<AddressActionResult> {
  const userId = await currentUserId();
  if (userId === null) return AUTH_REQUIRED;
  const envelope = createSchema.safeParse(input);
  if (!envelope.success) return INVALID_REQUEST;
  const values = addressInputSchema.safeParse(envelope.data.values);
  if (!values.success) return { ok: false, error: "validation", fieldErrors: addressErrors(values.error) };
  const result = await createUserAddress(userId, values.data, { makeDefault: envelope.data.makeDefault });
  if (!result.ok) {
    // not_found here means the account itself is gone (deleted mid-session).
    return result.error === "limit_reached" ? { ok: false, error: "limit_reached", max: MAX_ADDRESSES_PER_USER } : AUTH_REQUIRED;
  }
  return listed(userId);
}

/** Replaces an address's fields; `makeDefault: true` also makes it the default. */
export async function updateAddressAction(input: unknown): Promise<AddressActionResult> {
  const userId = await currentUserId();
  if (userId === null) return AUTH_REQUIRED;
  const envelope = updateSchema.safeParse(input);
  if (!envelope.success) return INVALID_REQUEST;
  const values = addressInputSchema.safeParse(envelope.data.values);
  if (!values.success) return { ok: false, error: "validation", fieldErrors: addressErrors(values.error) };
  const result = await updateUserAddress(userId, envelope.data.id, values.data, { makeDefault: envelope.data.makeDefault });
  return result.ok ? listed(userId) : NOT_FOUND;
}

/** Deletes an address (the newest remaining one becomes the default if needed). */
export async function deleteAddressAction(input: unknown): Promise<AddressActionResult> {
  const userId = await currentUserId();
  if (userId === null) return AUTH_REQUIRED;
  const parsed = idOnlySchema.safeParse(input);
  if (!parsed.success) return NOT_FOUND;
  const result = await deleteUserAddress(userId, parsed.data.id);
  return result.ok ? listed(userId) : NOT_FOUND;
}

/** Makes an address the user's only default. */
export async function setDefaultAddressAction(input: unknown): Promise<AddressActionResult> {
  const userId = await currentUserId();
  if (userId === null) return AUTH_REQUIRED;
  const parsed = idOnlySchema.safeParse(input);
  if (!parsed.success) return NOT_FOUND;
  const result = await setDefaultAddress(userId, parsed.data.id);
  return result.ok ? listed(userId) : NOT_FOUND;
}
