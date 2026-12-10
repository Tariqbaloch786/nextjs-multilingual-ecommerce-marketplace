import { describe, expect, it } from "vitest";
import { LOCALE_CODES } from "@/config/site";
import { baseSecurityHeaders, buildContentSecurityPolicy, createNonce, cspModeFor, isHttpsSiteUrl } from "@/lib/security/headers";

const directives = (policy: string) =>
  new Map(policy.split("; ").map((part) => [part.split(" ")[0], part.split(" ").slice(1)] as const));

describe("cspModeFor", () => {
  it.each([
    "/en/admin",
    "/en/admin/products/12",
    "/de/admin/anything/unknown",
    "/en/account",
    "/ru/account/orders",
    "/ru/account/orders/2026-000001",
    "/bn/account/addresses",
    "/fr/account/favorites",
    "/es/account/reviews",
    "/en/checkout",
    "/en/order/2026-000009/success",
    "/en/login",
    "/zh-CN/c/clothing",
    "/pt-BR/brand/nordvik",
    "/en/seller/3",
    "/en/search",
    "/en/c/clothing/",
  ])("nonce for the dynamic route %s", (path) => {
    expect(cspModeFor(path, LOCALE_CODES)).toBe("nonce");
  });

  it.each([
    "/",
    "/en",
    "/en/p/some-product",
    "/en/cart",
    "/en/favorites",
    "/en/help",
    // Paths that match no page fall through to the cached catch-all 404.
    "/en/c",
    "/en/c/a/b",
    "/en/order",
    "/en/order/2026-000009",
    "/en/account/unknown",
    "/en/account/orders/x/y",
    "/en/C/clothing",
    "/xx/admin",
    "/EN/admin",
    "/en/opengraph-image",
  ])("static for %s", (path) => {
    expect(cspModeFor(path, LOCALE_CODES)).toBe("static");
  });
});

describe("buildContentSecurityPolicy", () => {
  it("nonce mode: nonce + strict-dynamic, no unsafe-inline / unsafe-eval for scripts", () => {
    const policy = directives(buildContentSecurityPolicy({ mode: "nonce", nonce: "abc123==" }));
    expect(policy.get("script-src")).toEqual(expect.arrayContaining(["'self'", "'nonce-abc123=='", "'strict-dynamic'", "https://js.stripe.com"]));
    expect(policy.get("script-src")).not.toContain("'unsafe-inline'");
    expect(policy.get("script-src")).not.toContain("'unsafe-eval'");
  });

  it("static mode: no nonce, inline scripts allowed", () => {
    const policy = directives(buildContentSecurityPolicy({ mode: "static" }));
    expect(policy.get("script-src")).toEqual(["'self'", "'unsafe-inline'", "https://js.stripe.com", "https://*.js.stripe.com"]);
    expect([...policy.values()].flat().some((value) => value.startsWith("'nonce-"))).toBe(false);
  });

  it("shares the rest of the policy and allows the integrations", () => {
    for (const mode of ["nonce", "static"] as const) {
      const policy = directives(buildContentSecurityPolicy({ mode, nonce: "n" }));
      expect(policy.get("default-src")).toEqual(["'self'"]);
      expect(policy.get("object-src")).toEqual(["'none'"]);
      expect(policy.get("base-uri")).toEqual(["'self'"]);
      expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
      expect(policy.get("form-action")).toEqual(["'self'"]);
      expect(policy.get("font-src")).toEqual(["'self'"]);
      expect(policy.get("style-src")).toEqual(["'self'", "'unsafe-inline'"]);
      expect(policy.get("img-src")).toEqual(expect.arrayContaining(["'self'", "data:", "blob:", "https://picsum.photos", "https://fastly.picsum.photos"]));
      expect(policy.get("connect-src")).toEqual(["'self'", "https://api.stripe.com"]);
      expect(policy.get("frame-src")).toEqual(expect.arrayContaining(["https://js.stripe.com", "https://hooks.stripe.com"]));
      expect(policy.has("upgrade-insecure-requests")).toBe(false);
    }
  });

  it("development adds eval and websockets; https adds upgrade-insecure-requests", () => {
    const dev = directives(buildContentSecurityPolicy({ mode: "nonce", nonce: "n", dev: true }));
    expect(dev.get("script-src")).toContain("'unsafe-eval'");
    expect(dev.get("connect-src")).toEqual(expect.arrayContaining(["ws:", "wss:"]));
    expect(directives(buildContentSecurityPolicy({ mode: "static", https: true })).has("upgrade-insecure-requests")).toBe(true);
  });

  it("refuses nonce mode without a nonce", () => {
    expect(() => buildContentSecurityPolicy({ mode: "nonce" })).toThrow();
  });
});

describe("createNonce", () => {
  it("is 128-bit base64 and unique", () => {
    const nonces = new Set(Array.from({ length: 200 }, createNonce));
    expect(nonces.size).toBe(200);
    for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });
});

describe("baseSecurityHeaders", () => {
  const keys = (siteUrl?: string) => baseSecurityHeaders(siteUrl).map((header) => header.key);

  it("always sends the framing, sniffing, referrer and permissions headers", () => {
    const headers = new Map(baseSecurityHeaders(undefined).map((header) => [header.key, header.value]));
    expect(headers.get("X-Frame-Options")).toBe("DENY");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(headers.get("Permissions-Policy")).toContain("camera=()");
    expect(headers.get("Permissions-Policy")).toContain('payment=(self "https://js.stripe.com")');
  });

  it("adds HSTS only for an https site URL", () => {
    expect(keys(undefined)).not.toContain("Strict-Transport-Security");
    expect(keys("http://localhost:3000")).not.toContain("Strict-Transport-Security");
    expect(keys("https://shop.example.com")).toContain("Strict-Transport-Security");
    expect(isHttpsSiteUrl(" HTTPS://shop.example.com ")).toBe(true);
  });
});
