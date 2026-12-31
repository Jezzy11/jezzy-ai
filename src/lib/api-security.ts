import { NextResponse } from "next/server";
import { consumeRateLimit } from "@/lib/ai/rate-limit";
import { getRequestSession } from "@/lib/auth-session";

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
} as const;

export function formatSafeErrorLog(error: unknown): {
  name: string;
  message: string;
} {
  if (!(error instanceof Error)) {
    return { name: "UnknownError", message: "Non-Error thrown" };
  }

  const sanitized = error.message
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[db-url]")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(
      /\b(?:Bearer\s+|re_|sk-|AIza|AQ\.|GOCSPX-)[A-Za-z0-9_.-]+/gi,
      "[redacted]"
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);

  return {
    name: error.name || "Error",
    message: sanitized || "(no message)",
  };
}

export function isAllowedOrigin(req: Request): boolean {
  const originHeader = req.headers.get("origin");
  if (!originHeader) {
    return true;
  }

  let originHost: string;
  try {
    originHost = new URL(originHeader).host.toLowerCase();
  } catch {
    return false;
  }

  const forwardedHost = req.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const hostHeader = (forwardedHost || req.headers.get("host") || "").toLowerCase();

  return Boolean(hostHeader) && originHost === hostHeader;
}

export function jsonError(message: string, status: number, extraHeaders?: HeadersInit) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: {
        ...NO_STORE_HEADERS,
        ...extraHeaders,
      },
    }
  );
}

export function jsonOk<T>(data: T, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

export async function requireAuthenticatedApiRequest(
  req: Request,
  options: {
    checkOrigin?: boolean;
    requireJson?: boolean;
    rateLimitBucket: string;
    rateLimitMax?: number;
  }
) {
  if (options.checkOrigin && !isAllowedOrigin(req)) {
    return {
      errorResponse: jsonError(
        "Cross-origin requests to this endpoint are not allowed.",
        403
      ),
    } as const;
  }

  let session: Awaited<ReturnType<typeof getRequestSession>>;
  try {
    session = await getRequestSession(req);
  } catch (error) {
    const safe = formatSafeErrorLog(error);
    console.error(
      `[api/auth] Session verification failed (${safe.name}): ${safe.message}`
    );
    return {
      errorResponse: jsonError(
        "Authentication service error. Please try again.",
        500
      ),
    } as const;
  }

  if (!session) {
    return {
      errorResponse: jsonError(
        "Authentication required. Please sign in to continue.",
        401
      ),
    } as const;
  }

  const rateLimit = await consumeRateLimit(req, {
    bucket: `${options.rateLimitBucket}:${session.user.id}`,
    limit: options.rateLimitMax ?? 120,
    windowMs: 60_000,
  });

  if (!rateLimit.allowed) {
    return {
      errorResponse: jsonError(
        "Too many requests. Please wait a moment and try again.",
        429,
        {
          "Retry-After": String(rateLimit.retryAfterSeconds),
          "X-RateLimit-Limit": String(rateLimit.limit),
          "X-RateLimit-Remaining": "0",
        }
      ),
    } as const;
  }

  if (options.requireJson) {
    const contentType = req.headers.get("content-type")?.toLowerCase() ?? "";
    if (!contentType.includes("application/json")) {
      return {
        errorResponse: jsonError(
          "Unsupported Content-Type. Expected application/json.",
          415
        ),
      } as const;
    }
  }

  return { session } as const;
}
