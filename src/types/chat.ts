export type MessageRole = "user" | "assistant";

export type ChatHistoryGroup =
  | "Today"
  | "Yesterday"
  | "Previous 7 Days"
  | "Older";

export type SupportedAttachmentMimeType =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "application/pdf"
  | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  | "text/csv"
  | "text/plain";

export type DocumentScope = "draft" | "conversation" | "saved";
export type DocumentProcessingStatus = "processing" | "ready" | "failed";
export type ModelSelectionMode = "manual" | "auto";
export type MemoryCategory =
  | "profile"
  | "preference"
  | "project"
  | "constraint"
  | "general";

export interface UserMemoryItem {
  id: string;
  content: string;
  category: MemoryCategory;
  sourceConversationId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface AutoModelRoutingInfo {
  providerId: AIProviderId;
  providerLabel: string;
  modelId: string;
  modelLabel: string;
  reason: string;
}

export interface DocumentSummaryInfo {
  id: string;
  title: string;
  fileName: string;
  mimeType: SupportedAttachmentMimeType;
  fileSize: number;
  scope: DocumentScope;
  conversationId: string | null;
  status: DocumentProcessingStatus;
  errorMessage: string | null;
  pageCount: number | null;
  sheetCount: number | null;
  chunkCount: number;
  charCount: number;
  summaryText: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface RagSourceCitation {
  documentId: string;
  documentName: string;
  scope: DocumentScope;
  pageStart: number | null;
  pageEnd: number | null;
  sectionTitle: string | null;
  rowStart: number | null;
  rowEnd: number | null;
}

export interface WebSourceCitation {
  title: string;
  url: string;
  snippet?: string;
  publishedDate: string | null;
  source: string;
}

export type GeneratedDocumentFormat =
  | "docx"
  | "pdf"
  | "xlsx"
  | "pptx"
  | "txt"
  | "md";

export interface GeneratedFileArtifact {
  id: string;
  kind: "document" | "image";
  format: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  downloadUrl: string;
  prompt?: string | null;
  createdAt: number;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mediaType: SupportedAttachmentMimeType;
  size: number;
  /** Linked RAG document ID when indexed on the server. */
  documentId?: string;
  documentScope?: DocumentScope;
  processingStatus?: DocumentProcessingStatus;
  /** Temporary server upload reference for session image vision payloads. */
  imageUploadId?: string;
  /** In-memory object URL for active session image previews (not persisted). */
  previewUrl?: string;
  /** True when restored without the original binary image file data. */
  isLocalFileUnavailable?: boolean;
}

export interface AttachmentUploadPayload {
  id: string;
  name: string;
  mediaType: SupportedAttachmentMimeType;
  size: number;
  /** Temporary server upload ID (preferred) or optional legacy base64 bytes. */
  imageUploadId?: string;
  dataBase64?: string;
}

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  attachments?: ChatAttachment[];
  citations?: RagSourceCitation[];
  webSources?: WebSourceCitation[];
  generatedFiles?: GeneratedFileArtifact[];
  createdAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  messageCount?: number;
  hasLoadedMessages?: boolean;
  searchSnippet?: string | null;
  createdAt: number;
  updatedAt: number;
}

export type AIProviderId = "google" | "openai" | "anthropic";

export interface AIModelCapabilities {
  supportsImages: boolean;
  supportsPdf: boolean;
  supportsRagTextContext: boolean;
  supportedImageMimeTypes: readonly ("image/jpeg" | "image/png" | "image/webp")[];
  /** Raw image byte cap compatible with the provider's API limits. */
  maxDirectImageBytes: number;
  /** Provider single-request payload cap. */
  maxDirectRequestBytes: number;
  /** Maximum direct image attachments included in a single model request. */
  maxImagesPerRequest: number;
  /** Official context window in tokens for the model. */
  contextWindowTokens: number;
  /** Safe character budget for retrieved RAG document snippets. */
  ragContextCharBudget: number;
}

export interface AIModelInfo {
  id: string;
  label: string;
  description: string;
  supportsImages: boolean;
  supportsPdf: boolean;
  capabilities: AIModelCapabilities;
}

export interface ConversationAttachmentCapacity {
  usedCount: number;
  usedBytes: number;
  maxCount: number;
  maxBytes: number;
  remainingCount: number;
  remainingBytes: number;
}

export interface AttachmentCompatibilityIssue {
  attachmentId: string;
  fileName: string;
  location: "pending" | "conversation";
  category: "provider-limit" | "jezzy-limit";
  reason: string;
}

export interface AIProviderStatusInfo {
  id: AIProviderId;
  label: string;
  isConfigured: boolean;
  defaultModelId: string;
  models: AIModelInfo[];
}

export const DEFAULT_AI_PROVIDER: AIProviderId = "google";

const STANDARD_IMAGE_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const DEFAULT_PROVIDER_STATUSES: AIProviderStatusInfo[] = [
  {
    id: "google",
    label: "Google Gemini",
    isConfigured: false,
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
          supportedImageMimeTypes: STANDARD_IMAGE_MIMES,
          maxDirectImageBytes: 10 * 1024 * 1024,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 1_048_576,
          ragContextCharBudget: 24_000,
        },
      },
    ],
  },
  {
    id: "openai",
    label: "OpenAI",
    isConfigured: false,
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
          supportedImageMimeTypes: STANDARD_IMAGE_MIMES,
          maxDirectImageBytes: 10 * 1024 * 1024,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 1_047_576,
          ragContextCharBudget: 24_000,
        },
      },
    ],
  },
  {
    id: "anthropic",
    label: "Anthropic Claude",
    isConfigured: false,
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
          supportedImageMimeTypes: STANDARD_IMAGE_MIMES,
          maxDirectImageBytes: 7_500_000,
          maxDirectRequestBytes: 50 * 1024 * 1024,
          maxImagesPerRequest: 10,
          contextWindowTokens: 200_000,
          ragContextCharBudget: 16_000,
        },
      },
    ],
  },
];
