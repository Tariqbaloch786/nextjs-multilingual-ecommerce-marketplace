/**
 * Client IP for rate limiting (server only). The result is used only as a
 * rate-limit key, never for authorization.
 *
 * Forwarding headers are only trusted when the deployment says how many
 * reverse proxies sit in front of the app:
 *
 *   TRUSTED_PROXY_COUNT  (integer, default 0)
 *     0  The app is reached directly (`next start`) or the proxy setup is
 *        unknown. X-Forwarded-For / X-Real-IP are client-controlled then (Next.js
 *        only fills X-Forwarded-For when the client did not send one), so they
 *        are IGNORED and the IP is unknown (null). Per-IP limits are skipped;
 *        the per-identifier limits in src/lib/auth/otp.ts still apply. There is
 *        deliberately no shared "unknown" bucket: it would let one client lock
 *        every visitor out.
 *     N  N proxies that each APPEND the address they saw to X-Forwarded-For
 *        (nginx `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for`,
 *        most load balancers; Vercel overwrites it, which counts as 1). The
 *        client is the N-th entry from the right; entries further left were
 *        sent by the client and are ignored. Fewer than N entries → null.
 *
 *   CLIENT_IP_HEADER  ("x-forwarded-for" (default) | "x-real-ip")
 *     Use "x-real-ip" when the nearest proxy sets X-Real-IP to the client
 *     address itself (nginx `proxy_set_header X-Real-IP $remote_addr`) and
 *     does not append to X-Forwarded-For. Only read when TRUSTED_PROXY_COUNT ≥ 1.
 *
 * ipRateLimitKey() turns an address into the bucket key: IPv4 as is, IPv6 by
 * its /64 prefix (one subscriber usually controls a whole /64).
 */
import { headers } from "next/headers";

const MAX_IP_LENGTH = 64; // OtpCode.ip is VARCHAR(64)
const IP_CHARS = /^[0-9a-fA-F:.]+$/;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;

export type ClientIpHeader = "x-forwarded-for" | "x-real-ip";

export interface ClientIpOptions {
  /** Overrides TRUSTED_PROXY_COUNT (tests, special setups). */
  trustedProxyCount?: number;
  /** Overrides CLIENT_IP_HEADER. */
  header?: ClientIpHeader;
}

let warnedInvalidProxyCount = false;

/** TRUSTED_PROXY_COUNT as a non-negative integer; anything else counts as 0 (warned once). */
export function trustedProxyCount(): number {
  const raw = process.env.TRUSTED_PROXY_COUNT?.trim();
  if (!raw) return 0;
  if (/^\d{1,2}$/.test(raw)) return Number(raw);
  if (!warnedInvalidProxyCount) {
    warnedInvalidProxyCount = true;
    console.warn(`[request-ip] TRUSTED_PROXY_COUNT="${raw}" is not a small non-negative integer; forwarding headers are ignored.`);
  }
  return 0;
}

/** CLIENT_IP_HEADER, defaulting to x-forwarded-for. */
export function clientIpHeader(): ClientIpHeader {
  return process.env.CLIENT_IP_HEADER?.trim().toLowerCase() === "x-real-ip" ? "x-real-ip" : "x-forwarded-for";
}

function cleanIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  // "[::1]:1234" / "1.2.3.4:5678" → host part only.
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(value);
  if (bracketed) value = bracketed[1];
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(value)) value = value.slice(0, value.lastIndexOf(":"));
  // IPv4-mapped IPv6 ("::ffff:127.0.0.1") counts as the IPv4 address.
  if (value.toLowerCase().startsWith("::ffff:") && value.includes(".")) value = value.slice(7);
  if (!value || value.length > MAX_IP_LENGTH || !IP_CHARS.test(value)) return null;
  return value.toLowerCase();
}

/**
 * Extracts the client IP from request headers according to
 * TRUSTED_PROXY_COUNT / CLIENT_IP_HEADER (see the file header); `null` when
 * it is unknown or untrusted.
 */
export function ipFromHeaders(source: Pick<Headers, "get">, options: ClientIpOptions = {}): string | null {
  const hops = options.trustedProxyCount ?? trustedProxyCount();
  if (!Number.isInteger(hops) || hops <= 0) return null;

  if ((options.header ?? clientIpHeader()) === "x-real-ip") return cleanIp(source.get("x-real-ip"));

  const forwarded = source.get("x-forwarded-for");
  if (!forwarded) return null;
  const entries = forwarded.split(",").map((entry) => entry.trim());
  if (entries.length < hops) return null;
  return cleanIp(entries[entries.length - hops]);
}

/** Client IP of the current request (server components, server actions, route handlers). */
export async function getRequestIp(): Promise<string | null> {
  return ipFromHeaders(await headers());
}

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
function ipv6Groups(ip: string): number[] | null {
  let value = ip;
  // Embedded IPv4 in the last 32 bits ("64:ff9b::192.0.2.1") → two hex groups.
  const lastColon = value.lastIndexOf(":");
  const embedded = value.slice(lastColon + 1);
  if (embedded.includes(".")) {
    if (!IPV4_RE.test(embedded)) return null;
    const octets = embedded.split(".").map(Number);
    if (octets.some((octet) => octet > 255)) return null;
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    value = `${value.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const parse = (part: string): number[] | null => {
    if (part === "") return [];
    const groups = part.split(":");
    if (groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
    return groups.map((group) => parseInt(group, 16));
  };
  const doubleColon = value.indexOf("::");
  if (doubleColon === -1) {
    const groups = parse(value);
    return groups && groups.length === 8 ? groups : null;
  }
  if (value.indexOf("::", doubleColon + 1) !== -1) return null;
  const head = parse(value.slice(0, doubleColon));
  const rest = parse(value.slice(doubleColon + 2));
  if (!head || !rest || head.length + rest.length > 7) return null;
  return [...head, ...Array<number>(8 - head.length - rest.length).fill(0), ...rest];
}

/**
 * Rate-limit bucket for a client IP: IPv4 addresses as they are, IPv6
 * addresses by their /64 prefix ("2001:db8:1:2::/64"), anything else unchanged.
 */
export function ipRateLimitKey(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const value = ip.trim().toLowerCase();
  if (!value.includes(":")) return value;
  const groups = ipv6Groups(value);
  if (!groups) return value;
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(":")}::/64`;
}
