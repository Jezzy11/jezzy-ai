import { lt, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { apiRateLimits } from "@/lib/db/schema";

export interface RateLimitConfig {
  bucket: string;
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  storageMode: "database" | "fallback-memory";
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const MAX_FALLBACK_ENTRIES = 5_000;
const fallbackStore = new Map<string, RateLimitEntry>();

/**
 * Extracts a normalized client IP identifier from incoming request headers.
 * Behind a trusted proxy (such as Vercel), x-forwarded-for carries the caller IP.
 */
export function getClientIdentifier(req: Request): string {
  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const firstIp = forwardedFor.split(",")[0]?.trim();
    if (firstIp) {
      return firstIp.slice(0, 128);
    }
  }

  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp.slice(0, 128);
  }

  return "unknown";
}

function pruneFallbackStore(now: number) {
  for (const [key, entry] of fallbackStore.entries()) {
    if (entry.resetAt <= now) {
      fallbackStore.delete(key);
    }
  }

  while (fallbackStore.size >= MAX_FALLBACK_ENTRIES) {
    const oldestKey = fallbackStore.keys().next().value;
    if (!oldestKey) break;
    fallbackStore.delete(oldestKey);
  }
}

/**
 * Strict per-process fallback limiter used ONLY when PostgreSQL is transiently
 * unreachable so rate limiting is never silently disabled.
 */
function consumeFallbackMemoryRateLimit(
  key: string,
  config: RateLimitConfig,
  now: number
): RateLimitResult {
  const degradedLimit = Math.max(1, Math.floor(config.limit / 2));
  const existing = fallbackStore.get(key);

  if (!existing || existing.resetAt <= now) {
    if (fallbackStore.size >= MAX_FALLBACK_ENTRIES) {
      pruneFallbackStore(now);
    }
    const resetAt = now + config.windowMs;
    fallbackStore.set(key, { count: 1, resetAt });
    return {
      allowed: true,
      limit: degradedLimit,
      remaining: Math.max(0, degradedLimit - 1),
      retryAfterSeconds: Math.ceil(config.windowMs / 1000),
      storageMode: "fallback-memory",
    };
  }

  if (existing.count >= degradedLimit) {
    return {
      allowed: false,
      limit: degradedLimit,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      storageMode: "fallback-memory",
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    limit: degradedLimit,
    remaining: Math.max(0, degradedLimit - existing.count),
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    storageMode: "fallback-memory",
  };
}

/**
 * Consumes one token from a shared PostgreSQL-backed fixed-window rate limiter,
 * ensuring limits persist across serverless instances and cold starts.
 */
export async function consumeRateLimit(
  req: Request,
  config: RateLimitConfig,
  now: number = Date.now()
): Promise<RateLimitResult> {
  const clientId = getClientIdentifier(req);
  const key = `${config.bucket}:${clientId}`.slice(0, 256);
  const nextResetAt = now + config.windowMs;

  try {
    const db = getDb();
    const rows = await db
      .insert(apiRateLimits)
      .values({
        key,
        count: 1,
        resetAt: nextResetAt,
      })
      .onConflictDoUpdate({
        target: apiRateLimits.key,
        set: {
          count: sql<number>`CASE WHEN ${apiRateLimits.resetAt} <= ${now} THEN 1 ELSE ${apiRateLimits.count} + 1 END`,
          resetAt: sql<number>`CASE WHEN ${apiRateLimits.resetAt} <= ${now} THEN ${nextResetAt} ELSE ${apiRateLimits.resetAt} END`,
        },
      })
      .returning({
        count: apiRateLimits.count,
        resetAt: apiRateLimits.resetAt,
      });

    // Opportunistically clean up expired buckets ~2% of requests.
    if (Math.random() < 0.02) {
      void db
        .delete(apiRateLimits)
        .where(lt(apiRateLimits.resetAt, now))
        .catch(() => {});
    }

    const record = rows[0];
    if (!record) {
      return consumeFallbackMemoryRateLimit(key, config, now);
    }

    const count = Number(record.count);
    const resetAt = Number(record.resetAt);
    const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000));

    if (count > config.limit) {
      return {
        allowed: false,
        limit: config.limit,
        remaining: 0,
        retryAfterSeconds,
        storageMode: "database",
      };
    }

    return {
      allowed: true,
      limit: config.limit,
      remaining: Math.max(0, config.limit - count),
      retryAfterSeconds,
      storageMode: "database",
    };
  } catch (error) {
    console.error(
      "[rate-limit] Shared PostgreSQL rate limiter error; enforcing strict fallback limiter:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return consumeFallbackMemoryRateLimit(key, config, now);
  }
}
