import bundleAnalyzer from "@next/bundle-analyzer";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { baseSecurityHeaders, UPLOADS_CSP } from "./src/lib/security/headers";

// Defaults to ./src/i18n/request.ts for the request configuration.
const withNextIntl = createNextIntlPlugin();

// `npm run analyze` (webpack build) writes the bundle reports to .next/analyze/.
const withBundleAnalyzer = bundleAnalyzer({ enabled: process.env.ANALYZE === "true" || process.env.npm_lifecycle_event === "analyze" });

const nextConfig: NextConfig = {
  // Docker images build with NEXT_OUTPUT=standalone (see Dockerfile); `npm start` uses the regular output.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  // A second build next to a running `next dev` (both would share .next): NEXT_DIST_DIR=.next-build npm run build.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  images: {
    // Demo catalog images from the seed (prisma/seed). Replace with the real CDN later.
    remotePatterns: [{ protocol: "https", hostname: "picsum.photos" }],
    // AVIF first (typically 20–50 % smaller than WebP at the same quality), WebP for older browsers.
    // Each size is encoded once and then served from the image cache.
    formats: ["image/avif", "image/webp"],
  },
  // Metadata (title, description, canonical, hreflang, Open Graph) in <head> for every client,
  // not streamed into <body> on dynamic pages: crawlers, link previews and SEO audits read the head.
  htmlLimitedBots: /.*/,
  // Security headers on every response (src/lib/security/headers.ts). The page CSP is set per request by
  // src/middleware.ts (nonce on dynamic routes); HSTS only when NEXT_PUBLIC_SITE_URL is https at build time.
  async headers() {
    return [
      { source: "/:path*", headers: baseSecurityHeaders(process.env.NEXT_PUBLIC_SITE_URL) },
      { source: "/uploads/:path*", headers: [{ key: "Content-Security-Policy", value: UPLOADS_CSP }] },
    ];
  },
  experimental: {
    // Admin image uploads (src/actions/admin/uploads.ts) accept files up to 10 MB
    // (MAX_IMAGE_UPLOAD_BYTES); leave room for the multipart overhead. The
    // middleware runs on /admin pages and would otherwise truncate bodies at 10 MB.
    serverActions: { bodySizeLimit: "12mb" },
    middlewareClientMaxBodySize: "12mb",
    // forbidden() → app/[locale]/admin/forbidden.tsx with status 403 (a seller opening another seller's product).
    authInterrupts: true,
  },
};

export default withBundleAnalyzer(withNextIntl(nextConfig));
