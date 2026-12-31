import { and, asc, desc, eq, ilike, inArray, isNotNull, sql } from "drizzle-orm";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_CONVERSATION_ATTACHMENT_BYTES,
  MAX_CONVERSATION_ATTACHMENTS,
  MAX_MESSAGE_LENGTH,
  getMaxBytesForMimeType,
  isImageAttachment,
  sanitizeFilename,
  SUPPORTED_ATTACHMENT_MIME_TYPES,
} from "@/lib/attachments";
import { getDb } from "@/lib/db";
import {
  attachments,
  conversations,
  documents,
  generatedArtifacts,
  messages,
} from "@/lib/db/schema";
import { readUserTempImage } from "@/lib/rag/upload-storage";
import { deleteObject, isObjectStorageConfigured } from "@/lib/storage/object-storage";
import type {
  ChatAttachment,
  ChatMessage,
  Conversation,
  GeneratedFileArtifact,
  RagSourceCitation,
  SupportedAttachmentMimeType,
  WebSourceCitation,
} from "@/types/chat";

export const MAX_CONVERSATION_TITLE_LENGTH = 120;
export const MAX_ASSISTANT_MESSAGE_LENGTH = 100_000;
export const MAX_CONVERSATIONS_PER_LIST = 100;
export const MAX_IMPORT_CONVERSATIONS = 100;

export class ConversationValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ConversationValidationError";
    this.status = status;
  }
}

export interface AttachmentMetadataInput {
  fileName: string;
  mimeType: SupportedAttachmentMimeType;
  fileSize: number;
  documentId?: string;
  imageUploadId?: string;
}

export interface ImportMessageInput {
  role: "user" | "assistant";
  content: string;
  createdAt?: number;
  attachments?: AttachmentMetadataInput[];
}

export interface ImportConversationInput {
  sourceId?: string;
  title: string;
  createdAt?: number;
  updatedAt?: number;
  messages: ImportMessageInput[];
}

function normalizeTitle(rawTitle: unknown, fallback = "New Chat"): string {
  if (typeof rawTitle !== "string") return fallback;
  const cleaned = rawTitle.replace(/\s+/g, " ").trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, MAX_CONVERSATION_TITLE_LENGTH);
}

function parseAttachmentsMetadata(raw: unknown): AttachmentMetadataInput[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new ConversationValidationError("Attachments must be an array.");
  }
  if (raw.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    throw new ConversationValidationError(
      `Too many attachments. Maximum is ${MAX_ATTACHMENTS_PER_MESSAGE}.`
    );
  }

  return raw.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new ConversationValidationError("Invalid attachment metadata.");
    }
    const candidate = item as Record<string, unknown>;
    const rawName =
      typeof candidate.fileName === "string"
        ? candidate.fileName
        : typeof candidate.name === "string"
          ? candidate.name
          : "";
    const rawMime =
      typeof candidate.mimeType === "string"
        ? candidate.mimeType
        : typeof candidate.mediaType === "string"
          ? candidate.mediaType
          : "";
    const rawSize =
      typeof candidate.fileSize === "number"
        ? candidate.fileSize
        : typeof candidate.size === "number"
          ? candidate.size
          : NaN;

    const normalizedMime = rawMime.toLowerCase().trim();
    if (
      !SUPPORTED_ATTACHMENT_MIME_TYPES.includes(
        normalizedMime as SupportedAttachmentMimeType
      )
    ) {
      throw new ConversationValidationError(
        `Unsupported attachment type: ${rawMime || "unknown"}.`
      );
    }

    const maxBytes = getMaxBytesForMimeType(
      normalizedMime as SupportedAttachmentMimeType
    );
    if (!Number.isFinite(rawSize) || rawSize <= 0 || rawSize > maxBytes) {
      throw new ConversationValidationError("Invalid attachment size.");
    }

    const rawDocId =
      typeof candidate.documentId === "string" && candidate.documentId.trim()
        ? candidate.documentId.trim().slice(0, 128)
        : undefined;

    const rawImgId =
      typeof candidate.imageUploadId === "string" &&
      /^[A-Za-z0-9_-]{8,128}$/.test(candidate.imageUploadId.trim())
        ? candidate.imageUploadId.trim()
        : undefined;

    return {
      fileName: sanitizeFilename(rawName),
      mimeType: normalizedMime as SupportedAttachmentMimeType,
      fileSize: Math.round(rawSize),
      ...(rawDocId ? { documentId: rawDocId } : {}),
      ...(rawImgId ? { imageUploadId: rawImgId } : {}),
    };
  });
}

