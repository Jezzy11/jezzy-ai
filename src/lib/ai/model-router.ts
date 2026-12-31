import {
  AI_PROVIDERS,
  getConfiguredProviders,
  ProviderConfigurationError,
} from "@/lib/ai/providers";
import type { ValidatedChatMessage } from "@/lib/ai/chat-request";
import type {
  AIModelInfo,
  AIProviderId,
  AutoModelRoutingInfo,
} from "@/types/chat";

export type TaskComplexityTier = "lightweight" | "balanced" | "complex";

export interface AutoModelSelectionResult {
  providerId: AIProviderId;
  modelInfo: AIModelInfo;
  complexity: TaskComplexityTier;
  reason: string;
}

interface RequestMediaProfile {
  imageCount: number;
  maxImageBytes: number;
  imageMimeTypes: Set<string>;
  hasPdf: boolean;
  estimatedInputTokens: number;
}

const COMPLEX_INTENT_PATTERN =
  /\b(architect|architecture|analyze|analysis|compare|comparison|debug|diagnose|design|refactor|optimize|algorithm|multi[- ]step|step[- ]by[- ]step|proof|derive|synthesize|trade[- ]?off|security|audit|strategy|plan|implement|typescript|sql|database|schema)\b/i;

const BALANCED_INTENT_PATTERN =
  /\b(explain|how does|how do|why does|why do|summarize|summary|write|draft|review|convert|example|tutorial|help me)\b/i;

function inspectRequestMediaProfile(
  messages: ValidatedChatMessage[],
  latestUserText: string
): RequestMediaProfile {
  let imageCount = 0;
  let maxImageBytes = 0;
  const imageMimeTypes = new Set<string>();
  let hasPdf = false;
  let totalChars = latestUserText.length;

  for (const msg of messages) {
    if (typeof msg.content === "string") {
      totalChars += msg.content.length;
      continue;
    }
    for (const part of msg.content) {
      if (part.type === "text") {
        totalChars += part.text.length;
      } else if (part.type === "file") {
        if (part.mediaType.startsWith("image/")) {
          imageCount += 1;
          imageMimeTypes.add(part.mediaType);
          const byteLen =
            part.data instanceof Uint8Array
              ? part.data.byteLength
              : typeof part.data === "string"
                ? Math.ceil((part.data.length * 3) / 4)
                : 0;
          maxImageBytes = Math.max(maxImageBytes, byteLen);
        } else if (part.mediaType === "application/pdf") {
          hasPdf = true;
        }
      }
    }
  }

  return {
    imageCount,
    maxImageBytes,
    imageMimeTypes,
    hasPdf,
    estimatedInputTokens: Math.ceil(totalChars / 4),
  };
}

function modelSupportsRequest(
  model: AIModelInfo,
  profile: RequestMediaProfile
): boolean {
  const caps = model.capabilities;
  if (profile.imageCount > 0) {
    if (!caps.supportsImages) return false;
    if (profile.imageCount > caps.maxImagesPerRequest) return false;
    if (profile.maxImageBytes > caps.maxDirectImageBytes) return false;
    for (const mime of profile.imageMimeTypes) {
      if (
        !caps.supportedImageMimeTypes.includes(
          mime as (typeof caps.supportedImageMimeTypes)[number]
        )
      ) {
        return false;
      }
    }
  }
  if (profile.hasPdf && !caps.supportsPdf) {
    return false;
  }
  if (profile.estimatedInputTokens > caps.contextWindowTokens * 0.85) {
    return false;
  }
  return true;
}

export function classifyTaskComplexity(input: {
  latestUserText: string;
  messageCount: number;
  hasRagDocuments: boolean;
  mediaProfile: RequestMediaProfile;
}): TaskComplexityTier {
  const text = input.latestUserText.trim();
  const hasMultiLineSteps =
    (text.match(/\n/g)?.length ?? 0) >= 3 ||
    /\b1[.)]\s+[\s\S]+\b2[.)]\s+/.test(text) ||
    (text.match(/\?/g)?.length ?? 0) >= 3;

  if (
    hasMultiLineSteps ||
    text.length >= 450 ||
    input.mediaProfile.imageCount > 0 ||
    input.mediaProfile.hasPdf ||
    input.messageCount >= 10 ||
    (input.hasRagDocuments && text.length >= 140) ||
    COMPLEX_INTENT_PATTERN.test(text)
  ) {
    return "complex";
  }

  if (
    text.length >= 140 ||
    input.messageCount >= 4 ||
    input.hasRagDocuments ||
    BALANCED_INTENT_PATTERN.test(text)
  ) {
    return "balanced";
  }

  return "lightweight";
}

// Ordered model preferences per provider and complexity tier using ONLY allowlisted IDs.
const PROVIDER_TIER_MODEL_ORDER: Record<
  AIProviderId,
  Record<TaskComplexityTier, readonly string[]>
