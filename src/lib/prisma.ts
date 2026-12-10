import { PrismaClient, type Prisma } from "@prisma/client";

/**
 * PrismaClient singleton.
 *
 * Next.js hot-reloads server modules in development, which would otherwise
 * create a new PrismaClient (and a new connection pool) on every reload.
 * We cache the instance on `globalThis` outside of production.
 *
 * Query events: outside production (and in production with PRISMA_QUERY_LOG=1)
 * every SQL statement is emitted as a Prisma `query` event. `onPrismaQuery()`
 * subscribes to them (the query-count tests in tests/db use it); in development
 * each statement is also printed with its duration, unless PRISMA_QUERY_LOG=0.
 *
 * `next build` prerenders pages in one worker per CPU core, each with its own
 * pool (Prisma's default is 2 × cores + 1 connections), which exceeds MySQL's
 * default max_connections (151) on a many-core machine. During the build the
 * pool is therefore capped at BUILD_CONNECTION_LIMIT per worker unless
 * DATABASE_URL sets connection_limit itself.
 */

const BUILD_CONNECTION_LIMIT = 3;

const queryLogSetting = process.env.PRISMA_QUERY_LOG;
const emitQueryEvents = process.env.NODE_ENV !== "production" || queryLogSetting === "1";
const printQueries = (process.env.NODE_ENV === "development" && queryLogSetting !== "0") || queryLogSetting === "1";

type QueryListener = (event: Prisma.QueryEvent) => void;

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClientSingleton | undefined;
  prismaQueryListeners: Set<QueryListener> | undefined;
};
// Kept on globalThis next to the cached client: a hot-reloaded module must reach the listeners that client calls.
const queryListeners: Set<QueryListener> = (globalForPrisma.prismaQueryListeners ??= new Set());

/**
 * Calls `listener` for every SQL statement this process sends (only while query
 * events are enabled, see the file header). Returns the unsubscribe function.
 */
export function onPrismaQuery(listener: QueryListener): () => void {
  queryListeners.add(listener);
  return () => {
    queryListeners.delete(listener);
  };
}

/** True when `onPrismaQuery` listeners receive events in this process. */
export const prismaQueryEventsEnabled = emitQueryEvents;

function datasourceUrl(): string | undefined {
  const url = process.env.DATABASE_URL;
  if (!url || process.env.NEXT_PHASE !== "phase-production-build" || /[?&]connection_limit=/.test(url)) return undefined;
  return `${url}${url.includes("?") ? "&" : "?"}connection_limit=${BUILD_CONNECTION_LIMIT}`;
}

const createPrismaClient = () => {
  const log: Prisma.LogDefinition[] = [
    { emit: "stdout", level: "error" },
    { emit: "stdout", level: "warn" },
  ];
  if (emitQueryEvents) log.push({ emit: "event", level: "query" });
  const options: Prisma.PrismaClientOptions & { log: Prisma.LogDefinition[] } = { log };
  const url = datasourceUrl();
  if (url) options.datasourceUrl = url;
  const client = new PrismaClient(options);
  if (emitQueryEvents) {
    client.$on("query", (event) => {
      if (printQueries) console.log(`prisma:query ${event.duration}ms ${event.query}`);
      for (const listener of queryListeners) listener(event);
    });
  }
  return client;
};

type PrismaClientSingleton = ReturnType<typeof createPrismaClient>;

export const prisma: PrismaClientSingleton =
  globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
