import type { AssistantModelMessage, FilePart, TextPart, UserModelMessage } from "ai";
import {
  AttachmentValidationError,
  validateAndConvertAttachments,
} from "@/lib/ai/attachment-server";
import { MAX_MESSAGE_LENGTH } from "@/lib/attachments";
import {
  AI_PROVIDERS,
  ALLOWED_PROVIDERS,
  DEFAULT_AI_PROVIDER,
  getAllowedModelInfo,
  isValidModelForProvider,
  isValidProviderId,
  resolveProviderDefaultModelId,
  type AIModelInfo,
  type AIProviderId,
} from "@/lib/ai/providers";
import type { ModelSelectionMode } from "@/types/chat";
export {
  DOCUMENT_RAG_INSTRUCTIONS,
  JEZZY_SYSTEM_PROMPT,
  MEMORY_AND_CROSS_CONVERSATION_INSTRUCTIONS,
} from "@/lib/ai/prompts";
export { MAX_MESSAGE_LENGTH };

// Keep /api/chat payload compact since large documents are indexed via /api/documents/upload.
export const MAX_REQUEST_BYTES = 16 * 1024 * 1024;
export const MAX_MESSAGES = 100;
export const MAX_TOTAL_CHARS = 120_000;

export type ValidatedChatMessage = UserModelMessage | AssistantModelMessage;

export interface ValidatedChatRequest {
  providerId: AIProviderId;
  modelId: string;
  modelInfo: AIModelInfo;
  selectionMode: ModelSelectionMode;
  conversationId?: string;
  latestUserText: string;
  messages: ValidatedChatMessage[];
}

export class RequestValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "RequestValidationError";
    this.status = status;
  }
}

function extractMessageText(candidate: Record<string, unknown>): string | null {
  if (typeof candidate.content === "string") {
    return candidate.content.trim();
  }

  if (Array.isArray(candidate.parts)) {
    const textParts: string[] = [];
    for (const part of candidate.parts) {
      if (!part || typeof part !== "object" || Array.isArray(part)) {
        return null;
      }
      const typedPart = part as Record<string, unknown>;
      if (typedPart.type !== "text" || typeof typedPart.text !== "string") {
        return null;
      }
      textParts.push(typedPart.text);
    }
    return textParts.join("").trim();
  }

  return null;
}

/**
 * Parses and validates incoming chat API requests against size limits,
 * provider allowlist, attachment rules, and allowed message roles.
 */
