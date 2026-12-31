import type { FilePart, TextPart } from "ai";
import {
  formatFileSize,
  getMaxBytesForMimeType,
  isImageAttachment,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_TOTAL_ATTACHMENT_BYTES,
  resolveSupportedMimeType,
  sanitizeFilename,
} from "@/lib/attachments";
import { readUserTempImage } from "@/lib/rag/upload-storage";
import type {
  AIModelInfo,
  AIProviderId,
  SupportedAttachmentMimeType,
} from "@/types/chat";

const MAX_TEXT_FILE_CHARS = 40_000;
const MAX_INLINE_BASE64_BYTES = 10 * 1024 * 1024;
const MAX_BASE64_LENGTH = Math.ceil((MAX_INLINE_BASE64_BYTES * 4) / 3) + 64;
const utf8FatalDecoder = new TextDecoder("utf-8", { fatal: true });

export class AttachmentValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "AttachmentValidationError";
    this.status = status;
  }
}

function matchesMagicBytes(
  buffer: Buffer,
  mediaType: SupportedAttachmentMimeType
): boolean {
  switch (mediaType) {
    case "image/jpeg":
      return (
        buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
      );
    case "image/png":
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case "image/webp":
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
      );
    case "application/pdf":
      return (
        buffer.length >= 5 &&
        buffer.subarray(0, 5).toString("ascii") === "%PDF-"
      );
    case "text/plain":
    case "text/csv":
      if (buffer.includes(0)) return false;
      try {
        utf8FatalDecoder.decode(buffer);
        return true;
      } catch {
        return false;
      }
    default:
      return false;
  }
}

function decodeBase64Safely(rawBase64: string, filename: string): Buffer {
  const cleaned = rawBase64.replace(/\s+/g, "");
  if (cleaned.length > MAX_BASE64_LENGTH) {
    throw new AttachmentValidationError(
      `Inline attachment "${filename}" exceeds the 10 MB inline limit.`,
      413
    );
  }
  if (!cleaned || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    throw new AttachmentValidationError(
      `Attachment "${filename}" has invalid file encoding.`
    );
  }

  const buffer = Buffer.from(cleaned, "base64");
  if (buffer.length === 0) {
    throw new AttachmentValidationError(`Attachment "${filename}" is empty.`);
  }
  return buffer;
}

function assertProviderAcceptsImage(
  providerLabel: string,
  modelInfo: AIModelInfo,
  filename: string,
  mediaType: SupportedAttachmentMimeType,
  byteSize: number
): void {
  const caps = modelInfo.capabilities;
  if (!caps.supportsImages) {
    throw new AttachmentValidationError(
      `${providerLabel} (${modelInfo.label}) does not support image attachments.`,
      400
    );
  }
  if (
    !caps.supportedImageMimeTypes.includes(
      mediaType as "image/jpeg" | "image/png" | "image/webp"
    )
  ) {
    throw new AttachmentValidationError(
      `${providerLabel} (${modelInfo.label}) does not support ${mediaType} images.`,
      400
    );
  }
  if (byteSize > caps.maxDirectImageBytes) {
    throw new AttachmentValidationError(
      `Image "${filename}" (${formatFileSize(byteSize)}) exceeds ${providerLabel} (${modelInfo.label})'s ${formatFileSize(caps.maxDirectImageBytes)} direct image limit. Switch to a compatible provider or upload a smaller image.`,
      413
    );
  }
}

