import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import { verifyUserConversationOwnership } from "@/lib/db/conversations";
import {
  assertConversationAttachmentCapacity,
  DocumentServiceError,
} from "@/lib/rag/service";
import {
  initChunkedUploadSession,
  UploadStorageError,
} from "@/lib/rag/upload-storage";
import { ObjectStorageConfigurationError } from "@/lib/storage/object-storage";
import type { DocumentScope } from "@/types/chat";

export async function POST(req: Request) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    requireJson: true,
    rateLimitBucket: "api-documents-upload-init",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const body = (await req.json().catch(() => null)) as {
      fileName?: unknown;
      mimeType?: unknown;
      fileSize?: unknown;
      totalChunks?: unknown;
      conversationId?: unknown;
      scope?: unknown;
    } | null;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonError("Request body must be a JSON object.", 400);
    }

    const scope: DocumentScope =
      body.scope === "saved"
        ? "saved"
        : body.scope === "draft"
          ? "draft"
          : "conversation";
    const conversationId =
      scope === "conversation" &&
      typeof body.conversationId === "string" &&
      body.conversationId.trim()
        ? body.conversationId.trim().slice(0, 128)
        : null;

    if (scope === "conversation") {
      if (!conversationId) {
        return jsonError("A conversation ID is required.", 400);
      }
      const owns = await verifyUserConversationOwnership(
        authCheck.session.user.id,
        conversationId
      );
      if (!owns) {
        return jsonError("Conversation not found.", 404);
      }
    }

    const fileSize = typeof body.fileSize === "number" ? body.fileSize : NaN;
    if (conversationId && Number.isFinite(fileSize) && fileSize > 0) {
      await assertConversationAttachmentCapacity(
        authCheck.session.user.id,
        conversationId,
        fileSize
      );
    }

    const sessionMeta = await initChunkedUploadSession(
      authCheck.session.user.id,
      {
        fileName: typeof body.fileName === "string" ? body.fileName : "",
        mimeType: typeof body.mimeType === "string" ? body.mimeType : "",
        fileSize,
        totalChunks:
          typeof body.totalChunks === "number" ? body.totalChunks : NaN,
        conversationId,
        scope,
      }
    );

    return jsonOk({ uploadId: sessionMeta.uploadId }, 201);
  } catch (error) {
    if (
      error instanceof UploadStorageError ||
      error instanceof DocumentServiceError ||
      error instanceof ObjectStorageConfigurationError
    ) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/documents/upload/init POST] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to initialize file upload.", 500);
  }
}
