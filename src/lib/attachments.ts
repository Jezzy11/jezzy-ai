import type {
  AIModelInfo,
  AttachmentCompatibilityIssue,
  ConversationAttachmentCapacity,
  SupportedAttachmentMimeType,
} from "@/types/chat";

export const SUPPORTED_ATTACHMENT_MIME_TYPES: readonly SupportedAttachmentMimeType[] =
  [
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "text/csv",
    "text/plain",
  ] as const;

export const MAX_BYTES_BY_MIME_TYPE: Record<
  SupportedAttachmentMimeType,
  number
> = {
  "application/pdf": 25 * 1024 * 1024, // 25 MB
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    25 * 1024 * 1024, // 25 MB
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
    15 * 1024 * 1024, // 15 MB
  "text/csv": 15 * 1024 * 1024, // 15 MB
  "text/plain": 10 * 1024 * 1024, // 10 MB
  "image/jpeg": 10 * 1024 * 1024, // 10 MB
  "image/png": 10 * 1024 * 1024, // 10 MB
  "image/webp": 10 * 1024 * 1024, // 10 MB
};

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024; // Overall max (PDF/DOCX)
export const MAX_TOTAL_ATTACHMENT_BYTES = 50 * 1024 * 1024; // Per-message budget
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;
export const MAX_CONVERSATION_ATTACHMENTS = 15; // Configurable per-conversation count cap
export const MAX_CONVERSATION_ATTACHMENT_BYTES = 100 * 1024 * 1024; // 100 MB combined per conversation
export const MAX_MESSAGE_LENGTH = 8_000;
export const CHUNKED_UPLOAD_THRESHOLD_BYTES = 3 * 1024 * 1024; // Chunk files > 3 MB
export const UPLOAD_CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB chunks

export const FILE_INPUT_ACCEPT =
  ".jpg,.jpeg,.png,.webp,.pdf,.docx,.xlsx,.csv,.txt,image/jpeg,image/png,image/webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain";

const EXTENSION_TO_MIME: Record<string, SupportedAttachmentMimeType> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx":
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".csv": "text/csv",
  ".txt": "text/plain",
};

const GENERIC_CSV_FALLBACK_MIMES = new Set([
  "application/octet-stream",
  "application/csv",
  "text/x-csv",
  "application/x-csv",
  "application/vnd.ms-excel",
  "text/comma-separated-values",
]);

export function isImageAttachment(
  mediaType: SupportedAttachmentMimeType
): boolean {
  return mediaType.startsWith("image/");
}

export function isRagDocumentAttachment(
  mediaType: SupportedAttachmentMimeType
): boolean {
  return !isImageAttachment(mediaType);
}

export function getMaxBytesForMimeType(
  mediaType: SupportedAttachmentMimeType
): number {
  return MAX_BYTES_BY_MIME_TYPE[mediaType];
}

export function getFileFormatLabel(
  mediaType: SupportedAttachmentMimeType
): string {
  switch (mediaType) {
    case "application/pdf":
      return "PDF";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return "DOCX";
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
      return "XLSX";
    case "text/csv":
      return "CSV";
    case "text/plain":
      return "TXT";
    case "image/jpeg":
    case "image/png":
    case "image/webp":
      return "Image";
  }
}