function validateMessageContent(
  role: unknown,
  rawContent: unknown,
  attachmentsList: AttachmentMetadataInput[]
): { role: "user" | "assistant"; content: string } {
  if (role !== "user" && role !== "assistant") {
    throw new ConversationValidationError("Invalid message role.");
  }
  if (typeof rawContent !== "string") {
    throw new ConversationValidationError("Message content must be a string.");
  }

  const content = rawContent.trim();
  if (!content && attachmentsList.length === 0) {
    throw new ConversationValidationError("Message cannot be empty.");
  }

  const maxLen =
    role === "user" ? MAX_MESSAGE_LENGTH : MAX_ASSISTANT_MESSAGE_LENGTH;
  if (content.length > maxLen) {
    throw new ConversationValidationError(
      `Message exceeds the maximum length of ${maxLen} characters.`
    );
  }

  return { role, content };
}

function mapAttachmentRow(row: typeof attachments.$inferSelect): ChatAttachment {
  const hasPersistentImageKey = Boolean(!row.documentId && row.storageKey);
  return {
    id: row.id,
    name: row.fileName,
    mediaType: row.mimeType,
    size: row.fileSize,
    ...(row.documentId ? { documentId: row.documentId } : {}),
    ...(hasPersistentImageKey && row.storageKey
      ? {
          imageUploadId: row.storageKey,
          previewUrl: `/api/documents/images/${row.storageKey}`,
        }
      : {}),
    isLocalFileUnavailable: !hasPersistentImageKey && !row.documentId,
  };
}

function hydrateConversations(
  convRows: Array<typeof conversations.$inferSelect>,
  msgRows: Array<typeof messages.$inferSelect>,
  attRows: Array<typeof attachments.$inferSelect>
): Conversation[] {
  const attachmentsByMessage = new Map<string, ChatAttachment[]>();
  for (const att of attRows) {
    const list = attachmentsByMessage.get(att.messageId) ?? [];
    list.push(mapAttachmentRow(att));
    attachmentsByMessage.set(att.messageId, list);
  }

  const messagesByConv = new Map<string, ChatMessage[]>();
  for (const msg of msgRows) {
    const list = messagesByConv.get(msg.conversationId) ?? [];
    const msgAttachments = attachmentsByMessage.get(msg.id);
    list.push({
      id: msg.id,
      role: msg.role,
      content: msg.content,
      ...(msgAttachments && msgAttachments.length > 0
        ? { attachments: msgAttachments }
        : {}),
      ...(Array.isArray(msg.citations) && msg.citations.length > 0
        ? { citations: msg.citations }
        : {}),
      ...(Array.isArray(msg.webSources) && msg.webSources.length > 0
        ? { webSources: msg.webSources }
        : {}),
      ...(Array.isArray(msg.generatedFiles) && msg.generatedFiles.length > 0
        ? { generatedFiles: msg.generatedFiles }
        : {}),
      createdAt: msg.createdAt.getTime(),
    });
    messagesByConv.set(msg.conversationId, list);
  }

  return convRows.map((conv) => {
    const convMessages = messagesByConv.get(conv.id) ?? [];
    return {
      id: conv.id,
      title: conv.title,
      messages: convMessages,
      messageCount: convMessages.length,
      hasLoadedMessages: true,
      createdAt: conv.createdAt.getTime(),
      updatedAt: conv.updatedAt.getTime(),
    };
  });
}

