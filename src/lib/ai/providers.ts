import { anthropic } from "@ai-sdk/anthropic";
import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import {
  DEFAULT_AI_PROVIDER,
  type AIModelCapabilities,
  type AIModelInfo,
  type AIProviderId,
} from "@/types/chat";

export {
  DEFAULT_AI_PROVIDER,
  type AIModelCapabilities,
  type AIModelInfo,
  type AIProviderId,
};

export interface AIProviderDefinition {
  id: AIProviderId;
  label: string;
  apiKeyEnvVar: string;
  modelEnvVar: string;
  defaultModelId: string;
  models: readonly AIModelInfo[];
  createModel: (modelId: string) => LanguageModel;
}

export interface AIProviderStatus {
  id: AIProviderId;
  label: string;
  hasApiKey: boolean;
  hasModel: boolean;
  isConfigured: boolean;
  defaultModelId: string;
  models: AIModelInfo[];
}

export class ProviderConfigurationError extends Error {
  readonly providerId: AIProviderId;
  readonly missingEnvVar: string;

  constructor(providerId: AIProviderId, missingEnvVar: string, message: string) {
    super(message);
    this.name = "ProviderConfigurationError";
    this.providerId = providerId;
    this.missingEnvVar = missingEnvVar;
  }
}

export class ModelValidationError extends Error {
  readonly providerId: AIProviderId;
  readonly modelId: string;

  constructor(providerId: AIProviderId, modelId: string, message: string) {
    super(message);
    this.name = "ModelValidationError";
    this.providerId = providerId;
    this.modelId = modelId;
  }
}

const SUPPORTED_IMAGE_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

/**
 * Verified capability profiles grounded in official provider documentation:
 * - Google Gemini (ai.google.dev): 1,048,576 input tokens for 3.5/3.6/3.7 Flash; inline media up to 100 MB (50 MB PDF); Jezzy caps images at 10 MB.
 * - OpenAI (platform.openai.com): GPT-4o / 4o-mini = 128k tokens; GPT-4.1 / 4.1-mini = 1,047,576 tokens; GPT-5 / 5-mini = 400k tokens; images up to 20 MB (Jezzy caps at 10 MB), 50 MB total request.
 * - Anthropic Claude (docs.anthropic.com / platform.claude.com): Sonnet 4.5 / Haiku 4.5 / Sonnet 4.6 = 200k tokens (default); Opus 4.6 = 1,000,000 tokens; direct API image limit is 10 MB base64-encoded (~7.5 MB raw).
 */
export const AI_PROVIDERS: Record<AIProviderId, AIProviderDefinition> = {
  google: {
    id: "google",
    label: "Google Gemini",
    apiKeyEnvVar: "GOOGLE_GENERATIVE_AI_API_KEY",
    modelEnvVar: "GOOGLE_MODEL",
    defaultModelId: "gemini-3.5-flash-lite",
    models: [
      {
        id: "gemini-3.5-flash-lite",
        label: "Gemini 3.5 Flash Lite",
        description: "Fast and lightweight for everyday chat",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 10 * 1024 * 1024,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 1_048_576,
          ragContextCharBudget: 24_000,
        },
      },
      {
        id: "gemini-3.5-flash",
        label: "Gemini 3.5 Flash",
        description: "Balanced speed and everyday reasoning",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 10 * 1024 * 1024,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 1_048_576,
          ragContextCharBudget: 24_000,
        },
      },
      {
        id: "gemini-3.6-flash",
        label: "Gemini 3.6 Flash",
        description: "Newer multimodal speed and capability",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 10 * 1024 * 1024,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 1_048_576,
          ragContextCharBudget: 24_000,
        },
      },
      {
        id: "gemini-3.7-flash",
        label: "Gemini 3.7 Flash",
        description: "Higher capability Flash reasoning",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 10 * 1024 * 1024,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 1_048_576,
          ragContextCharBudget: 24_000,
        },
      },
    ],
    createModel: (modelId) => google(modelId),
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    apiKeyEnvVar: "OPENAI_API_KEY",
    modelEnvVar: "OPENAI_MODEL",
    defaultModelId: "gpt-4.1-mini",
    models: [
      {
        id: "gpt-4.1-mini",
        label: "GPT-4.1 mini",
        description: "Fast everyday coding and chat",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 10 * 1024 * 1024,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 1_047_576,
          ragContextCharBudget: 24_000,
        },
      },
      {
        id: "gpt-4.1",
        label: "GPT-4.1",
        description: "Strong instruction following and coding",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 10 * 1024 * 1024,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 1_047_576,
          ragContextCharBudget: 24_000,
        },
      },
      {
        id: "gpt-4o-mini",
        label: "GPT-4o mini",
        description: "Compact and fast multimodal",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 10 * 1024 * 1024,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 128_000,
          ragContextCharBudget: 14_000,
        },
      },
      {
        id: "gpt-4o",
        label: "GPT-4o",
        description: "Versatile multimodal assistant",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 10 * 1024 * 1024,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 128_000,
          ragContextCharBudget: 14_000,
        },
      },
      {
        id: "gpt-5-mini",
        label: "GPT-5 mini",
        description: "Fast next-generation reasoning",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 10 * 1024 * 1024,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 400_000,
          ragContextCharBudget: 20_000,
        },
      },
      {
        id: "gpt-5",
        label: "GPT-5",
        description: "Flagship reasoning and analysis",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 10 * 1024 * 1024,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 400_000,
          ragContextCharBudget: 20_000,
        },
      },
    ],
    createModel: (modelId) => openai(modelId),
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic Claude",
    apiKeyEnvVar: "ANTHROPIC_API_KEY",
    modelEnvVar: "ANTHROPIC_MODEL",
    defaultModelId: "claude-sonnet-4-5",
    models: [
      {
        id: "claude-sonnet-4-5",
        label: "Claude Sonnet 4.5",
        description: "Balanced speed, writing, and code",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          // Direct Anthropic API enforces 10 MB base64-encoded (~7.5 MB raw binary).
          maxDirectImageBytes: 7_500_000,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 200_000,
          ragContextCharBudget: 16_000,
        },
      },
      {
        id: "claude-haiku-4-5",
        label: "Claude Haiku 4.5",
        description: "Fast, responsive everyday answers",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 7_500_000,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 200_000,
          ragContextCharBudget: 16_000,
        },
      },
      {
        id: "claude-sonnet-4-6",
        label: "Claude Sonnet 4.6",
        description: "Latest Sonnet for complex tasks",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 7_500_000,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 200_000,
          ragContextCharBudget: 16_000,
        },
      },
      {
        id: "claude-opus-4-6",
        label: "Claude Opus 4.6",
        description: "Highest depth for hard problems",
        supportsImages: true,
        supportsPdf: true,
        capabilities: {
          supportsImages: true,
          supportsPdf: true,
          supportsRagTextContext: true,
          supportedImageMimeTypes: SUPPORTED_IMAGE_MIMES,
          maxDirectImageBytes: 7_500_000,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 1_000_000,
          ragContextCharBudget: 24_000,
        },
      },
    ],
    createModel: (modelId) => anthropic(modelId),
  },
};

