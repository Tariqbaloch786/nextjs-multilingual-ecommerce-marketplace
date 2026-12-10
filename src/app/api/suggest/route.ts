import { NextResponse } from "next/server";
import { z } from "zod";
import { getLocaleConfig, isLocaleCode, type LocaleCode } from "@/config/site";
import { getSuggestions } from "@/lib/i18n-db";
import { memoCache } from "@/lib/memo-cache";
import { consumeRateLimit, retryAfterSeconds } from "@/lib/rate-limit";
import { ipFromHeaders, ipRateLimitKey } from "@/lib/request-ip";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  q: z.string().trim().min(1).max(60),
  locale: z.custom<LocaleCode>((value) => typeof value === "string" && isLocaleCode(value)),
});

const RATE_LIMIT = { limit: 30, windowMs: 10_000 };
const CACHE_TTL_MS = 60_000;

/**
 * GET /api/suggest?q=&locale= → { products: [...6], categories: [...4], currency }
 * Cached for 60 s per (locale, query) and rate-limited per IP.
 */
export async function GET(request: Request): Promise<Response> {
  // The client IP is only known behind a trusted proxy (TRUSTED_PROXY_COUNT, see src/lib/request-ip.ts);
  // forwarding headers sent by the client itself are ignored. Without an IP the endpoint is not limited
  // (it is cached and cheap) rather than putting every visitor into one shared bucket.
  const ip = ipRateLimitKey(ipFromHeaders(request.headers));
  if (ip) {
    const limited = await consumeRateLimit(`suggest:${ip}`, RATE_LIMIT);
    if (!limited.allowed) {
      return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(retryAfterSeconds(limited)), "Cache-Control": "no-store" } });
    }
  }

  const url = new URL(request.url);
  const parsed = querySchema.safeParse({ q: url.searchParams.get("q") ?? "", locale: url.searchParams.get("locale") ?? "" });
  if (!parsed.success) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const { q, locale } = parsed.data;
  const data = await memoCache(`suggest:${locale}:${q.toLocaleLowerCase()}`, CACHE_TTL_MS, async () => ({
    ...(await getSuggestions(locale, q)),
    currency: getLocaleConfig(locale).currency,
  }));

  return NextResponse.json(data, {
    headers: { "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=60" },
  });
}