async function cleanupArtifactFilesForUser(
  userId: string,
  conversationId?: string
): Promise<void> {
  const db = getDb();
  const rows = await db
    .select({ storageName: generatedArtifacts.storageName })
    .from(generatedArtifacts)
    .where(
      conversationId
        ? and(
            eq(generatedArtifacts.userId, userId),
            eq(generatedArtifacts.conversationId, conversationId)
          )
        : eq(generatedArtifacts.userId, userId)
    );

  const safeUserId = userId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 128);
  const localDir = path.join(os.tmpdir(), "jezzy-ai-generated", safeUserId);

  await Promise.all(
    rows.map(async (row) => {
      if (row.storageName.startsWith("s3:")) {
        await deleteObject(row.storageName.slice(3));
      } else {
        await fsp
          .rm(path.join(localDir, row.storageName), { force: true })
          .catch(() => {});
      }
    })
  );
}

/**
 * Lists lightweight conversation metadata for the sidebar without loading full
 * message histories or attachments. Supports optional server-side search across
 * conversation titles, message content, and attachment names.
 */
export async function listUserConversations(
  userId: string,
  searchQuery?: string
): Promise<Conversation[]> {
  const db = getDb();
  const trimmedSearch = searchQuery?.trim().slice(0, 120) ?? "";

  if (!trimmedSearch) {
    const convRows = await db
      .select()
      .from(conversations)
      .where(eq(conversations.userId, userId))
      .orderBy(desc(conversations.updatedAt))
      .limit(MAX_CONVERSATIONS_PER_LIST);

    if (convRows.length === 0) return [];

    const convIds = convRows.map((c) => c.id);
    const countRows = await db
      .select({
        conversationId: messages.conversationId,
        count: sql<number>`count(*)::int`,
      })
      .from(messages)
      .where(inArray(messages.conversationId, convIds))
      .groupBy(messages.conversationId);

    const countMap = new Map(
      countRows.map((row) => [row.conversationId, Number(row.count) || 0])
    );

    return convRows.map((conv) => ({
      id: conv.id,
      title: conv.title,
      messages: [],
      messageCount: countMap.get(conv.id) ?? 0,
      hasLoadedMessages: false,
      createdAt: conv.createdAt.getTime(),
      updatedAt: conv.updatedAt.getTime(),
    }));
  }

  const pattern = `%${trimmedSearch}%`;
  const userConvs = await db
    .select()
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.updatedAt))
    .limit(MAX_CONVERSATIONS_PER_LIST);

  if (userConvs.length === 0) return [];

  const convIds = userConvs.map((c) => c.id);
  const matchingMsgs = await db
    .select({
      conversationId: messages.conversationId,
      content: messages.content,
    })
    .from(messages)
    .where(
      and(
        inArray(messages.conversationId, convIds),
        ilike(messages.content, pattern)
      )
    )
    .orderBy(desc(messages.createdAt))
    .limit(100);

  const matchingAtts = await db
    .select({
      conversationId: messages.conversationId,
      fileName: attachments.fileName,
    })
    .from(attachments)
    .innerJoin(messages, eq(attachments.messageId, messages.id))
    .where(
      and(
        inArray(messages.conversationId, convIds),
        ilike(attachments.fileName, pattern)
      )
    )
    .limit(50);

  const snippetByConv = new Map<string, string>();
  const lowerQuery = trimmedSearch.toLowerCase();

  for (const row of matchingMsgs) {
    if (snippetByConv.has(row.conversationId)) continue;
    const idx = row.content.toLowerCase().indexOf(lowerQuery);
    if (idx !== -1) {
      const start = Math.max(0, idx - 18);
      const end = Math.min(row.content.length, idx + 42);
      const snippet = row.content.slice(start, end).replace(/\s+/g, " ").trim();
      snippetByConv.set(
        row.conversationId,
        `${start > 0 ? "..." : ""}${snippet}${end < row.content.length ? "..." : ""}`
      );
    }
  }

  for (const row of matchingAtts) {
    if (!snippetByConv.has(row.conversationId)) {
      snippetByConv.set(row.conversationId, `Attachment: ${row.fileName}`);
    }
  }

  return userConvs
    .filter(
      (conv) =>
        conv.title.toLowerCase().includes(lowerQuery) ||
        snippetByConv.has(conv.id)
    )
    .map((conv) => ({
      id: conv.id,
      title: conv.title,
      messages: [],
      hasLoadedMessages: false,
      searchSnippet: snippetByConv.get(conv.id) ?? null,
      createdAt: conv.createdAt.getTime(),
      updatedAt: conv.updatedAt.getTime(),
    }));
}

