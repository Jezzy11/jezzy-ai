import { existsSync } from "node:fs";
import { createRequire } from "node:module";

if (!process.env.DATABASE_URL && existsSync(".env.local")) {
  process.loadEnvFile?.(".env.local");
}

const rawUrl = process.env.DATABASE_URL?.trim();
if (!rawUrl) {
  console.error(
    "Database connection check failed: DATABASE_URL is missing or empty in .env.local."
  );
  process.exit(1);
}

let parsedHost = "unknown";
try {
  const parsed = new URL(rawUrl);
  parsedHost = parsed.hostname || "unknown";
} catch {
  console.error(
    "Database connection check failed: DATABASE_URL is not a valid PostgreSQL connection URL."
  );
  process.exit(1);
}

const require = createRequire(import.meta.url);
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: rawUrl,
  max: 1,
  connectionTimeoutMillis: 10_000,
});

try {
  const startedAt = Date.now();
  const result = await pool.query(
    "SELECT 1 AS ok, current_database() AS database_name"
  );
  const latencyMs = Date.now() - startedAt;
  const row = result.rows[0] ?? {};
  console.log(
    `PostgreSQL connected (host=${parsedHost}, db=${row.database_name ?? "unknown"}, ok=${row.ok}, latencyMs=${latencyMs}).`
  );
} catch (error) {
  const message =
    error instanceof Error ? error.message : "Unknown database connection error";
  console.error(`PostgreSQL connection check failed (host=${parsedHost}): ${message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