export async function validateAndConvertAttachments(
  rawAttachments: unknown,
  userId: string,
  _providerId: AIProviderId,
  providerLabel: string,
  modelInfo: AIModelInfo,
  imageTracking?: { count: number; totalBytes: number }
): Promise<Array<FilePart | TextPart>> {
  if (rawAttachments === undefined) return [];

  if (!Array.isArray(rawAttachments)) {
    throw new AttachmentValidationError("Attachments must be an array.");
  }

  if (rawAttachments.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    throw new AttachmentValidationError(
      `Too many attachments in one message. Maximum is ${MAX_ATTACHMENTS_PER_MESSAGE}.`
    );
  }

  const parts: Array<FilePart | TextPart> = [];
  let totalBytes = 0;

  for (const item of rawAttachments) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new AttachmentValidationError("Each attachment must be an object.");
    }

    const candidate = item as Record<string, unknown>;
    const rawName = typeof candidate.name === "string" ? candidate.name : "";
    const filename = sanitizeFilename(rawName);
    const rawMime =
      typeof candidate.mediaType === "string" ? candidate.mediaType : "";
    const rawImageUploadId =
      typeof candidate.imageUploadId === "string"
        ? candidate.imageUploadId.trim()
        : "";
    const rawBase64 =
      typeof candidate.dataBase64 === "string" ? candidate.dataBase64 : "";

    if (rawImageUploadId) {
      const stored = await readUserTempImage(userId, rawImageUploadId);
      if (!stored) {
        parts.push({
          type: "text",
          text: `[Uploaded image "${filename}" is no longer in temporary session memory.]`,
        });
        continue;
      }

      assertProviderAcceptsImage(
        providerLabel,
        modelInfo,
        stored.meta.fileName,
        stored.meta.mimeType,
        stored.meta.fileSize
      );

      if (imageTracking) {
        imageTracking.count += 1;
        imageTracking.totalBytes += stored.meta.fileSize;
        if (imageTracking.count > modelInfo.capabilities.maxImagesPerRequest) {
          throw new AttachmentValidationError(
            `${providerLabel} (${modelInfo.label}) allows at most ${modelInfo.capabilities.maxImagesPerRequest} direct images per request.`,
            400
          );
        }
        if (
          imageTracking.totalBytes >
          modelInfo.capabilities.maxDirectRequestBytes
        ) {
          throw new AttachmentValidationError(
            `Combined image payload exceeds ${providerLabel} (${modelInfo.label})'s ${formatFileSize(modelInfo.capabilities.maxDirectRequestBytes)} request limit.`,
            413
          );
        }
      }

      totalBytes += stored.meta.fileSize;
      if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
        throw new AttachmentValidationError(
          "Total attachment size exceeds Jezzy AI's 50 MB per-message limit.",
          413
        );
      }

      parts.push({
        type: "file",
        mediaType: stored.meta.mimeType,
        data: stored.buffer,
        filename: stored.meta.fileName,
      });
      continue;
    }

    if (!rawBase64) {
      continue;
    }

    const mediaType = resolveSupportedMimeType(rawMime, filename);
    if (!mediaType) {
      throw new AttachmentValidationError(
        `Unsupported inline file type for "${filename}".`
      );
    }

    const buffer = decodeBase64Safely(rawBase64, filename);
    const maxBytes = getMaxBytesForMimeType(mediaType);
    if (buffer.length > maxBytes) {
      throw new AttachmentValidationError(
        `Attachment "${filename}" exceeds Jezzy AI's ${formatFileSize(maxBytes)} per-file limit.`,
        413
      );
    }

    if (isImageAttachment(mediaType)) {
      assertProviderAcceptsImage(
        providerLabel,
        modelInfo,
        filename,
        mediaType,
        buffer.length
      );
      if (imageTracking) {
        imageTracking.count += 1;
        imageTracking.totalBytes += buffer.length;
        if (imageTracking.count > modelInfo.capabilities.maxImagesPerRequest) {
          throw new AttachmentValidationError(
            `${providerLabel} (${modelInfo.label}) allows at most ${modelInfo.capabilities.maxImagesPerRequest} direct images per request.`,
            400
          );
        }
      }
    }

    totalBytes += buffer.length;
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      throw new AttachmentValidationError(
        "Total attachment size exceeds Jezzy AI's 50 MB per-message limit.",
        413
      );
    }

    if (!matchesMagicBytes(buffer, mediaType)) {
      throw new AttachmentValidationError(
        `Attachment "${filename}" does not match its declared file format (${mediaType}).`
      );
    }

    if (mediaType === "text/plain" || mediaType === "text/csv") {
      const textContent = buffer.toString("utf8").trim();
      if (!textContent) {
        throw new AttachmentValidationError(
          `Text file "${filename}" is empty.`
        );
      }
      const truncatedText =
        textContent.length > MAX_TEXT_FILE_CHARS
          ? `${textContent.slice(0, MAX_TEXT_FILE_CHARS)}\n\n[Truncated after ${MAX_TEXT_FILE_CHARS} characters]`
          : textContent;

      const neutralizedText = truncatedText.replace(
        /<\/?attached_text_file/gi,
        (tag) => tag.replace("<", "[")
      );

      parts.push({
        type: "text",
        text: `<attached_text_file name=${JSON.stringify(filename)}>\n${neutralizedText}\n</attached_text_file>`,
      });
    } else {
      parts.push({
        type: "file",
        mediaType,
        data: buffer,
        filename,
      });
    }
  }

  return parts;
}
