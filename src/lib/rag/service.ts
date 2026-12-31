import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import {
  computeConversationAttachmentCapacity,
  formatFileSize,
  MAX_CONVERSATION_ATTACHMENT_BYTES,
  MAX_CONVERSATION_ATTACHMENTS,
} from "@/lib/attachments";
import { getDb } from "@/lib/db";
import {
  getConversationAttachmentUsage,
  verifyUserConversationOwnership,
} from "@/lib/db/conversations";
import { documentChunks, documents } from "@/lib/db/schema";
import { chunkExtractedDocument } from "@/lib/rag/chunker";
import { embedDocumentChunks } from "@/lib/rag/embeddings";
import {
  DocumentExtractionError,
  extractDocumentFromFile,
} from "@/lib/rag/extractors";
import type {
  ConversationAttachmentCapacity,
  DocumentScope,
  DocumentSummaryInfo,
  SupportedAttachmentMimeType,
} from "@/types/chat";

const CHUNK_INSERT_BATCH_SIZE = 80;
const MAX_SAVED_DOCS_PER_USER = 50;
const MAX_DRAFT_DOCS_PER_USER = 25;
const DRAFT_DOC_MAX_AGE_MS = 24 * 60 * 60 * 1000;

async function cleanupExpiredDraftDocuments(userId: string): Promise<void> {
  const db = getDb();
  const cutoff = new Date(Date.now() - DRAFT_DOC_MAX_AGE_MS);
  await db
    .delete(documents)
    .where(
      and(
        eq(documents.userId, userId),
        eq(documents.scope, "draft"),
        isNull(documents.conversationId),
        lt(documents.createdAt, cutoff)
      )
    )
    .catch(() => {});
}

export async function assertConversationAttachmentCapacity(
  userId: string,
  conversationId: string,
  incomingFileSize: number
): Promise<void> {
  const usage = await getConversationAttachmentUsage(userId, conversationId);
  if (usage.count + 1 > MAX_CONVERSATION_ATTACHMENTS) {
    throw new DocumentServiceError(
      `This conversation has reached Jezzy AI's ${MAX_CONVERSATION_ATTACHMENTS}-attachment limit. Remove existing files or start a new chat.`,
      400
    );
  }
  if (usage.totalBytes + incomingFileSize > MAX_CONVERSATION_ATTACHMENT_BYTES) {
    const remaining = Math.max(0, MAX_CONVERSATION_ATTACHMENT_BYTES - usage.totalBytes);
    throw new DocumentServiceError(
      `Adding this file (${formatFileSize(incomingFileSize)}) would exceed Jezzy AI's ${formatFileSize(MAX_CONVERSATION_ATTACHMENT_BYTES)} combined conversation limit (${formatFileSize(remaining)} remaining).`,
      413
    );
  }
}

export class DocumentServiceError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "DocumentServiceError";
    this.status = status;
  }
}