> = {
  google: {
    complex: [
      "gemini-3.7-flash",
      "gemini-3.6-flash",
      "gemini-3.5-flash",
      "gemini-3.5-flash-lite",
    ],
    balanced: [
      "gemini-3.5-flash-lite",
      "gemini-3.5-flash",
      "gemini-3.6-flash",
      "gemini-3.7-flash",
    ],
    lightweight: [
      "gemini-3.5-flash-lite",
      "gemini-3.5-flash",
      "gemini-3.6-flash",
      "gemini-3.7-flash",
    ],
  },
  openai: {
    complex: ["gpt-5", "gpt-4.1", "gpt-4o", "gpt-5-mini", "gpt-4.1-mini"],
    balanced: ["gpt-5-mini", "gpt-4.1", "gpt-4o", "gpt-4.1-mini", "gpt-4o-mini"],
    lightweight: ["gpt-4.1-mini", "gpt-4o-mini", "gpt-5-mini", "gpt-4o"],
  },
  anthropic: {
    complex: [
      "claude-opus-4-6",
      "claude-sonnet-4-6",
      "claude-sonnet-4-5",
      "claude-haiku-4-5",
    ],
    balanced: [
      "claude-sonnet-4-6",
      "claude-sonnet-4-5",
      "claude-haiku-4-5",
      "claude-opus-4-6",
    ],
    lightweight: [
      "claude-haiku-4-5",
      "claude-sonnet-4-5",
      "claude-sonnet-4-6",
      "claude-opus-4-6",
    ],
  },
};

const TIER_REASON: Record<TaskComplexityTier, string> = {
  lightweight: "Fast lightweight model for a direct question",
  balanced: "Balanced model for clear everyday reasoning",
  complex: "Higher-capability model for deeper reasoning, files, or long context",
};

/**
 * Chooses the best configured & capability-compatible model when the user opts
 * into Auto mode. Never switches away from a user's manual pick outside Auto mode.
 */
export function selectAutoModelForTask(input: {
  preferredProvider: AIProviderId;
  latestUserText: string;
  messages: ValidatedChatMessage[];
  hasRagDocuments: boolean;
}): AutoModelSelectionResult {
  const configuredProviders = getConfiguredProviders();
  if (configuredProviders.length === 0) {
    const preferred = AI_PROVIDERS[input.preferredProvider];
    throw new ProviderConfigurationError(
      preferred.id,
      preferred.apiKeyEnvVar,
      `No AI providers are configured on the server. Add ${preferred.apiKeyEnvVar} in .env.local to enable chat.`
    );
  }

  const orderedProviders: AIProviderId[] = configuredProviders.includes(
    input.preferredProvider
  )
    ? [
        input.preferredProvider,
        ...configuredProviders.filter((id) => id !== input.preferredProvider),
      ]
    : configuredProviders;

  const mediaProfile = inspectRequestMediaProfile(
    input.messages,
    input.latestUserText
  );
  const complexity = classifyTaskComplexity({
    latestUserText: input.latestUserText,
    messageCount: input.messages.length,
    hasRagDocuments: input.hasRagDocuments,
    mediaProfile,
  });

  for (const providerId of orderedProviders) {
    const providerDef = AI_PROVIDERS[providerId];
    const tierOrder = PROVIDER_TIER_MODEL_ORDER[providerId][complexity];
    for (const candidateModelId of tierOrder) {
      const modelInfo = providerDef.models.find(
        (m) => m.id === candidateModelId
      );
      if (modelInfo && modelSupportsRequest(modelInfo, mediaProfile)) {
        return {
          providerId,
          modelInfo,
          complexity,
          reason: TIER_REASON[complexity],
        };
      }
    }
    // Fallback to any configured model in this provider that supports the request media.
    for (const modelInfo of providerDef.models) {
      if (modelSupportsRequest(modelInfo, mediaProfile)) {
        return {
          providerId,
          modelInfo,
          complexity,
          reason: TIER_REASON[complexity],
        };
      }
    }
  }

  // No configured model matched every media/context constraint; fall back cleanly to first default.
  const fallbackProviderId = orderedProviders[0];
  const fallbackDef = AI_PROVIDERS[fallbackProviderId];
  const fallbackModel =
    fallbackDef.models.find((m) => m.id === fallbackDef.defaultModelId) ??
    fallbackDef.models[0];

  return {
    providerId: fallbackProviderId,
    modelInfo: fallbackModel,
    complexity,
    reason: TIER_REASON[complexity],
  };
}

export function toAutoRoutingMetadata(
  selection: AutoModelSelectionResult
): AutoModelRoutingInfo {
  return {
    providerId: selection.providerId,
    providerLabel: AI_PROVIDERS[selection.providerId].label,
    modelId: selection.modelInfo.id,
    modelLabel: selection.modelInfo.label,
    reason: selection.reason,
  };
}
