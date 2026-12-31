import {
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  toUIMessageStream,
} from "ai";
import { NextResponse } from "next/server";
import {
  DOCUMENT_RAG_INSTRUCTIONS,
  formatAIErrorMessage,
  JEZZY_SYSTEM_PROMPT,
  MEMORY_AND_CROSS_CONVERSATION_INSTRUCTIONS,
  parseAndValidateChatRequest,
  RequestValidationError,
} from "@/lib/ai/chat-request";
import { prepareConversationContext } from "@/lib/ai/context-manager";
import {
  selectAutoModelForTask,
  toAutoRoutingMetadata,
} from "@/lib/ai/model-router";
import { WEB_SEARCH_INSTRUCTIONS } from "@/lib/ai/prompts";
import {
  AI_PROVIDERS,
  getLanguageModel,
  ModelValidationError,
  ProviderConfigurationError,
} from "@/lib/ai/providers";
import { consumeRateLimit } from "@/lib/ai/rate-limit";
import { buildJezzyChatTools } from "@/lib/ai/tools";
import { formatSafeErrorLog } from "@/lib/api-security";
import { getRequestSession } from "@/lib/auth-session";
import { verifyUserConversationOwnership } from "@/lib/db/conversations";
import {
  retrieveCrossConversationContext,
  shouldRetrieveCrossConversationContext,
} from "@/lib/memory/cross-conversation";
import {
  captureRelevantMemoriesFromTurn,
  retrieveRelevantUserMemories,
} from "@/lib/memory/service";
import { retrieveRagContext } from "@/lib/rag/retrieval";
import type {
  AutoModelRoutingInfo,
  GeneratedFileArtifact,
  WebSourceCitation,
} from "@/types/chat";

const CHAT_RATE_LIMIT = {
  bucket: "api-chat",
  limit: 20,
  windowMs: 60_000,
} as const;

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
} as const;

export const maxDuration = 60;