export const ALLOWED_PROVIDERS = Object.keys(AI_PROVIDERS) as AIProviderId[];

export function isValidProviderId(value: unknown): value is AIProviderId {
  return typeof value === "string" && Object.hasOwn(AI_PROVIDERS, value);
}

export function getAllowedModelInfo(
  providerId: AIProviderId,
  modelId: unknown
): AIModelInfo | null {
  if (typeof modelId !== "string") return null;
  const trimmed = modelId.trim();
  return (
    AI_PROVIDERS[providerId].models.find((model) => model.id === trimmed) ??
    null
  );
}

export function isValidModelForProvider(
  providerId: AIProviderId,
  modelId: unknown
): modelId is string {
  return getAllowedModelInfo(providerId, modelId) !== null;
}

export function resolveProviderDefaultModelId(providerId: AIProviderId): string {
  const provider = AI_PROVIDERS[providerId];
  const envModelId = process.env[provider.modelEnvVar]?.trim();
  if (envModelId && isValidModelForProvider(providerId, envModelId)) {
    return envModelId;
  }
  return provider.defaultModelId;
}

export function getProviderEnvStatus(
  providerId: AIProviderId
): AIProviderStatus {
  const provider = AI_PROVIDERS[providerId];
  const hasApiKey = Boolean(process.env[provider.apiKeyEnvVar]?.trim());
  const defaultModelId = resolveProviderDefaultModelId(providerId);

  return {
    id: provider.id,
    label: provider.label,
    hasApiKey,
    hasModel: Boolean(defaultModelId),
    isConfigured: hasApiKey && Boolean(defaultModelId),
    defaultModelId,
    models: [...provider.models],
  };
}

export function getConfiguredProviders(): AIProviderId[] {
  return ALLOWED_PROVIDERS.filter(
    (providerId) => getProviderEnvStatus(providerId).isConfigured
  );
}

/**
 * Resolves a Vercel AI SDK LanguageModel and metadata for the requested
 * allowlisted provider and model using server-side credentials.
 */
export function getLanguageModel(
  providerId: AIProviderId,
  requestedModelId?: string
): {
  model: LanguageModel;
  modelInfo: AIModelInfo;
} {
  const provider = AI_PROVIDERS[providerId];
  const apiKey = process.env[provider.apiKeyEnvVar]?.trim();

  if (!apiKey) {
    throw new ProviderConfigurationError(
      providerId,
      provider.apiKeyEnvVar,
      `${provider.label} is not configured on the server. Add ${provider.apiKeyEnvVar} to .env.local to enable it.`
    );
  }

  const targetModelId =
    requestedModelId !== undefined
      ? requestedModelId.trim()
      : resolveProviderDefaultModelId(providerId);

  const modelInfo = getAllowedModelInfo(providerId, targetModelId);
  if (!modelInfo) {
    throw new ModelValidationError(
      providerId,
      targetModelId,
      `Unsupported model selected for ${provider.label}.`
    );
  }

  return {
    model: provider.createModel(modelInfo.id),
    modelInfo,
  };
}