export function mapDocumentRowToSummary(
  row: typeof documents.$inferSelect
): DocumentSummaryInfo {
  return {
    id: row.id,
    title: row.title,
    fileName: row.fileName,
    mimeType: row.mimeType,
    fileSize: row.fileSize,
    scope: row.scope,
    conversationId: row.conversationId,
    status: row.status,
    errorMessage: row.errorMessage,
    pageCount: row.pageCount,
    sheetCount: row.sheetCount,
    chunkCount: row.chunkCount,
    charCount: row.charCount,
    summaryText: row.summaryText,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

export async function processAndIndexDocument(input: {
  userId: string;
  filePath: string;
  fileName: string;
  mimeType: SupportedAttachmentMimeType;
  fileSize: number;
  sha256: string;
  conversationId: string | null;
  scope: DocumentScope;
}): Promise<{ document: DocumentSummaryInfo; deduplicated: boolean }> {
  const db = getDb();
  const {
    userId,
    filePath,
    fileName,
    mimeType,
    fileSize,
    sha256,
    conversationId,
    scope,
  } = input;

  if (scope === "conversation") {
    if (!conversationId) {
      throw new DocumentServiceError(
        "A conversation ID is required for conversation-scoped documents.",
        400
      );
    }
    const ownsConversation = await verifyUserConversationOwnership(
      userId,
      conversationId
    );
    if (!ownsConversation) {
      throw new DocumentServiceError("Conversation not found.", 404);
    }
  }

  // Deduplicate identical uploads in the exact same scope/conversation for this user.
  const normalizedConversationId = scope === "conversation" ? conversationId : null;
  if (scope === "draft") {
    await cleanupExpiredDraftDocuments(userId);
  }

  const existingMatches = await db
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.userId, userId),
        eq(documents.scope, scope),
        eq(documents.sha256, sha256),
        eq(documents.status, "ready"),
        normalizedConversationId
          ? eq(documents.conversationId, normalizedConversationId)
          : isNull(documents.conversationId)
      )
    )
    .limit(1);

  if (existingMatches.length > 0) {
    return {
      document: mapDocumentRowToSummary(existingMatches[0]),
      deduplicated: true,
    };
  }

  // Enforce Jezzy's per-conversation, draft, or saved-library limits.
  if (scope === "saved") {
    const existingSaved = await db
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.userId, userId), eq(documents.scope, "saved")));

    if (existingSaved.length >= MAX_SAVED_DOCS_PER_USER) {
      throw new DocumentServiceError(
        `Saved knowledge library limit reached (${MAX_SAVED_DOCS_PER_USER} documents). Please delete older saved documents first.`,
        400
      );
    }
  } else if (scope === "draft") {
    const existingDrafts = await db
      .select({ id: documents.id, fileSize: documents.fileSize })
      .from(documents)
      .where(
        and(
          eq(documents.userId, userId),
          eq(documents.scope, "draft"),
          isNull(documents.conversationId)
        )
      );
    if (existingDrafts.length >= MAX_DRAFT_DOCS_PER_USER) {
      throw new DocumentServiceError(
        "Too many uncommitted draft attachments. Remove unused files or send your draft before uploading more.",
        400
      );
    }
    if (fileSize > MAX_CONVERSATION_ATTACHMENT_BYTES) {
      throw new DocumentServiceError(
        `Adding this file (${formatFileSize(fileSize)}) exceeds Jezzy AI's ${formatFileSize(MAX_CONVERSATION_ATTACHMENT_BYTES)} combined conversation limit.`,
        413
      );
    }
  } else {
    await assertConversationAttachmentCapacity(
      userId,
      conversationId!,
      fileSize
    );
  }

  const docId = crypto.randomUUID();
  const now = new Date();
  await db.insert(documents).values({
    id: docId,
    userId,
    conversationId: normalizedConversationId,
    scope,
    title: fileName,
    fileName,
    mimeType,
    fileSize,
    sha256,
    status: "processing",
    createdAt: now,
    updatedAt: now,
  });

  try {
    const extraction = await extractDocumentFromFile(
      filePath,
      fileName,
      mimeType
    );
    const preparedChunks = chunkExtractedDocument(extraction);
    if (preparedChunks.length === 0) {
      throw new DocumentExtractionError(
        `No usable text chunks could be extracted from "${fileName}".`
      );
    }

    const embedded = await embedDocumentChunks(
      preparedChunks.map((chunk) => chunk.content)
    );

    await db.transaction(async (tx) => {
      for (let i = 0; i < preparedChunks.length; i += CHUNK_INSERT_BATCH_SIZE) {
        const batch = preparedChunks.slice(i, i + CHUNK_INSERT_BATCH_SIZE);
        await tx.insert(documentChunks).values(
          batch.map((chunk, batchOffset) => ({
            id: crypto.randomUUID(),
            documentId: docId,
            userId,
            chunkIndex: chunk.chunkIndex,
            content: chunk.content,
            tokenEstimate: chunk.tokenEstimate,
            pageStart: chunk.pageStart,
            pageEnd: chunk.pageEnd,
            sectionTitle: chunk.sectionTitle,
            rowStart: chunk.rowStart,
            rowEnd: chunk.rowEnd,
            embedding: embedded.embeddings[i + batchOffset] ?? null,
          }))
        );
      }

      await tx
        .update(documents)
        .set({
          status: "ready",
          errorMessage: null,
          pageCount: extraction.pageCount,
          sheetCount: extraction.sheetCount,
          chunkCount: preparedChunks.length,
          charCount: extraction.charCount,
          summaryText: extraction.summaryText,
          embeddingProvider: embedded.provider,
          embeddingModel: embedded.model,
          updatedAt: new Date(),
        })
        .where(and(eq(documents.id, docId), eq(documents.userId, userId)));
    });

    const [readyRow] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, docId), eq(documents.userId, userId)))
      .limit(1);

    return {
      document: mapDocumentRowToSummary(readyRow),
      deduplicated: false,
    };
  } catch (error) {
    const failureMessage =
      error instanceof DocumentExtractionError
        ? error.message
        : `Failed to process "${fileName}". Please verify the file is not corrupted.`;

    await db
      .update(documents)
      .set({
        status: "failed",
        errorMessage: failureMessage,
        updatedAt: new Date(),
      })
      .where(and(eq(documents.id, docId), eq(documents.userId, userId)))
      .catch(() => {});

    if (error instanceof DocumentExtractionError) {
      throw new DocumentServiceError(error.message, error.status);
    }
    throw new DocumentServiceError(failureMessage, 422);
  }
}