export async function parseAndValidateChatRequest(
  req: Request,
  userId: string
): Promise<ValidatedChatRequest> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
      throw new RequestValidationError(
        `Request payload is too large. Maximum size is ${MAX_REQUEST_BYTES} bytes.`,
        413
      );
    }
  }

  const rawBody = await req.text();
  if (Buffer.byteLength(rawBody, "utf8") > MAX_REQUEST_BYTES) {
    throw new RequestValidationError(
      `Request payload is too large. Maximum size is ${MAX_REQUEST_BYTES} bytes.`,
      413
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new RequestValidationError("Invalid JSON request body.", 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new RequestValidationError("Request body must be a JSON object.", 400);
  }

  const payload = body as Record<string, unknown>;
  let conversationId: string | undefined;
  if (payload.conversationId !== undefined) {
    if (
      typeof payload.conversationId !== "string" ||
      !payload.conversationId.trim() ||
      payload.conversationId.trim().length > 128
    ) {
      throw new RequestValidationError("Invalid conversation identifier.", 400);
    }
    conversationId = payload.conversationId.trim();
  }

  const selectionMode: ModelSelectionMode =
    payload.selectionMode === "auto" ? "auto" : "manual";

  const rawProvider =
    payload.provider === undefined ? DEFAULT_AI_PROVIDER : payload.provider;

  if (!isValidProviderId(rawProvider)) {
    throw new RequestValidationError(
      `Unsupported AI provider. Allowed providers: ${ALLOWED_PROVIDERS.join(", ")}.`,
      400
    );
  }

  let resolvedModelId: string;
  if (payload.model === undefined || selectionMode === "auto") {
    resolvedModelId = resolveProviderDefaultModelId(rawProvider);
  } else {
    if (!isValidModelForProvider(rawProvider, payload.model)) {
      throw new RequestValidationError(
        "Unsupported model selected for the chosen AI provider.",
        400
      );
    }
    resolvedModelId = payload.model.trim();
  }

  const modelInfo = getAllowedModelInfo(rawProvider, resolvedModelId);
  if (!modelInfo) {
    throw new RequestValidationError(
      "Unsupported model selected for the chosen AI provider.",
      400
    );
  }

  if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
    throw new RequestValidationError(
      "Request must include a non-empty messages array.",
      400
    );
  }

  if (payload.messages.length > MAX_MESSAGES) {
    throw new RequestValidationError(
      `Too many messages in conversation. Maximum is ${MAX_MESSAGES}.`,
      400
    );
  }

  const validatedMessages: ValidatedChatMessage[] = [];
  let totalChars = 0;
  const providerLabel = AI_PROVIDERS[rawProvider].label;
  const imageTracking = { count: 0, totalBytes: 0 };

  for (const item of payload.messages) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new RequestValidationError(
        "Each message must be a valid object.",
        400
      );
    }

    const candidate = item as Record<string, unknown>;
    if (candidate.role !== "user" && candidate.role !== "assistant") {
      throw new RequestValidationError(
        "Invalid message role. Only 'user' and 'assistant' messages are allowed.",
        400
      );
    }

    const text = extractMessageText(candidate) ?? "";
    if (text.length > MAX_MESSAGE_LENGTH) {
      throw new RequestValidationError(
        `A message exceeds the maximum length of ${MAX_MESSAGE_LENGTH} characters.`,
        400
      );
    }

    totalChars += text.length;
    if (totalChars > MAX_TOTAL_CHARS) {
      throw new RequestValidationError(
        `Conversation exceeds the maximum total length of ${MAX_TOTAL_CHARS} characters.`,
        400
      );
    }

    if (candidate.role === "assistant") {
      if (!text) {
        throw new RequestValidationError("Messages cannot be empty.", 400);
      }
      validatedMessages.push({
        role: "assistant",
        content: text,
      });
      continue;
    }

    let attachmentParts: Array<FilePart | TextPart> = [];
    try {
      attachmentParts = await validateAndConvertAttachments(
        candidate.attachments,
        userId,
        rawProvider,
        providerLabel,
        modelInfo,
        imageTracking
      );
    } catch (error) {
      if (error instanceof AttachmentValidationError) {
        throw new RequestValidationError(error.message, error.status);
      }
      throw error;
    }

    if (!text && attachmentParts.length === 0) {
      throw new RequestValidationError("Messages cannot be empty.", 400);
    }

    if (attachmentParts.length === 0) {
      validatedMessages.push({
        role: "user",
        content: text,
      });
    } else {
      for (const part of attachmentParts) {
        if (part.type === "text") {
          totalChars += part.text.length;
        }
      }
      if (totalChars > MAX_TOTAL_CHARS) {
        throw new RequestValidationError(
          `Conversation exceeds the maximum total length of ${MAX_TOTAL_CHARS} characters.`,
          400
        );
      }

      const contentParts: Array<TextPart | FilePart> = [];
      for (const part of attachmentParts) {
        if (part.type === "file") {
          if (part.mediaType.startsWith("image/") && !modelInfo.supportsImages) {
            throw new RequestValidationError(
              `${modelInfo.label} does not support image attachments. Remove the image or choose another model.`,
              400
            );
          }
          if (
            part.mediaType === "application/pdf" &&
            !modelInfo.supportsPdf
          ) {
            throw new RequestValidationError(
              `${modelInfo.label} does not support PDF attachments. Remove the PDF or choose another model.`,
              400
            );
          }
        }
      }
      if (text) {
        contentParts.push({ type: "text", text });
      } else {
        contentParts.push({
          type: "text",
          text: "Please analyze the attached file(s).",
        });
      }
      contentParts.push(...attachmentParts);

      validatedMessages.push({
        role: "user",
        content: contentParts,
      });
    }
  }

  const lastMessage = validatedMessages[validatedMessages.length - 1];
  if (lastMessage.role !== "user") {
    throw new RequestValidationError(
      "The latest message in the conversation must be from the user.",
      400
    );
  }

  let latestUserText = "";
  if (typeof lastMessage.content === "string") {
    latestUserText = lastMessage.content;
  } else if (Array.isArray(lastMessage.content)) {
    latestUserText = lastMessage.content
      .filter((part): part is TextPart => part.type === "text")
      .map((part) => part.text)
      .join(" ")
      .trim();
  }

  return {
    providerId: rawProvider,
    modelId: modelInfo.id,
    modelInfo,
    selectionMode,
    ...(conversationId ? { conversationId } : {}),
    latestUserText,
    messages: validatedMessages,
  };
}

/**
 * Maps internal or upstream AI errors to safe, user-friendly messages.
 */
export function formatAIErrorMessage(
  error: unknown,
  providerLabel: string
): string {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    if (
      message.includes("api key") ||
      message.includes("x-api-key") ||
      message.includes("unauthorized") ||
      message.includes("401") ||
      message.includes("403") ||
      message.includes("authentication")
    ) {
      return `Authentication failed for ${providerLabel}. Please verify the server API key configuration.`;
    }
    if (
      message.includes("credit balance") ||
      message.includes("insufficient_quota") ||
      message.includes("billing")
    ) {
      return `${providerLabel} billing or credit quota is currently unavailable. Please check your provider account.`;
    }
    if (
      message.includes("high demand") ||
      message.includes("temporarily unavailable") ||
      message.includes("503")
    ) {
      return `${providerLabel} is temporarily experiencing high demand. Please try again or pick another model.`;
    }
    if (
      message.includes("rate limit") ||
      message.includes("quota") ||
      message.includes("overloaded") ||
      message.includes("429") ||
      message.includes("529")
    ) {
      return `${providerLabel} rate limit or quota exceeded. Please wait a moment and try again.`;
    }
    if (
      message.includes("model") &&
      (message.includes("not found") ||
        message.includes("not_found") ||
        message.includes("does not exist") ||
        message.includes("no longer available") ||
        message.includes("404"))
    ) {
      return `The selected model for ${providerLabel} was not found or is not available on your account.`;
    }
    if (
      message.includes("unsupported") ||
      message.includes("mime") ||
      message.includes("pdf") ||
      message.includes("document") ||
      message.includes("image") ||
      message.includes("file")
    ) {
      return `${providerLabel} could not process one of the attached files with this model. Please verify the file type and size.`;
    }
  }

  return `Unable to generate a response from ${providerLabel} right now. Please try again.`;
}
