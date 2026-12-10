import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { AdminAccessError, requireStaffAction, type StaffUser } from "@/lib/admin/access";
import { exportProductsCsv, parseExportParams } from "@/lib/admin/product-csv";
import { consumeRateLimit, retryAfterSeconds } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

/** Per staff account; an export reads every product in scope. */
const RATE_LIMIT = { limit: 20, windowMs: 60_000 };

/**
 * GET /api/admin/products/export?file=products|variants&q&category&brand&status&seller
 *   [&delimiter=semicolon][&template=1][&locale=<code>]
 *
 * products.csv / variants.csv of the products the staff user may see (sellers: their own;
 * `seller` is ignored for them), filtered like the products table (same parameter names and
 * formats, see src/components/admin/products/table-config.ts). UTF-8 with BOM, CRLF, a
 * download (`Content-Disposition: attachment`), never cached. `template=1` exports at most
 * 3 rows; `delimiter=semicolon` writes ";" and decimal commas (Excel in de / fr / ru / es / pt-BR).
 * 401 signed out / blocked, 403 not staff, 429 too many exports.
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

  const limited = await consumeRateLimit(`admin-product-export:${user.id}`, RATE_LIMIT);
  if (!limited.allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(retryAfterSeconds(limited)) } });
  }

  const url = new URL(request.url);
  const cookieLocale = (await cookies()).get("NEXT_LOCALE")?.value ?? null;
  const options = parseExportParams(url.searchParams, cookieLocale);
  const { csv, filename, rows } = await exportProductsCsv(user, options);
  console.info(`[product-csv] export ${options.file}${options.template ? " template" : ""} by user ${user.id} (${user.role}): ${rows} rows`);

  return new Response(csv, {
    status: 200,
    headers: {
      ...NO_STORE,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "X-Content-Type-Options": "nosniff",
      "X-Export-Rows": String(rows),
    },
  });
}
