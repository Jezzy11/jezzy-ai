import { parseJsonEventStream, uiMessageChunkSchema } from "ai";
import type {
  AIProviderId,
  AttachmentUploadPayload,
  AutoModelRoutingInfo,
  GeneratedFileArtifact,
  ModelSelectionMode,
  RagSourceCitation,
  WebSourceCitation,
} from "@/types/chat";

export class AuthenticationRequiredError extends Error {
  constructor(
    message = "Your session has expired. Please sign in to continue."
  ) {
    super(message);
    this.name = "AuthenticationRequiredError";
  }
}

export interface ChatRequestMessage {
  role: "user" | "assistant";
  content: string;
  attachments?: AttachmentUploadPayload[];
}

interface StreamChatOptions {
  providerId: AIProviderId;
  modelId?: string;
  selectionMode?: ModelSelectionMode;
  conversationId?: string;
  messages: ChatRequestMessage[];
  signal: AbortSignal;
  onTextDelta: (delta: string) => void;
  onCitations?: (citations: RagSourceCitation[]) => void;
  onWebSources?: (sources: WebSourceCitation[]) => void;
  onGeneratedFiles?: (files: GeneratedFileArtifact[]) => void;
  onModelRouting?: (routing: AutoModelRoutingInfo) => void;
  onMemoriesSaved?: (count: number) => void;
  onDocumentsLearned?: (count: number) => void;
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: unknown };
    if (typeof data.error === "string" && data.error.trim()) {
      return data.error;
    }
  } catch {
    // Fall back to status-based error message if body is not JSON.
  }

  if (response.status === 429) {
    return "Rate limit reached. Please wait a moment and try again.";
  }

  return `Request failed (${response.status}). Please try again.`;
}

function extractRagSources(metadata: unknown): RagSourceCitation[] {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return [];
  }
  const candidate = (metadata as { ragSources?: unknown }).ragSources;
  if (!Array.isArray(candidate)) return [];
  return candidate.filter(
    (item): item is RagSourceCitation =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as RagSourceCitation).documentId === "string" &&
      typeof (item as RagSourceCitation).documentName === "string"
  );
}

function extractModelRouting(metadata: unknown): AutoModelRoutingInfo | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return null;
  }
  const candidate = (metadata as { modelRouting?: unknown }).modelRouting;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return null;
  }
  const typed = candidate as Partial<AutoModelRoutingInfo>;
  if (
    typeof typed.providerId === "string" &&
    typeof typed.providerLabel === "string" &&
    typeof typed.modelId === "string" &&
    typeof typed.modelLabel === "string" &&
    typeof typed.reason === "string"
  ) {
    return typed as AutoModelRoutingInfo;
  }
  return null;
}

function extractWebSources(metadata: unknown): WebSourceCitation[] {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return [];
  }
  const candidate = (metadata as { webSources?: unknown }).webSources;
  if (!Array.isArray(candidate)) return [];
  return candidate.filter(
    (item): item is WebSourceCitation =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as WebSourceCitation).title === "string" &&
      typeof (item as WebSourceCitation).url === "string"
  );
}

function extractGeneratedFiles(metadata: unknown): GeneratedFileArtifact[] {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return [];
  }
  const candidate = (metadata as { generatedFiles?: unknown }).generatedFiles;
  if (!Array.isArray(candidate)) return [];
  return candidate.filter(
    (item): item is GeneratedFileArtifact =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as GeneratedFileArtifact).id === "string" &&
      typeof (item as GeneratedFileArtifact).fileName === "string" &&
      typeof (item as GeneratedFileArtifact).downloadUrl === "string"
  );
}

/**
 * Sends conversation messages to /api/chat and streams back text deltas
 * and grounded RAG source citations using the Vercel AI SDK UI stream protocol.
 */
export async function streamChatResponse({
  providerId,
  modelId,
  selectionMode = "manual",
  conversationId,
  messages,
  signal,
  onTextDelta,
  onCitations,
  onWebSources,
  onGeneratedFiles,
  onModelRouting,
  onMemoriesSaved,
  onDocumentsLearned,
}: StreamChatOptions): Promise<{
  fullText: string;
  citations: RagSourceCitation[];
  webSources: WebSourceCitation[];
  generatedFiles: GeneratedFileArtifact[];
  modelRouting: AutoModelRoutingInfo | null;
}> {
  let response: Response;

  try {
    response = await fetch("/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        provider: providerId,
        ...(modelId ? { model: modelId } : {}),
        selectionMode,
        ...(conversationId ? { conversationId } : {}),
        messages,
      }),
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new Error(
      "Unable to reach Jezzy AI right now. Please check your network connection and try again."
    );
  }

  if (!response.ok) {
    const message = await readErrorMessage(response);
    if (response.status === 401) {
      throw new AuthenticationRequiredError(message);
    }
    throw new Error(message);
  }

  if (!response.body) {
    throw new Error("The server returned an empty response stream.");
  }

  const parsedStream = parseJsonEventStream({
    stream: response.body,
    schema: uiMessageChunkSchema,
  });

  const reader = parsedStream.getReader();
  let fullText = "";
  let citations: RagSourceCitation[] = [];
  let webSources: WebSourceCitation[] = [];
  let generatedFiles: GeneratedFileArtifact[] = [];
  let modelRouting: AutoModelRoutingInfo | null = null;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      if (!value.success) {
        throw new Error("Received a malformed response stream from the server.");
      }

      const chunk = value.value;
      if (
        (chunk.type === "start" ||
          chunk.type === "finish" ||
          chunk.type === "message-metadata") &&
        chunk.messageMetadata !== undefined
      ) {
        const parsedSources = extractRagSources(chunk.messageMetadata);
        if (parsedSources.length > 0) {
          citations = parsedSources;
          onCitations?.(parsedSources);
        }
        const parsedWebSources = extractWebSources(chunk.messageMetadata);
        if (parsedWebSources.length > 0) {
          webSources = parsedWebSources;
          onWebSources?.(parsedWebSources);
        }
        const parsedFiles = extractGeneratedFiles(chunk.messageMetadata);
        if (parsedFiles.length > 0) {
          generatedFiles = parsedFiles;
          onGeneratedFiles?.(parsedFiles);
        }
        const parsedRouting = extractModelRouting(chunk.messageMetadata);
        if (parsedRouting) {
          modelRouting = parsedRouting;
          onModelRouting?.(parsedRouting);
        }
        const savedMemoriesCount = (
          chunk.messageMetadata as { savedMemoriesCount?: unknown }
        )?.savedMemoriesCount;
        if (typeof savedMemoriesCount === "number" && savedMemoriesCount > 0) {
          onMemoriesSaved?.(savedMemoriesCount);
        }
        const learnedDocumentsCount = (
          chunk.messageMetadata as { learnedDocumentsCount?: unknown }
        )?.learnedDocumentsCount;
        if (
          typeof learnedDocumentsCount === "number" &&
          learnedDocumentsCount > 0
        ) {
          onDocumentsLearned?.(learnedDocumentsCount);
        }
      } else if (chunk.type === "text-delta") {
        fullText += chunk.delta;
        onTextDelta(chunk.delta);
      } else if (chunk.type === "error") {
        throw new Error(
          chunk.errorText || "Failed to generate a response from the AI provider."
        );
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (!fullText.trim()) {
    throw new Error(
      "No response text was generated. Please check your provider configuration and try again."
    );
  }

  return {
    fullText,
    citations,
    webSources,
    generatedFiles,
    modelRouting,
  };
}
