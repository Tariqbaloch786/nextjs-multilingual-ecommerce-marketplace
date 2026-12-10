/**
 * Build-time prerendering of the ISR pages (home, the placeholder pages, …).
 *
 * A regular `next build` prerenders them, which reads the database. Docker
 * image builds run without a database (the image must not depend on whatever
 * data the build machine sees), so the Dockerfile sets DEFER_PRERENDER=1:
 * `generateStaticParams` then returns no paths, and each of those pages is
 * rendered on its first request and cached exactly like a prerendered one
 * (same `revalidate`, same on-demand revalidation). Nothing changes at runtime
 * except that the first visitor of a page waits for its first render.
 */
export const prerenderDeferred = (): boolean => process.env.DEFER_PRERENDER === "1";

/** `generateStaticParams` result: the given params, or none when prerendering is deferred. */
export function staticParams<T>(build: () => T[]): T[] {
  return prerenderDeferred() ? [] : build();
}