export function resolveSupportedMimeType(
  mimeType: string | undefined,
  filename: string
): SupportedAttachmentMimeType | null {
  const normalizedMime = (mimeType ?? "").toLowerCase().trim().split(";")[0].trim();
  const lowerName = filename.toLowerCase().trim();

  if (
    SUPPORTED_ATTACHMENT_MIME_TYPES.includes(
      normalizedMime as SupportedAttachmentMimeType
    )
  ) {
    // Allow .csv files browsers report as text/plain when extension is .csv.
    if (normalizedMime === "text/plain" && lowerName.endsWith(".csv")) {
      return "text/csv";
    }
    return normalizedMime as SupportedAttachmentMimeType;
  }

  // Some OS/browsers report CSV as application/vnd.ms-excel or octet-stream.
  if (
    lowerName.endsWith(".csv") &&
    (!normalizedMime || GENERIC_CSV_FALLBACK_MIMES.has(normalizedMime))
  ) {
    return "text/csv";
  }

  if (normalizedMime && normalizedMime !== "application/octet-stream") {
    return null;
  }

  for (const [ext, mappedMime] of Object.entries(EXTENSION_TO_MIME)) {
    if (lowerName.endsWith(ext)) {
      return mappedMime;
    }
  }

  return null;
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[/\\?%*:|"<>]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "attachment";
  return cleaned.slice(0, 120);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error(`Could not read file "${file.name}".`));
        return;
      }
      const commaIndex = reader.result.indexOf(",");
      if (commaIndex === -1) {
        reject(new Error(`Could not encode file "${file.name}".`));
        return;
      }
      resolve(reader.result.slice(commaIndex + 1));
    };
    reader.onerror = () => {
      reject(new Error(`Could not read file "${file.name}".`));
    };
    reader.readAsDataURL(file);
  });
}

export function computeConversationAttachmentCapacity(
  usedCount: number,
  usedBytes: number,
  maxCount = MAX_CONVERSATION_ATTACHMENTS,
  maxBytes = MAX_CONVERSATION_ATTACHMENT_BYTES
): ConversationAttachmentCapacity {
  return {
    usedCount,
    usedBytes,
    maxCount,
    maxBytes,
    remainingCount: Math.max(0, maxCount - usedCount),
    remainingBytes: Math.max(0, maxBytes - usedBytes),
  };
}

/**
 * Checks whether an attachment can be processed under the selected provider and model.
 * Non-image documents (PDF, DOCX, XLSX, CSV, TXT) are processed through server-side RAG
 * text retrieval so they remain compatible across all text providers.
 */
export function checkAttachmentModelCompatibility(
  attachment: {
    id: string;
    name: string;
    mediaType: SupportedAttachmentMimeType;
    size: number;
    documentId?: string;
    isLocalFileUnavailable?: boolean;
  },
  providerLabel: string,
  modelInfo: AIModelInfo,
  location: "pending" | "conversation"
): AttachmentCompatibilityIssue | null {
  if (!isImageAttachment(attachment.mediaType)) {
    if (!modelInfo.capabilities.supportsRagTextContext) {
      return {
        attachmentId: attachment.id,
        fileName: attachment.name,
        location,
        category: "provider-limit",
        reason: `${providerLabel} (${modelInfo.label}) does not support retrieved document context for "${attachment.name}".`,
      };
    }
    return null;
  }

  if (attachment.isLocalFileUnavailable) {
    return null;
  }

  const caps = modelInfo.capabilities;
  if (!caps.supportsImages) {
    return {
      attachmentId: attachment.id,
      fileName: attachment.name,
      location,
      category: "provider-limit",
      reason: `${providerLabel} (${modelInfo.label}) does not support image attachments ("${attachment.name}").`,
    };
  }

  if (
    !caps.supportedImageMimeTypes.includes(
      attachment.mediaType as "image/jpeg" | "image/png" | "image/webp"
    )
  ) {
    return {
      attachmentId: attachment.id,
      fileName: attachment.name,
      location,
      category: "provider-limit",
      reason: `${providerLabel} (${modelInfo.label}) does not accept ${attachment.mediaType} images ("${attachment.name}").`,
    };
  }

  if (attachment.size > caps.maxDirectImageBytes) {
    return {
      attachmentId: attachment.id,
      fileName: attachment.name,
      location,
      category: "provider-limit",
      reason: `${providerLabel} (${modelInfo.label}) limits direct images to ${formatFileSize(caps.maxDirectImageBytes)} raw (${formatFileSize(attachment.size)} in "${attachment.name}").`,
    };
  }

  return null;
}
