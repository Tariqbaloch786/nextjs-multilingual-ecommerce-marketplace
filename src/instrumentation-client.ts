/**
 * Runs in the browser before any application code (Next.js client instrumentation).
 *
 * Zod 4 decides once, when the first object schema is created, whether it may
 * compile parsers with `new Function`. Under the site's Content-Security-Policy
 * (no 'unsafe-eval', see src/lib/security/headers.ts) that probe is refused and
 * reported as a CSP violation, although zod catches it and falls back. With
 * `jitless` set first the probe never runs. Zod keeps its global config on
 * `globalThis.__zod_globalConfig` (it reuses an existing object), so this needs
 * no zod import and adds nothing to pages that do not use zod.
 */
type ZodGlobalConfig = { jitless?: boolean };

const scope = globalThis as typeof globalThis & { __zod_globalConfig?: ZodGlobalConfig };
// Mutate in place: zod holds a reference to this very object.
(scope.__zod_globalConfig ??= {}).jitless = true;

export {};
