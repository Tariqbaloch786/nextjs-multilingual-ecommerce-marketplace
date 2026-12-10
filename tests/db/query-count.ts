import { onPrismaQuery, prisma, prismaQueryEventsEnabled } from "@/lib/prisma";

export interface QueryCount<T> {
  result: T;
  /** SQL statements sent while `run` was in flight. */
  count: number;
  queries: string[];
}

/** Opens the connection pool so the first measured call does not pay for it. */
export async function warmUp(): Promise<void> {
  if (!prismaQueryEventsEnabled) throw new Error("Prisma query events are off (NODE_ENV=production without PRISMA_QUERY_LOG=1)");
  await prisma.$queryRaw`SELECT 1`;
}

const requestStores = new Set<Map<string, unknown>>();

/**
 * Stand-in for React's `cache()` (which only memoises inside a React server render):
 * memoises by the JSON of the arguments until `newRequest()`. Query-count tests mock
 * `react` with it, so one measured run behaves like one server request.
 *
 *   vi.mock("react", async (importOriginal) => ({
 *     ...(await importOriginal<typeof import("react")>()),
 *     cache: (await import("./query-count")).requestScopedCache,
 *   }));
 */
export function requestScopedCache<Args extends unknown[], Result>(fn: (...args: Args) => Result): (...args: Args) => Result {
  const store = new Map<string, Result>();
  requestStores.add(store as Map<string, unknown>);
  return (...args: Args) => {
    const key = JSON.stringify(args);
    if (!store.has(key)) store.set(key, fn(...args));
    return store.get(key) as Result;
  };
}

/** Forgets everything `requestScopedCache` memoised: the next call starts a new "request". */
export function newRequest(): void {
  for (const store of requestStores) store.clear();
}

/**
 * Runs `run` as one fresh request and counts the SQL statements Prisma sends meanwhile
 * (Prisma `query` events, see src/lib/prisma.ts). Tests run one file at a time, so
 * nothing else queries in parallel. Outside Next.js the catalog data cache is a
 * pass-through (tests/support/next-cache.ts), so the counts are those of a request with
 * a cold cache: the worst case. With a warm cache the lookup indexes, listings and facets
 * cost no query at all.
 */
export async function countQueries<T>(run: () => Promise<T>): Promise<QueryCount<T>> {
  newRequest();
  const queries: string[] = [];
  const stop = onPrismaQuery((event) => queries.push(event.query));
  try {
    const result = await run();
    // Query events are delivered asynchronously; let the last ones arrive.
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { result, count: queries.length, queries };
  } finally {
    stop();
  }
}

/** Statement kind and table of each query ("SELECT Product"), for failure messages. */
export function summarize(queries: readonly string[]): string {
  return queries
    .map((query) => {
      const table = /FROM\s+`[^`]+`\.`(\w+)`/i.exec(query)?.[1] ?? /FROM\s+`?(\w+)`?/i.exec(query)?.[1] ?? "?";
      return `${query.trim().split(/\s+/)[0]} ${table}`;
    })
    .join("\n");
}