export async function verifyUserConversationOwnership(
  userId: string,
  conversationId: string
): Promise<boolean> {
  const db = getDb();
  const [conv] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(eq(conversations.id, conversationId), eq(conversations.userId, userId))
    )
    .limit(1);

  return Boolean(conv);
}

export async function getUserConversation(
  userId: string,
  conversationId: string
): Promise<Conversation | null> {
  const db = getDb();
  const [conv] = await db
    .select()
    .from(conversations)
    .where(
      and(eq(conversations.id, conversationId), eq(conversations.userId, userId))
    )
    .limit(1);

  if (!conv) return null;

  const msgRows = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conv.id))
    .orderBy(asc(messages.createdAt), asc(messages.id));

  const msgIds = msgRows.map((m) => m.id);
  const attRows =
    msgIds.length > 0
      ? await db
          .select()
          .from(attachments)
          .where(inArray(attachments.messageId, msgIds))
          .orderBy(asc(attachments.createdAt), asc(attachments.id))
      : [];

  return hydrateConversations([conv], msgRows, attRows)[0] ?? null;
}

export async function createUserConversation(
  userId: string,
  rawTitle?: unknown
): Promise<Conversation> {
  const db = getDb();
  const now = new Date();
  const id = crypto.randomUUID();
  const title = normalizeTitle(rawTitle, "New Chat");

  const [created] = await db
    .insert(conversations)
    .values({
      id,
      userId,
      title,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return {
    id: created.id,
    title: created.title,
    messages: [],
    messageCount: 0,
    hasLoadedMessages: true,
    createdAt: created.createdAt.getTime(),
    updatedAt: created.updatedAt.getTime(),
  };
}

export async function updateUserConversationTitle(
  userId: string,
  conversationId: string,
  rawTitle: unknown
): Promise<{ id: string; title: string; updatedAt: number } | null> {
  if (typeof rawTitle !== "string" || !rawTitle.trim()) {
    throw new ConversationValidationError("Conversation title cannot be empty.");
  }
  const title = normalizeTitle(rawTitle);
  const db = getDb();

  const [updated] = await db
    .update(conversations)
    .set({
      title,
      updatedAt: new Date(),
    })
    .where(
      and(eq(conversations.id, conversationId), eq(conversations.userId, userId))
    )
    .returning();

  if (!updated) return null;
  return {
    id: updated.id,
    title: updated.title,
    updatedAt: updated.updatedAt.getTime(),
  };
}

export async function deleteUserConversation(
  userId: string,
  conversationId: string
): Promise<boolean> {
  const owns = await verifyUserConversationOwnership(userId, conversationId);
  if (!owns) return false;

  await cleanupArtifactFilesForUser(userId, conversationId);

  const db = getDb();
  const deleted = await db
    .delete(conversations)
    .where(
      and(eq(conversations.id, conversationId), eq(conversations.userId, userId))
    )
    .returning({ id: conversations.id });

  return deleted.length > 0;
}

export async function getConversationAttachmentUsage(
  userId: string,
  conversationId: string
): Promise<{ count: number; totalBytes: number }> {
  const db = getDb();

  const docRows = await db
    .select({ id: documents.id, fileSize: documents.fileSize })
    .from(documents)
    .where(
      and(
        eq(documents.userId, userId),
        eq(documents.scope, "conversation"),
        eq(documents.conversationId, conversationId)
      )
    );

  const msgRows = await db
    .select({ id: messages.id })
    .from(messages)
    .where(eq(messages.conversationId, conversationId));

  const msgIds = msgRows.map((m) => m.id);
  let nonDocAttCount = 0;
  let nonDocAttBytes = 0;

  if (msgIds.length > 0) {
    const attRows = await db
      .select({
        documentId: attachments.documentId,
        fileSize: attachments.fileSize,
      })
      .from(attachments)
      .where(inArray(attachments.messageId, msgIds));

    for (const att of attRows) {
      if (!att.documentId) {
        nonDocAttCount += 1;
        nonDocAttBytes += att.fileSize;
      }
    }
  }

  return {
    count: docRows.length + nonDocAttCount,
    totalBytes:
      docRows.reduce((sum, d) => sum + d.fileSize, 0) + nonDocAttBytes,
  };
}

export async function clearUserConversations(userId: string): Promise<number> {
  await cleanupArtifactFilesForUser(userId);

  const db = getDb();
  const deleted = await db
    .delete(conversations)
    .where(eq(conversations.userId, userId))
    .returning({ id: conversations.id });

  return deleted.length;
}

export async function addUserConversationMessage(
  userId: string,
  conversationId: string,
  rawInput: {
    role: unknown;
    content: unknown;
    attachments?: unknown;
    citations?: unknown;
    webSources?: unknown;
    generatedFiles?: unknown;
    titleIfFirst?: unknown;
  }
): Promise<{
  message: ChatMessage;
  title: string;
  updatedAt: number;
} | null> {
  const parsedAttachments = parseAttachmentsMetadata(rawInput.attachments);
  const validated = validateMessageContent(
    rawInput.role,
    rawInput.content,
    parsedAttachments
  );
  const parsedCitations: RagSourceCitation[] | null =
    validated.role === "assistant" && Array.isArray(rawInput.citations)
      ? (rawInput.citations as RagSourceCitation[]).slice(0, 20)
      : null;
  const parsedWebSources: WebSourceCitation[] | null =
    validated.role === "assistant" && Array.isArray(rawInput.webSources)
      ? (rawInput.webSources as WebSourceCitation[])
          .filter(
            (item) =>
              Boolean(item) &&
              typeof item.title === "string" &&
              typeof item.url === "string" &&
              /^https?:\/\//i.test(item.url)
          )
          .slice(0, 12)
      : null;
  const parsedGeneratedFiles: GeneratedFileArtifact[] | null =
    validated.role === "assistant" && Array.isArray(rawInput.generatedFiles)
      ? (rawInput.generatedFiles as GeneratedFileArtifact[])
          .filter(
            (item) =>
              Boolean(item) &&
              typeof item.id === "string" &&
              typeof item.fileName === "string" &&
              typeof item.downloadUrl === "string" &&
              item.downloadUrl.startsWith("/api/artifacts/")
          )
          .slice(0, 8)
      : null;

  const db = getDb();
  return db.transaction(async (tx) => {
    const [conv] = await tx
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.userId, userId)
        )
      )
      .limit(1);

    if (!conv) return null;

    const existingMsgs = await tx
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.conversationId, conv.id))
      .limit(1);

    const candidateDocIds = parsedAttachments
      .map((a) => a.documentId)
      .filter((id): id is string => Boolean(id));
    const verifiedDocIds = new Set<string>();
    const draftDocsToPromote: Array<{ id: string; fileSize: number }> = [];

    if (candidateDocIds.length > 0) {
      const ownedDocs = await tx
        .select({
          id: documents.id,
          scope: documents.scope,
          conversationId: documents.conversationId,
          fileSize: documents.fileSize,
        })
        .from(documents)
        .where(
          and(eq(documents.userId, userId), inArray(documents.id, candidateDocIds))
        );
      for (const d of ownedDocs) {
        verifiedDocIds.add(d.id);
        if (d.scope === "draft" && d.conversationId === null) {
          draftDocsToPromote.push({ id: d.id, fileSize: d.fileSize });
        }
      }
    }

    const newImageAttachments = parsedAttachments.filter((a) => !a.documentId);
    if (newImageAttachments.length > 0 || draftDocsToPromote.length > 0) {
      const usage = await getConversationAttachmentUsage(userId, conv.id);
      const addedCount =
        newImageAttachments.length + draftDocsToPromote.length;
      const addedBytes =
        newImageAttachments.reduce((s, a) => s + a.fileSize, 0) +
        draftDocsToPromote.reduce((s, d) => s + d.fileSize, 0);
      if (usage.count + addedCount > MAX_CONVERSATION_ATTACHMENTS) {
        throw new ConversationValidationError(
          `This conversation exceeds Jezzy AI's ${MAX_CONVERSATION_ATTACHMENTS}-attachment conversation limit.`,
          400
        );
      }
      if (usage.totalBytes + addedBytes > MAX_CONVERSATION_ATTACHMENT_BYTES) {
        throw new ConversationValidationError(
          `This conversation exceeds Jezzy AI's ${(MAX_CONVERSATION_ATTACHMENT_BYTES / (1024 * 1024)).toFixed(0)} MB combined attachment limit.`,
          413
        );
      }
    }

    const now = new Date();
    const messageId = crypto.randomUUID();

    if (draftDocsToPromote.length > 0) {
      await tx
        .update(documents)
        .set({
          scope: "conversation",
          conversationId: conv.id,
          updatedAt: now,
        })
        .where(
          and(
            eq(documents.userId, userId),
            eq(documents.scope, "draft"),
            inArray(
              documents.id,
              draftDocsToPromote.map((d) => d.id)
            )
          )
        );
    }

    const [createdMsg] = await tx
      .insert(messages)
      .values({
        id: messageId,
        conversationId: conv.id,
        role: validated.role,
        content: validated.content,
        citations: parsedCitations,
        webSources: parsedWebSources,
        generatedFiles: parsedGeneratedFiles,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const verifiedImageKeys = new Map<string, string>();
    if (isObjectStorageConfigured()) {
      for (const att of parsedAttachments) {
        if (
          !att.documentId &&
          att.imageUploadId &&
          isImageAttachment(att.mimeType)
        ) {
          const ownedImg = await readUserTempImage(userId, att.imageUploadId);
          if (ownedImg) {
            verifiedImageKeys.set(att.imageUploadId, att.imageUploadId);
          }
        }
      }
    }

    const insertedAttachments: ChatAttachment[] = [];
    if (parsedAttachments.length > 0) {
      const attValues = parsedAttachments.map((att) => ({
        id: crypto.randomUUID(),
        messageId: createdMsg.id,
        documentId:
          att.documentId && verifiedDocIds.has(att.documentId)
            ? att.documentId
            : null,
        fileName: att.fileName,
        mimeType: att.mimeType,
        fileSize: att.fileSize,
        storageKey:
          att.imageUploadId && verifiedImageKeys.has(att.imageUploadId)
            ? verifiedImageKeys.get(att.imageUploadId)!
            : null,
        createdAt: now,
      }));
      const createdAtts = await tx
        .insert(attachments)
        .values(attValues)
        .returning();
      for (const row of createdAtts) {
        insertedAttachments.push(mapAttachmentRow(row));
      }
    }

    const nextTitle =
      existingMsgs.length === 0 && typeof rawInput.titleIfFirst === "string"
        ? normalizeTitle(rawInput.titleIfFirst, conv.title)
        : conv.title;

    const [updatedConv] = await tx
      .update(conversations)
      .set({
        title: nextTitle,
        updatedAt: now,
      })
      .where(eq(conversations.id, conv.id))
      .returning();

    return {
      message: {
        id: createdMsg.id,
        role: createdMsg.role,
        content: createdMsg.content,
        ...(insertedAttachments.length > 0
          ? { attachments: insertedAttachments }
          : {}),
        ...(parsedCitations && parsedCitations.length > 0
          ? { citations: parsedCitations }
          : {}),
        ...(parsedWebSources && parsedWebSources.length > 0
          ? { webSources: parsedWebSources }
          : {}),
        ...(parsedGeneratedFiles && parsedGeneratedFiles.length > 0
          ? { generatedFiles: parsedGeneratedFiles }
          : {}),
        createdAt: createdMsg.createdAt.getTime(),
      },
      title: updatedConv.title,
      updatedAt: updatedConv.updatedAt.getTime(),
    };
  });
}

