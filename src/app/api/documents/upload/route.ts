import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import { isImageAttachment } from "@/lib/attachments";
import {
  assertConversationAttachmentCapacity,
  DocumentServiceError,
  processAndIndexDocument,
} from "@/lib/rag/service";
import { verifyUserConversationOwnership } from "@/lib/db/conversations";
import {
  safeRemoveFile,
  saveTempImageFromPath,
  saveWebFileStreamToTemp,
  UploadStorageError,
} from "@/lib/rag/upload-storage";
import { ObjectStorageConfigurationError } from "@/lib/storage/object-storage";
import type { DocumentScope } from "@/types/chat";

export const maxDuration = 60;

export async function POST(req: Request) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    rateLimitBucket: "api-documents-upload",
    rateLimitMax: 45,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  let tempFilePath: string | undefined;

  try {
    const formData = await req.formData().catch(() => null);
    if (!formData) {
      return jsonError("Expected a multipart/form-data upload.", 400);
    }

    const fileEntry = formData.get("file");
    if (!(fileEntry instanceof File)) {
      return jsonError("A file field is required.", 400);
    }

    const rawScope = formData.get("scope");
    const scope: DocumentScope =
      rawScope === "saved"
        ? "saved"
        : rawScope === "draft"
          ? "draft"
          : "conversation";
    const rawConvId = formData.get("conversationId");
    const conversationId =
      scope === "conversation" &&
      typeof rawConvId === "string" &&
      rawConvId.trim()
        ? rawConvId.trim().slice(0, 128)
        : null;

    const saved = await saveWebFileStreamToTemp(
      authCheck.session.user.id,
      fileEntry
    );
    tempFilePath = saved.filePath;

    if (isImageAttachment(saved.mimeType)) {
      if (conversationId) {
        const owns = await verifyUserConversationOwnership(
          authCheck.session.user.id,
          conversationId
        );
        if (!owns) {
          return jsonError("Conversation not found.", 404);
        }
        await assertConversationAttachmentCapacity(
          authCheck.session.user.id,
          conversationId,
          saved.fileSize
        );
      }
      const imageMeta = await saveTempImageFromPath(
        authCheck.session.user.id,
        saved.filePath,
        saved.fileName,
        saved.mimeType,
        saved.fileSize
      );
      return jsonOk(
        {
          kind: "image" as const,
          imageUpload: {
            imageId: imageMeta.imageId,
            fileName: imageMeta.fileName,
            mimeType: imageMeta.mimeType,
            fileSize: imageMeta.fileSize,
          },
        },
        201
      );
    }

    const result = await processAndIndexDocument({
      userId: authCheck.session.user.id,
      filePath: saved.filePath,
      fileName: saved.fileName,
      mimeType: saved.mimeType,
      fileSize: saved.fileSize,
      sha256: saved.sha256,
      conversationId,
      scope,
    });

    return jsonOk(
      {
        kind: "document" as const,
        document: result.document,
        deduplicated: result.deduplicated,
      },
      result.deduplicated ? 200 : 201
    );
  } catch (error) {
    if (
      error instanceof UploadStorageError ||
      error instanceof DocumentServiceError ||
      error instanceof ObjectStorageConfigurationError
    ) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/documents/upload POST] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to upload and process this file right now.", 500);
  } finally {
    await safeRemoveFile(tempFilePath);
  }
}