function isAllowedOrigin(req: Request): boolean {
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

export async function POST(req: Request) {
  if (!isAllowedOrigin(req)) {
    return NextResponse.json(
      { error: "Cross-origin requests to this endpoint are not allowed." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  let step: "session" | "rate_limit" | "chat_handler" = "session";

  try {
    const session = await getRequestSession(req);
    if (!session) {
      return NextResponse.json(
        { error: "Authentication required. Please sign in to continue." },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    step = "rate_limit";
    const rateLimit = await consumeRateLimit(req, {
      ...CHAT_RATE_LIMIT,
      bucket: `api-chat:${session.user.id}`,
    });

    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a moment and try again." },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": String(rateLimit.retryAfterSeconds),
            "X-RateLimit-Limit": String(rateLimit.limit),
            "X-RateLimit-Remaining": "0",
          },
        }
      );
    }

    const contentType = req.headers.get("content-type")?.toLowerCase() ?? "";
    if (!contentType.includes("application/json")) {
      return NextResponse.json(
        { error: "Unsupported Content-Type. Expected application/json." },
        { status: 415, headers: NO_STORE_HEADERS }
      );
    }

    step = "chat_handler";
    const {
      providerId,
      modelId,
      selectionMode,
      conversationId,
      latestUserText,
      messages,
    } = await parseAndValidateChatRequest(req, session.user.id);
    if (conversationId) {
      const ownsConversation = await verifyUserConversationOwnership(
        session.user.id,
        conversationId
      );
      if (!ownsConversation) {
        return NextResponse.json(
          { error: "Conversation not found." },
          { status: 404, headers: NO_STORE_HEADERS }
        );
      }
    }

    const [ragContext, newlyCapturedMemories] = await Promise.all([
      retrieveRagContext({
        userId: session.user.id,
        conversationId,
        query: latestUserText,
        maxContextChars:
          selectionMode === "auto"
            ? 24_000
            : getLanguageModel(providerId, modelId).modelInfo.capabilities
                .ragContextCharBudget,
      }),
      captureRelevantMemoriesFromTurn(
        session.user.id,
        conversationId,
        latestUserText
      ),
    ]);

    const memoryRetrieval = await retrieveRelevantUserMemories(
      session.user.id,
      latestUserText
    );
    const crossConversationContext = await retrieveCrossConversationContext({
      userId: session.user.id,
      currentConversationId: conversationId,
      query: latestUserText,
      memoryEnabled: memoryRetrieval.memoryEnabled,
      activeMessageCount: messages.length,
    });

    let activeProviderId = providerId;
    let activeModelId = modelId;
    let autoRouting: AutoModelRoutingInfo | undefined;
    let complexityTier: "lightweight" | "balanced" | "complex" | undefined;

    if (selectionMode === "auto") {
      const autoSelection = selectAutoModelForTask({
        preferredProvider: providerId,
        latestUserText,
        messages,
        hasRagDocuments:
          ragContext.hasDocuments || crossConversationContext.hasContext,
      });
      activeProviderId = autoSelection.providerId;
      activeModelId = autoSelection.modelInfo.id;
      complexityTier = autoSelection.complexity;
      autoRouting = toAutoRoutingMetadata(autoSelection);
    }

    const providerLabel = AI_PROVIDERS[activeProviderId].label;
    const { model, modelInfo } = getLanguageModel(
      activeProviderId,
      activeModelId
    );

    const preparedContext = prepareConversationContext(messages, modelInfo);

    const promptSections = [JEZZY_SYSTEM_PROMPT];
    if (preparedContext.historySummaryPrompt) {
      promptSections.push(preparedContext.historySummaryPrompt);
    }
    if (!memoryRetrieval.memoryEnabled) {
      if (shouldRetrieveCrossConversationContext(latestUserText, messages.length)) {
        promptSections.push(
          `<memory_status>Memory and cross-conversation recall are currently disabled in this user's Memory settings. Do not claim every conversation inherently starts fresh; instead let them know Memory is currently turned off and can be enabled in Memory settings.</memory_status>`
        );
      }
    } else if (
      memoryRetrieval.promptContext ||
      crossConversationContext.hasContext ||
      crossConversationContext.searched
    ) {
      promptSections.push(MEMORY_AND_CROSS_CONVERSATION_INSTRUCTIONS);
      if (memoryRetrieval.promptContext) {
        promptSections.push(memoryRetrieval.promptContext);
      }
      if (crossConversationContext.hasContext) {
        promptSections.push(crossConversationContext.promptContext);
      }
    }
    if (ragContext.hasDocuments) {
      promptSections.push(DOCUMENT_RAG_INSTRUCTIONS, ragContext.promptContext);
    }
    promptSections.push(WEB_SEARCH_INSTRUCTIONS);
    const systemPrompt = promptSections.join("\n\n");

    const collectedWebSources: WebSourceCitation[] = [];
    const collectedGeneratedFiles: GeneratedFileArtifact[] = [];
    let learnedDocumentsCount = 0;

    const activeTools = buildJezzyChatTools({
      userId: session.user.id,
      conversationId,
      onWebSourcesCollected: (sources) => {
        for (const s of sources) {
          if (collectedWebSources.length < 12) {
            collectedWebSources.push(s);
          }
        }
      },
      onGeneratedFileCollected: (artifact) => {
        if (collectedGeneratedFiles.length < 8) {
          collectedGeneratedFiles.push(artifact);
        }
      },
      onDocumentsLearned: (docIds) => {
        learnedDocumentsCount = docIds.length;
      },
    });

    const isGoogleThinkingModel =
      activeProviderId === "google" && activeModelId !== "gemini-3.5-flash-lite";
    const maxOutputTokens = Math.min(
      8_192,
      Math.max(2_048, Math.floor(modelInfo.capabilities.contextWindowTokens * 0.05))
    );
    const timeoutSignal = AbortSignal.timeout(55_000);
    const combinedAbortSignal =
      typeof AbortSignal.any === "function"
        ? AbortSignal.any([req.signal, timeoutSignal])
        : req.signal;

    const result = streamText({
      model,
      system: systemPrompt,
      messages: preparedContext.messages,
      tools: activeTools,
      stopWhen: stepCountIs(8),
      maxRetries: 1,
      maxOutputTokens,
      ...(isGoogleThinkingModel
        ? {
            providerOptions: {
              google: {
                thinkingConfig: {
                  thinkingLevel: complexityTier === "complex" ? "medium" : "low",
                },
              },
            },
          }
        : {}),
      abortSignal: combinedAbortSignal,
    });

    return createUIMessageStreamResponse({
      headers: {
        ...NO_STORE_HEADERS,
        "X-RateLimit-Limit": String(rateLimit.limit),
        "X-RateLimit-Remaining": String(rateLimit.remaining),
      },
      stream: toUIMessageStream({
        stream: result.stream,
        messageMetadata: ({ part }) => {
          if (part.type === "start") {
            const meta: Record<string, unknown> = {};
            if (ragContext.citations.length > 0) {
              meta.ragSources = ragContext.citations;
            }
            if (autoRouting) {
              meta.modelRouting = autoRouting;
            }
            if (newlyCapturedMemories.length > 0) {
              meta.savedMemoriesCount = newlyCapturedMemories.length;
            }
            return Object.keys(meta).length > 0 ? meta : undefined;
          }
          if (part.type === "finish") {
            const finishMeta: Record<string, unknown> = {};
            if (collectedWebSources.length > 0) {
              finishMeta.webSources = collectedWebSources;
            }
            if (collectedGeneratedFiles.length > 0) {
              finishMeta.generatedFiles = collectedGeneratedFiles;
            }
            if (learnedDocumentsCount > 0) {
              finishMeta.learnedDocumentsCount = learnedDocumentsCount;
            }
            return Object.keys(finishMeta).length > 0 ? finishMeta : undefined;
          }
          return undefined;
        },
        onError: (error) => formatAIErrorMessage(error, providerLabel),
      }),
    });
  } catch (error) {
    if (error instanceof RequestValidationError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: NO_STORE_HEADERS }
      );
    }

    if (error instanceof ModelValidationError) {
      return NextResponse.json(
        { error: error.message },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (error instanceof ProviderConfigurationError) {
      return NextResponse.json(
        {
          error: error.message,
          provider: error.providerId,
        },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    const safe = formatSafeErrorLog(error);
    console.error(
      `[api/chat] Unexpected request failure [step=${step}] (${safe.name}): ${safe.message}`
    );

    return NextResponse.json(
      { error: "An unexpected error occurred while processing your request." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