export async function editUserConversationMessage(
  userId: string,
  conversationId: string,
  messageId: string,
  rawNewContent: unknown
): Promise<Conversation | null> {
  if (typeof rawNewContent !== "string") {
    throw new ConversationValidationError("Edited content must be a string.");
  }

  const content = rawNewContent.trim();
  if (content.length > MAX_MESSAGE_LENGTH) {
    throw new ConversationValidationError(
      `Message exceeds the maximum length of ${MAX_MESSAGE_LENGTH} characters.`
    );
  }

  const db = getDb();
  const updatedOk = await db.transaction(async (tx) => {
    const [conv] = await tx
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.userId, userId)
        )
      )
      .limit(1);

    if (!conv) return false;

    const convMessages = await tx
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conv.id))
      .orderBy(asc(messages.createdAt), asc(messages.id));

    const targetIdx = convMessages.findIndex((m) => m.id === messageId);
    if (targetIdx === -1) return false;

    const targetMsg = convMessages[targetIdx];
    if (targetMsg.role !== "user") {
      throw new ConversationValidationError("Only user messages can be edited.");
    }

    const targetAtts = await tx
      .select({ id: attachments.id, fileName: attachments.fileName })
      .from(attachments)
      .where(eq(attachments.messageId, targetMsg.id));

    if (!content && targetAtts.length === 0) {
      throw new ConversationValidationError("Edited message cannot be empty.");
    }

    const trailingIds = convMessages.slice(targetIdx + 1).map((m) => m.id);
    if (trailingIds.length > 0) {
      await tx
        .delete(messages)
        .where(
          and(
            eq(messages.conversationId, conv.id),
            inArray(messages.id, trailingIds)
          )
        );
    }

    const now = new Date();
    await tx
      .update(messages)
      .set({ content, updatedAt: now })
      .where(
        and(eq(messages.id, targetMsg.id), eq(messages.conversationId, conv.id))
      );

    const nextTitle =
      targetIdx === 0
        ? normalizeTitle(
            content || targetAtts[0]?.fileName || "New Chat",
            conv.title
          )
        : conv.title;

    await tx
      .update(conversations)
      .set({ title: nextTitle, updatedAt: now })
      .where(eq(conversations.id, conv.id));

    return true;
  });

  if (!updatedOk) return null;
  return getUserConversation(userId, conversationId);
}

