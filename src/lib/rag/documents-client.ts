import { AuthenticationRequiredError } from "@/lib/ai/chat-client";
import {
  CHUNKED_UPLOAD_THRESHOLD_BYTES,
  UPLOAD_CHUNK_SIZE_BYTES,
} from "@/lib/attachments";
import type {
  ConversationAttachmentCapacity,
  DocumentScope,
  DocumentSummaryInfo,
  SupportedAttachmentMimeType,
} from "@/types/chat";

export type UploadResultPayload =
  | {
      kind: "image";
      imageUpload: {
        imageId: string;
        fileName: string;
        mimeType: SupportedAttachmentMimeType;
        fileSize: number;
      };
    }
  | {
      kind: "document";
      document: DocumentSummaryInfo;
      deduplicated: boolean;
    };

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  if (response.status === 401) {
    throw new AuthenticationRequiredError();
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const errMsg =
      data &&
      typeof data === "object" &&
      "error" in data &&
      typeof (data as { error: unknown }).error === "string"
        ? (data as { error: string }).error
        : `Upload request failed (${response.status}).`;
    throw new Error(errMsg);
  }

  return data as T;
}

export async function uploadFileSmart(options: {
  file: File;
  resolvedMimeType: SupportedAttachmentMimeType;
  conversationId: string | null;
  scope: DocumentScope;
  onProgress?: (percent: number, phase: "uploading" | "indexing") => void;
}): Promise<UploadResultPayload> {
  const { file, resolvedMimeType, conversationId, scope, onProgress } = options;

  if (file.size <= CHUNKED_UPLOAD_THRESHOLD_BYTES) {
    onProgress?.(20, "uploading");
    const formData = new FormData();
    formData.append("file", file);
    formData.append("scope", scope);
    if (conversationId) {
      formData.append("conversationId", conversationId);
    }

    const res = await fetch("/api/documents/upload", {
      method: "POST",
      body: formData,
    });
    onProgress?.(95, "indexing");
    const result = await parseJsonOrThrow<UploadResultPayload>(res);
    onProgress?.(100, "indexing");
    return result;
  }

  // Chunked upload pipeline keeps individual requests small and memory-safe for large files.
  const totalChunks = Math.ceil(file.size / UPLOAD_CHUNK_SIZE_BYTES);
  onProgress?.(5, "uploading");

  const initRes = await fetch("/api/documents/upload/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: resolvedMimeType,
      fileSize: file.size,
      totalChunks,
      conversationId,
      scope,
    }),
  });
  const { uploadId } = await parseJsonOrThrow<{ uploadId: string }>(initRes);

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
    const start = chunkIndex * UPLOAD_CHUNK_SIZE_BYTES;
    const end = Math.min(file.size, start + UPLOAD_CHUNK_SIZE_BYTES);
    const slice = file.slice(start, end);

    const chunkRes = await fetch(`/api/documents/upload/${uploadId}/chunk`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/octet-stream",
        "x-chunk-index": String(chunkIndex),
      },
      body: slice,
    });
    await parseJsonOrThrow<{ receivedBytes: number }>(chunkRes);

    const percent = Math.min(
      85,
      Math.round(((chunkIndex + 1) / totalChunks) * 80) + 5
    );
    onProgress?.(percent, "uploading");
  }

  onProgress?.(90, "indexing");
  const completeRes = await fetch(`/api/documents/upload/${uploadId}/complete`, {
    method: "POST",
  });
  const completed = await parseJsonOrThrow<UploadResultPayload>(completeRes);
  onProgress?.(100, "indexing");
  return completed;
}

export async function fetchUserDocumentsApi(conversationId?: string | null): Promise<{
  conversationDocuments: DocumentSummaryInfo[];
  savedDocuments: DocumentSummaryInfo[];
  capacity: ConversationAttachmentCapacity;
}> {
  const qs = conversationId
    ? `?conversationId=${encodeURIComponent(conversationId)}`
    : "";
  const res = await fetch(`/api/documents${qs}`, { cache: "no-store" });
  return parseJsonOrThrow(res);
}

export async function updateUserDocumentScopeApi(
  documentId: string,
  scope: DocumentScope,
  conversationId?: string | null
): Promise<DocumentSummaryInfo> {
  const res = await fetch(`/api/documents/${documentId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scope,
      ...(conversationId ? { conversationId } : {}),
    }),
  });
  const data = await parseJsonOrThrow<{ document: DocumentSummaryInfo }>(res);
  return data.document;
}

export async function deleteUserDocumentApi(documentId: string): Promise<void> {
  const res = await fetch(`/api/documents/${documentId}`, {
    method: "DELETE",
  });
  await parseJsonOrThrow<{ deleted: boolean }>(res);
}

export async function deleteTempImageApi(imageId: string): Promise<void> {
  try {
    await fetch(`/api/documents/images/${encodeURIComponent(imageId)}`, {
      method: "DELETE",
    });
  } catch {
    // Ignore transient temp image cleanup errors.
  }
}

export async function clearTempUploadsApi(): Promise<void> {
  try {
    await fetch("/api/documents", { method: "DELETE" });
  } catch {
    // Ignore cleanup errors during sign-out.
  }
}
