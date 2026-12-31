import { NextResponse } from "next/server";
import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import { sanitizeFilename } from "@/lib/attachments";
import {
  deleteUserGeneratedArtifact,
  readUserGeneratedArtifactFile,
} from "@/lib/generators/artifact-storage";
import { ObjectStorageConfigurationError } from "@/lib/storage/object-storage";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    rateLimitBucket: "api-artifacts-download",
    rateLimitMax: 120,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  const { id } = await context.params;
  if (!id || id.length > 128) {
    return jsonError("Generated file not found.", 404);
  }

  let found: Awaited<ReturnType<typeof readUserGeneratedArtifactFile>>;
  try {
    found = await readUserGeneratedArtifactFile(authCheck.session.user.id, id);
  } catch (error) {
    if (error instanceof ObjectStorageConfigurationError) {
      return jsonError(error.message, error.status);
    }
    throw error;
  }
  if (!found) {
    return jsonError("Generated file not found.", 404);
  }

  const url = new URL(req.url);
  const forceDownload = url.searchParams.get("download") === "1";
  const safeName = sanitizeFilename(found.artifact.fileName).replace(/"/g, "_");
  const disposition =
    found.artifact.kind === "image" && !forceDownload
      ? `inline; filename="${safeName}"`
      : `attachment; filename="${safeName}"`;

  return new NextResponse(new Uint8Array(found.buffer), {
    status: 200,
    headers: {
      "Content-Type": found.artifact.mimeType,
      "Content-Length": String(found.buffer.length),
      "Content-Disposition": disposition,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}

export async function DELETE(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    rateLimitBucket: "api-artifacts-delete",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  const { id } = await context.params;
  if (!id || id.length > 128) {
    return jsonError("Generated file not found.", 404);
  }

  const deleted = await deleteUserGeneratedArtifact(
    authCheck.session.user.id,
    id
  );
  if (!deleted) {
    return jsonError("Generated file not found.", 404);
  }

  return jsonOk({ deleted: true });
}
