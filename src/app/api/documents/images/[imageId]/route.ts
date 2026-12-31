import { NextResponse } from "next/server";
import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import {
  deleteUserTempImage,
  readUserTempImage,
  UploadStorageError,
} from "@/lib/rag/upload-storage";
import { ObjectStorageConfigurationError } from "@/lib/storage/object-storage";

interface RouteContext {
  params: Promise<{ imageId: string }>;
}

export async function GET(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    rateLimitBucket: "api-documents-image-get",
    rateLimitMax: 120,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const { imageId } = await context.params;
    const found = await readUserTempImage(authCheck.session.user.id, imageId);
    if (!found) {
      return jsonError("Image not found.", 404);
    }

    return new NextResponse(new Uint8Array(found.buffer), {
      status: 200,
      headers: {
        "Content-Type": found.meta.mimeType,
        "Content-Length": String(found.buffer.length),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  } catch (error) {
    if (
      error instanceof UploadStorageError ||
      error instanceof ObjectStorageConfigurationError
    ) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/documents/images/[imageId] GET] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to load image.", 500);
  }
}

export async function DELETE(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    rateLimitBucket: "api-documents-image-delete",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const { imageId } = await context.params;
    const deleted = await deleteUserTempImage(authCheck.session.user.id, imageId);
    return jsonOk({ deleted });
  } catch (error) {
    if (
      error instanceof UploadStorageError ||
      error instanceof ObjectStorageConfigurationError
    ) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/documents/images/[imageId] DELETE] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to remove temporary image.", 500);
  }
}
