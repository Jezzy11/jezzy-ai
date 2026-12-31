import { connection } from "next/server";
import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import {
  DocumentServiceError,
  listUserKnowledgeDocuments,
} from "@/lib/rag/service";
import { clearUserTempUploads } from "@/lib/rag/upload-storage";

export async function GET(req: Request) {
  await connection();

  const authCheck = await requireAuthenticatedApiRequest(req, {
    rateLimitBucket: "api-documents-list",
    rateLimitMax: 120,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const url = new URL(req.url);
    const rawConvId = url.searchParams.get("conversationId")?.trim() || null;
    const result = await listUserKnowledgeDocuments(
      authCheck.session.user.id,
      rawConvId
    );
    return jsonOk(result);
  } catch (error) {
    if (error instanceof DocumentServiceError) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/documents GET] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to load documents right now.", 500);
  }
}

export async function DELETE(req: Request) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    rateLimitBucket: "api-documents-temp-cleanup",
    rateLimitMax: 30,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  await clearUserTempUploads(authCheck.session.user.id);
  return jsonOk({ clearedTempUploads: true });
}
