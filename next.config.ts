import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// Defaults to ./src/i18n/request.ts for the request configuration.
const withNextIntl = createNextIntlPlugin();

const nextConfig: NextConfig = {
  images: {
    // Demo catalog images from the seed (prisma/seed). Replace with the real CDN later.
    remotePatterns: [{ protocol: "https", hostname: "picsum.photos" }],
  },
  experimental: {
    // Admin image uploads (src/actions/admin/uploads.ts) accept files up to 10 MB
    // (MAX_IMAGE_UPLOAD_BYTES); leave room for the multipart overhead. The
    // middleware runs on /admin pages and would otherwise truncate bodies at 10 MB.
    serverActions: { bodySizeLimit: "12mb" },
    middlewareClientMaxBodySize: "12mb",
  },
};

export default withNextIntl(nextConfig);
