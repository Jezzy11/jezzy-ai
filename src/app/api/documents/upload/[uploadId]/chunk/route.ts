import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import {
  appendUploadChunk,
  UploadStorageError,
} from "@/lib/rag/upload-storage";
import { ObjectStorageConfigurationError } from "@/lib/storage/object-storage";

interface RouteContext {
  params: Promise<{ uploadId: string }>;
}

export async function PUT(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    rateLimitBucket: "api-documents-upload-chunk",
    rateLimitMax: 300,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const { uploadId } = await context.params;
    const rawChunkIdx = req.headers.get("x-chunk-index");
    const chunkIndex = rawChunkIdx !== null ? Number(rawChunkIdx) : NaN;

    const result = await appendUploadChunk(
      authCheck.session.user.id,
      uploadId,
      chunkIndex,
      req.body
    );

    return jsonOk(result);
  } catch (error) {
    if (
      error instanceof UploadStorageError ||
      error instanceof ObjectStorageConfigurationError
    ) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/documents/upload/[uploadId]/chunk PUT] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to upload file chunk.", 500);
  }
}
