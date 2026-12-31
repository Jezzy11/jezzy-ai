import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import {
  deleteUserDocument,
  DocumentServiceError,
  updateUserDocumentMetadata,
} from "@/lib/rag/service";
import type { DocumentScope } from "@/types/chat";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    requireJson: true,
    rateLimitBucket: "api-documents-patch",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const { id } = await context.params;
    if (!id || id.length > 128) {
      return jsonError("Document not found.", 404);
    }

    const body = (await req.json().catch(() => null)) as {
      scope?: unknown;
      conversationId?: unknown;
      title?: unknown;
    } | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonError("Request body must be a JSON object.", 400);
    }

    let scope: DocumentScope | undefined;
    if (body.scope !== undefined) {
      if (
        body.scope !== "conversation" &&
        body.scope !== "saved" &&
        body.scope !== "draft"
      ) {
        return jsonError("Invalid document scope.", 400);
      }
      scope = body.scope;
    }

    const conversationId =
      typeof body.conversationId === "string" && body.conversationId.trim()
        ? body.conversationId.trim().slice(0, 128)
        : undefined;

    const title = typeof body.title === "string" ? body.title : undefined;

    const updated = await updateUserDocumentMetadata(
      authCheck.session.user.id,
      id,
      { scope, conversationId, title }
    );
    if (!updated) {
      return jsonError("Document not found.", 404);
    }

    return jsonOk({ document: updated });
  } catch (error) {
    if (error instanceof DocumentServiceError) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/documents/[id] PATCH] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to update document right now.", 500);
  }
}

export async function DELETE(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    rateLimitBucket: "api-documents-delete",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const { id } = await context.params;
    if (!id || id.length > 128) {
      return jsonError("Document not found.", 404);
    }

    const deleted = await deleteUserDocument(authCheck.session.user.id, id);
    if (!deleted) {
      return jsonError("Document not found.", 404);
    }

    return jsonOk({ deleted: true });
  } catch (error) {
    console.error(
      "[api/documents/[id] DELETE] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to delete document right now.", 500);
  }
}
