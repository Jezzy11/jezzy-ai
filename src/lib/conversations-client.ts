import { AuthenticationRequiredError } from "@/lib/ai/chat-client";
import type {
  ChatAttachment,
  ChatMessage,
  Conversation,
  GeneratedFileArtifact,
  RagSourceCitation,
  SupportedAttachmentMimeType,
  WebSourceCitation,
} from "@/types/chat";

async function parseApiResponse<T>(response: Response): Promise<T> {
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
        : `Request failed (${response.status}). Please try again.`;
    throw new Error(errMsg);
  }

  return data as T;
}

export async function fetchConversationsApi(
  query?: string
): Promise<{
  userId: string;
  conversations: Conversation[];
}> {
  const url =
    query && query.trim()
      ? `/api/conversations?q=${encodeURIComponent(query.trim())}`
      : "/api/conversations";
  const res = await fetch(url, { cache: "no-store" });
  return parseApiResponse<{ userId: string; conversations: Conversation[] }>(res);
}

export async function fetchConversationByIdApi(
  conversationId: string
): Promise<Conversation> {
  const res = await fetch(`/api/conversations/${conversationId}`, {
    cache: "no-store",
  });
  const data = await parseApiResponse<{ conversation: Conversation }>(res);
  return data.conversation;
}

export async function createConversationApi(
  title?: string
): Promise<Conversation> {
  const res = await fetch("/api/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  const data = await parseApiResponse<{ conversation: Conversation }>(res);
  return data.conversation;
}

export async function renameConversationApi(
  conversationId: string,
  title: string
): Promise<{ id: string; title: string; updatedAt: number }> {
  const res = await fetch(`/api/conversations/${conversationId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  const data = await parseApiResponse<{
    conversation: { id: string; title: string; updatedAt: number };
  }>(res);
  return data.conversation;
}

export async function saveConversationMessageApi(
  conversationId: string,
  input: {
    role: "user" | "assistant";
    content: string;
    titleIfFirst?: string;
    attachments?: Array<{
      fileName: string;
      mimeType: SupportedAttachmentMimeType;
      fileSize: number;
      documentId?: string;
    }>;
    citations?: RagSourceCitation[];
    webSources?: WebSourceCitation[];
    generatedFiles?: GeneratedFileArtifact[];
  }
): Promise<{
  message: ChatMessage;
  title: string;
  updatedAt: number;
}> {
  const res = await fetch(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseApiResponse(res);
}

export async function editConversationMessageApi(
  conversationId: string,
  messageId: string,
  content: string
): Promise<Conversation> {
  const res = await fetch(
    `/api/conversations/${conversationId}/messages/${messageId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    }
  );
  const data = await parseApiResponse<{ conversation: Conversation }>(res);
  return data.conversation;
}

export async function truncateFromMessageApi(
  conversationId: string,
  messageId: string
): Promise<{
  deletedCount: number;
  remainingCount: number;
  conversation: Conversation;
}> {
  const res = await fetch(
    `/api/conversations/${conversationId}/messages/${messageId}`,
    {
      method: "DELETE",
    }
  );
  return parseApiResponse(res);
}

export async function deleteConversationApi(conversationId: string): Promise<void> {
  const res = await fetch(`/api/conversations/${conversationId}`, {
    method: "DELETE",
  });
  await parseApiResponse<{ deleted: boolean }>(res);
}

export async function clearAllConversationsApi(): Promise<void> {
  const res = await fetch("/api/conversations", {
    method: "DELETE",
  });
  await parseApiResponse<{ deletedCount: number }>(res);
}

export async function importLocalConversationsApi(
  conversations: Array<{
    sourceId?: string;
    title: string;
    createdAt?: number;
    updatedAt?: number;
    messages: Array<{
      role: "user" | "assistant";
      content: string;
      createdAt?: number;
      attachments?: Array<{
        fileName: string;
        mimeType: SupportedAttachmentMimeType;
        fileSize: number;
      }>;
    }>;
  }>
): Promise<{
  importedCount: number;
  skippedCount: number;
  conversations: Conversation[];
}> {
  const res = await fetch("/api/conversations/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversations }),
  });
  return parseApiResponse(res);
}

export function mapAttachmentsToMetadata(
  items: ChatAttachment[] | undefined
): Array<{
  fileName: string;
  mimeType: SupportedAttachmentMimeType;
  fileSize: number;
  documentId?: string;
  imageUploadId?: string;
}> {
  if (!items || items.length === 0) return [];
  return items.map((att) => ({
    fileName: att.name,
    mimeType: att.mediaType,
    fileSize: att.size,
    ...(att.documentId ? { documentId: att.documentId } : {}),
    ...(att.imageUploadId ? { imageUploadId: att.imageUploadId } : {}),
  }));
}