export async function listUserKnowledgeDocuments(
  userId: string,
  conversationId?: string | null
): Promise<{
  conversationDocuments: DocumentSummaryInfo[];
  savedDocuments: DocumentSummaryInfo[];
  capacity: ConversationAttachmentCapacity;
}> {
  const db = getDb();

  if (conversationId) {
    const owns = await verifyUserConversationOwnership(userId, conversationId);
    if (!owns) {
      throw new DocumentServiceError("Conversation not found.", 404);
    }
  }

  const rows = await db
    .select()
    .from(documents)
    .where(
      conversationId
        ? and(
            eq(documents.userId, userId),
            or(
              eq(documents.scope, "saved"),
              and(
                eq(documents.scope, "conversation"),
                eq(documents.conversationId, conversationId)
              )
            )
          )
        : and(eq(documents.userId, userId), eq(documents.scope, "saved"))
    )
    .orderBy(desc(documents.updatedAt));

  const conversationDocuments: DocumentSummaryInfo[] = [];
  const savedDocuments: DocumentSummaryInfo[] = [];

  for (const row of rows) {
    const mapped = mapDocumentRowToSummary(row);
    if (mapped.scope === "saved") {
      savedDocuments.push(mapped);
    } else {
      conversationDocuments.push(mapped);
    }
  }

  const usage = conversationId
    ? await getConversationAttachmentUsage(userId, conversationId)
    : { count: 0, totalBytes: 0 };

  return {
    conversationDocuments,
    savedDocuments,
    capacity: computeConversationAttachmentCapacity(
      usage.count,
      usage.totalBytes
    ),
  };
}

export async function updateUserDocumentMetadata(
  userId: string,
  documentId: string,
  updates: {
    scope?: DocumentScope;
    conversationId?: string | null;
    title?: string;
  }
): Promise<DocumentSummaryInfo | null> {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
    .limit(1);

  if (!existing) return null;

  let nextScope = existing.scope;
  let nextConversationId = existing.conversationId;
  let nextTitle = existing.title;

  if (updates.title !== undefined) {
    const cleaned = updates.title.replace(/\s+/g, " ").trim().slice(0, 120);
    if (!cleaned) {
      throw new DocumentServiceError("Document title cannot be empty.", 400);
    }
    nextTitle = cleaned;
  }

  if (updates.scope === "saved") {
    const savedCountRows = await db
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.userId, userId), eq(documents.scope, "saved")));

    if (
      existing.scope !== "saved" &&
      savedCountRows.length >= MAX_SAVED_DOCS_PER_USER
    ) {
      throw new DocumentServiceError(
        `Saved knowledge library limit reached (${MAX_SAVED_DOCS_PER_USER} documents).`,
        400
      );
    }

    nextScope = "saved";
    // Detach conversationId so deleting an older conversation preserves saved knowledge.
    nextConversationId = null;
  } else if (updates.scope === "draft") {
    nextScope = "draft";
    nextConversationId = null;
  } else if (updates.scope === "conversation") {
    const targetConvId = updates.conversationId ?? existing.conversationId;
    if (!targetConvId) {
      throw new DocumentServiceError(
        "A target conversation ID is required to move a saved document back to conversation scope.",
        400
      );
    }
    const owns = await verifyUserConversationOwnership(userId, targetConvId);
    if (!owns) {
      throw new DocumentServiceError("Conversation not found.", 404);
    }
    nextScope = "conversation";
    nextConversationId = targetConvId;
  }

  const [updated] = await db
    .update(documents)
    .set({
      scope: nextScope,
      conversationId: nextConversationId,
      title: nextTitle,
      updatedAt: new Date(),
    })
    .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
    .returning();

  return updated ? mapDocumentRowToSummary(updated) : null;
}

export async function deleteUserDocument(
  userId: string,
  documentId: string
): Promise<boolean> {
  const db = getDb();
  const deleted = await db
    .delete(documents)
    .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
    .returning({ id: documents.id });

  return deleted.length > 0;
}