export async function truncateFromConversationMessage(
  userId: string,
  conversationId: string,
  messageId: string
): Promise<{
  deletedCount: number;
  remainingCount: number;
  conversation: Conversation;
} | null> {
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const [conv] = await tx
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.userId, userId)
        )
      )
      .limit(1);

    if (!conv) return null;

    const convMessages = await tx
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conv.id))
      .orderBy(asc(messages.createdAt), asc(messages.id));

    const targetIdx = convMessages.findIndex((m) => m.id === messageId);
    if (targetIdx === -1) return null;

    const idsToDelete = convMessages.slice(targetIdx).map((m) => m.id);
    if (idsToDelete.length > 0) {
      await tx
        .delete(messages)
        .where(
          and(
            eq(messages.conversationId, conv.id),
            inArray(messages.id, idsToDelete)
          )
        );
      await tx
        .update(conversations)
        .set({ updatedAt: new Date() })
        .where(eq(conversations.id, conv.id));
    }

    return {
      deletedCount: idsToDelete.length,
      remainingCount: targetIdx,
    };
  });

  if (!result) return null;
  const refreshed = await getUserConversation(userId, conversationId);
  if (!refreshed) return null;

  return {
    ...result,
    conversation: refreshed,
  };
}

export async function importLocalConversationsForUser(
  userId: string,
  rawConversations: unknown
): Promise<{
  importedCount: number;
  skippedCount: number;
  conversations: Conversation[];
}> {
  if (!Array.isArray(rawConversations)) {
    throw new ConversationValidationError("Conversations must be an array.");
  }
  if (rawConversations.length > MAX_IMPORT_CONVERSATIONS) {
    throw new ConversationValidationError(
      `Cannot import more than ${MAX_IMPORT_CONVERSATIONS} conversations at once.`
    );
  }

  const parsedConversations: ImportConversationInput[] = rawConversations.map(
    (item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new ConversationValidationError("Invalid conversation item.");
      }
      const candidate = item as Record<string, unknown>;
      const rawMessages = candidate.messages;
      if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
        throw new ConversationValidationError(
          "Imported conversations must include at least one message."
        );
      }
      if (rawMessages.length > 200) {
        throw new ConversationValidationError(
          "An imported conversation exceeds the 200-message import limit."
        );
      }

      const validatedMsgs: ImportMessageInput[] = rawMessages.map((msg) => {
        if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
          throw new ConversationValidationError("Invalid message item.");
        }
        const m = msg as Record<string, unknown>;
        const msgAttachments = parseAttachmentsMetadata(m.attachments);
        const validated = validateMessageContent(
          m.role,
          m.content,
          msgAttachments
        );
        return {
          role: validated.role,
          content: validated.content,
          createdAt:
            typeof m.createdAt === "number" && Number.isFinite(m.createdAt)
              ? m.createdAt
              : undefined,
          attachments: msgAttachments,
        };
      });

      const sourceId =
        typeof candidate.sourceId === "string" && candidate.sourceId.trim()
          ? candidate.sourceId.trim().slice(0, 128)
          : typeof candidate.id === "string" && candidate.id.trim()
            ? candidate.id.trim().slice(0, 128)
            : undefined;

      return {
        sourceId,
        title: normalizeTitle(candidate.title, "Imported Chat"),
        createdAt:
          typeof candidate.createdAt === "number" &&
          Number.isFinite(candidate.createdAt)
            ? candidate.createdAt
            : undefined,
        updatedAt:
          typeof candidate.updatedAt === "number" &&
          Number.isFinite(candidate.updatedAt)
            ? candidate.updatedAt
            : undefined,
        messages: validatedMsgs,
      };
    }
  );

  const db = getDb();
  const stats = await db.transaction(async (tx) => {
    const existingSources = await tx
      .select({ importSourceId: conversations.importSourceId })
      .from(conversations)
      .where(
        and(
          eq(conversations.userId, userId),
          isNotNull(conversations.importSourceId)
        )
      );

    const seenSourceIds = new Set(
      existingSources
        .map((row) => row.importSourceId)
        .filter((val): val is string => Boolean(val))
    );

    let importedCount = 0;
    let skippedCount = 0;

    for (const conv of parsedConversations) {
      if (conv.sourceId && seenSourceIds.has(conv.sourceId)) {
        skippedCount += 1;
        continue;
      }

      if (conv.sourceId) {
        seenSourceIds.add(conv.sourceId);
      }

      const convId = crypto.randomUUID();
      const baseTime = conv.createdAt ?? Date.now();
      const createdAt = new Date(baseTime);
      const updatedAt = new Date(conv.updatedAt ?? baseTime);

      await tx.insert(conversations).values({
        id: convId,
        userId,
        title: conv.title,
        importSourceId: conv.sourceId ?? null,
        createdAt,
        updatedAt,
      });

      for (let i = 0; i < conv.messages.length; i++) {
        const msg = conv.messages[i];
        const msgId = crypto.randomUUID();
        const msgDate = new Date(msg.createdAt ?? baseTime + i);

        await tx.insert(messages).values({
          id: msgId,
          conversationId: convId,
          role: msg.role,
          content: msg.content,
          createdAt: msgDate,
          updatedAt: msgDate,
        });

        if (msg.attachments && msg.attachments.length > 0) {
          await tx.insert(attachments).values(
            msg.attachments.map((att) => ({
              id: crypto.randomUUID(),
              messageId: msgId,
              fileName: att.fileName,
              mimeType: att.mimeType,
              fileSize: att.fileSize,
              storageKey: null,
              createdAt: msgDate,
            }))
          );
        }
      }

      importedCount += 1;
    }

    return { importedCount, skippedCount };
  });

  const userConversations = await listUserConversations(userId);
  return {
    ...stats,
    conversations: userConversations,
  };
}
