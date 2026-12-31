import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import { isImageAttachment } from "@/lib/attachments";
import {
  DocumentServiceError,
  processAndIndexDocument,
} from "@/lib/rag/service";
import {
  finalizeChunkedUploadSession,
  safeRemoveFile,
  saveTempImageFromPath,
  UploadStorageError,
} from "@/lib/rag/upload-storage";
import { ObjectStorageConfigurationError } from "@/lib/storage/object-storage";

interface RouteContext {
  params: Promise<{ uploadId: string }>;
}

export const maxDuration = 60;

export async function POST(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    rateLimitBucket: "api-documents-upload-complete",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  let partPath: string | undefined;
  let metaPath: string | undefined;

  try {
    const { uploadId } = await context.params;
    const finalized = await finalizeChunkedUploadSession(
      authCheck.session.user.id,
      uploadId
    );
    partPath = finalized.filePath;
    metaPath = finalized.metaPath;

    if (isImageAttachment(finalized.mimeType)) {
      const imageMeta = await saveTempImageFromPath(
        authCheck.session.user.id,
        finalized.filePath,
        finalized.fileName,
        finalized.mimeType,
        finalized.fileSize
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
      filePath: finalized.filePath,
      fileName: finalized.fileName,
      mimeType: finalized.mimeType,
      fileSize: finalized.fileSize,
      sha256: finalized.sha256,
      conversationId: finalized.conversationId,
      scope: finalized.scope,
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
      "[api/documents/upload/[uploadId]/complete POST] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to finalize and process uploaded file.", 500);
  } finally {
    await safeRemoveFile(partPath);
    await safeRemoveFile(metaPath);
  }
}
