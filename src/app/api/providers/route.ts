import { connection, NextResponse } from "next/server";
import {
  MAX_CONVERSATION_ATTACHMENT_BYTES,
  MAX_CONVERSATION_ATTACHMENTS,
} from "@/lib/attachments";
import {
  ALLOWED_PROVIDERS,
  DEFAULT_AI_PROVIDER,
  getProviderEnvStatus,
} from "@/lib/ai/providers";
import { consumeRateLimit } from "@/lib/ai/rate-limit";
import { getRequestSession } from "@/lib/auth-session";

const PROVIDERS_RATE_LIMIT = {
  bucket: "api-providers",
  limit: 60,
  windowMs: 60_000,
} as const;

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
} as const;

export async function GET(req: Request) {
  // Opt into dynamic rendering so runtime .env.local updates are reflected immediately.
  await connection();

  const session = await getRequestSession(req);
  if (!session) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const rateLimit = await consumeRateLimit(req, {
    ...PROVIDERS_RATE_LIMIT,
    bucket: `api-providers:${session.user.id}`,
  });
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rateLimit.retryAfterSeconds),
        },
      }
    );
  }

  const providers = ALLOWED_PROVIDERS.map((providerId) => {
    const status = getProviderEnvStatus(providerId);
    return {
      id: status.id,
      label: status.label,
      isConfigured: status.isConfigured,
      defaultModelId: status.defaultModelId,
      models: status.models,
    };
  });

  return NextResponse.json(
    {
      providers,
      defaultProvider: DEFAULT_AI_PROVIDER,
      conversationLimits: {
        maxAttachments: MAX_CONVERSATION_ATTACHMENTS,
        maxTotalBytes: MAX_CONVERSATION_ATTACHMENT_BYTES,
      },
    },
    {
      headers: NO_STORE_HEADERS,
    }
  );
}
