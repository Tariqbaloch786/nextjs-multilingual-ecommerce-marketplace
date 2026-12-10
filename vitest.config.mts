import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = fileURLToPath(new URL("./src", import.meta.url));
const nextCacheStub = fileURLToPath(new URL("./tests/support/next-cache.ts", import.meta.url));
const nextDir = fileURLToPath(new URL("./node_modules/next", import.meta.url));

// Two projects:
//   unit — pure functions, no database (CI runs it on every push: npm run test:unit)
//   db   — reads the seeded database through the app's query layer (npm run db:seed first; npm run test:db)
export default defineConfig({
  // tsconfig keeps `jsx: "preserve"` for Next; tests that render components need the React transform.
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${src}/` },
      // Outside the Next.js runtime: unstable_cache is a pass-through, revalidation a no-op.
      { find: /^next\/cache$/, replacement: nextCacheStub },
      // next-intl / next-auth import these without the extension, which Node's ESM resolver refuses.
      { find: /^next\/(navigation|headers|server)$/, replacement: `${nextDir}/$1.js` },
    ],
  },
  test: {
    environment: "node",
    server: { deps: { inline: ["next-intl", "next-auth", "@auth/core", "@auth/prisma-adapter"] } },
    projects: [
      { extends: true, test: { name: "unit", include: ["tests/unit/**/*.test.{ts,tsx}"] } },
      { extends: true, test: { name: "db", include: ["tests/db/**/*.test.ts"], fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000 } },
    ],
  },
});
