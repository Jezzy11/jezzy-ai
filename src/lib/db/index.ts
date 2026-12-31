import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "@/lib/db/schema";

export type AppDatabase = NodePgDatabase<typeof schema>;

declare global {
  var __jezzyPgPool: Pool | undefined;
  var __jezzyDrizzleDb: AppDatabase | undefined;
}

export class DatabaseConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabaseConfigurationError";
  }
}

function getRequiredDatabaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new DatabaseConfigurationError(
      "DATABASE_URL is not configured in the server environment."
    );
  }
  return url;
}

/**
 * Returns a shared pg Pool instance (cached across Next.js dev HMR reloads).
 */
export function getPool(): Pool {
  if (globalThis.__jezzyPgPool) {
    return globalThis.__jezzyPgPool;
  }

  const connectionString = getRequiredDatabaseUrl();
  const pool = new Pool({
    connectionString,
    // Cache pool per server process/container across dev & production and keep
    // connection usage modest for Neon PostgreSQL serverless limits.
    max: process.env.NODE_ENV === "production" ? 5 : 5,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: process.env.VERCEL === "1",
  });

  pool.on("error", (err) => {
    console.error(
      "[db/pool] Unexpected PostgreSQL pool error:",
      err instanceof Error ? err.name : "UnknownError"
    );
  });

  globalThis.__jezzyPgPool = pool;
  return pool;
}

/**
 * Returns a reusable Drizzle ORM instance bound to the shared PostgreSQL pool.
 */
export function getDb(): AppDatabase {
  if (globalThis.__jezzyDrizzleDb) {
    return globalThis.__jezzyDrizzleDb;
  }

  const db = drizzle(getPool(), { schema });
  globalThis.__jezzyDrizzleDb = db;
  return db;
}

/**
 * Executes a lightweight read-only query to confirm PostgreSQL connectivity.
 */
export async function checkDatabaseConnection(): Promise<{
  ok: boolean;
  latencyMs: number;
}> {
  const startedAt = Date.now();
  const db = getDb();
  await db.execute(sql`SELECT 1`);
  return {
    ok: true,
    latencyMs: Date.now() - startedAt,
  };
}
