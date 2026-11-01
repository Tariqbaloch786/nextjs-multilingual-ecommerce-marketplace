/**
 * Admin global search: query rules and result DTOs shared by the server
 * (src/lib/admin/search.ts, GET /api/admin/search) and the top-bar combobox
 * (AdminSearch). Client- and server-safe.
 */
import type { StaffRole } from "@/lib/admin/roles";
import type { OrderStatusCode } from "@/lib/order-types";

/** Longest query the endpoint accepts (longer input is cut, not refused). */
export const ADMIN_SEARCH_MAX_LENGTH = 100;
/** Results per group (orders, products, customers). */
export const ADMIN_SEARCH_LIMIT = 5;

/** Han / Kana / Hangul: a single character is already a meaningful query. */
const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯]/;

/** Minimum length of a query: 1 character for CJK text, 2 otherwise. */
export function adminSearchMinLength(query: string): number {
  return CJK.test(query) ? 1 : 2;
}

/**
 * The query as the server searches it (trimmed, inner whitespace collapsed,
 * cut to ADMIN_SEARCH_MAX_LENGTH), or null when it is too short to search.
 */
export function normalizeAdminSearchQuery(input: string): string | null {
  const query = input.replace(/\s+/g, " ").trim().slice(0, ADMIN_SEARCH_MAX_LENGTH).trim();
  return [...query].length >= adminSearchMinLength(query) ? query : null;
}

export interface AdminSearchOrder {
  number: string;
  status: OrderStatusCode;
  /** ISO timestamp. */
  createdAt: string;
  recipientName: string;
  href: string;
}

export interface AdminSearchProduct {
  id: number;
  sku: string;
  /** Name in the admin locale, else English. */
  name: string;
  brandName: string | null;
  /** First image (thumbnail when there is one), or null. */
  imageUrl: string | null;
  isActive: boolean;
  href: string;
}

export interface AdminSearchCustomer {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: StaffRole | "CUSTOMER";
  isBlocked: boolean;
  href: string;
}

/** GET /api/admin/search?q=&locale= → 200 with this body (401 signed out, 403 not staff, 400 bad input). */
export interface AdminSearchResults {
  /** The normalised query that was searched. */
  query: string;
  orders: AdminSearchOrder[];
  products: AdminSearchProduct[];
  /** Always empty for sellers. */
  customers: AdminSearchCustomer[];
}
