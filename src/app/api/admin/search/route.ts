import { NextResponse } from "next/server";
import { z } from "zod";
import { ADMIN_SEARCH_MAX_LENGTH } from "@/components/admin/shell/search-shared";
import { isLocaleCode, type LocaleCode } from "@/config/site";
import { AdminAccessError, requireStaffAction, type StaffUser } from "@/lib/admin/access";
import { adminSearch } from "@/lib/admin/search";
import { consumeRateLimit, retryAfterSeconds } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  // Longer input is cut by the search itself; this only bounds the request.
  q: z.string().max(ADMIN_SEARCH_MAX_LENGTH * 2),
  locale: z.custom<LocaleCode>((value) => typeof value === "string" && isLocaleCode(value)),
});

/** Per staff account (typeahead with a 250 ms debounce stays far below this). */
const RATE_LIMIT = { limit: 60, windowMs: 10_000 };

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * GET /api/admin/search?q=&locale= → AdminSearchResults (src/components/admin/shell/search-shared.ts).
 * 401 signed out / blocked, 403 not staff, 400 bad input, 429 too many requests.
 * The middleware does not run on /api, so this handler guards itself (role from the DB).
 */
export async function GET(request: Request): Promise<Response> {
  let user: StaffUser;
  try {
    user = await requireStaffAction();
  } catch (error) {
    if (error instanceof AdminAccessError) {
      const status = error.code === "auth_required" ? 401 : 403;
      return NextResponse.json({ error: error.code }, { status, headers: NO_STORE });
    }
    throw error;
  }

  const limited = await consumeRateLimit(`admin-search:${user.id}`, RATE_LIMIT);
  if (!limited.allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(retryAfterSeconds(limited)) } });
  }

  const url = new URL(request.url);
  const parsed = querySchema.safeParse({ q: url.searchParams.get("q") ?? "", locale: url.searchParams.get("locale") ?? "" });
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400, headers: NO_STORE });

  const results = await adminSearch(user, parsed.data.q, parsed.data.locale);
  return NextResponse.json(results, { headers: NO_STORE });
}
