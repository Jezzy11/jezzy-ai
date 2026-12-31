import { connection } from "next/server";
import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import {
  ConversationValidationError,
  deleteUserConversation,
  getUserConversation,
  updateUserConversationTitle,
} from "@/lib/db/conversations";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: Request, context: RouteContext) {
  await connection();

  const authCheck = await requireAuthenticatedApiRequest(req, {
    rateLimitBucket: "api-conversation-get",
    rateLimitMax: 120,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const { id } = await context.params;
    if (!id || id.length > 128) {
      return jsonError("Conversation not found.", 404);
    }
    const conversation = await getUserConversation(authCheck.session.user.id, id);
    if (!conversation) {
      return jsonError("Conversation not found.", 404);
    }
    return jsonOk({ conversation });
  } catch (error) {
    console.error(
      "[api/conversations/[id] GET] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to load conversation right now.", 500);
  }
}

export async function PATCH(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    requireJson: true,
    rateLimitBucket: "api-conversation-patch",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const { id } = await context.params;
    if (!id || id.length > 128) {
      return jsonError("Conversation not found.", 404);
    }
    const body = (await req.json().catch(() => null)) as {
      title?: unknown;
    } | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonError("Request body must be a JSON object.", 400);
    }

    const updated = await updateUserConversationTitle(
      authCheck.session.user.id,
      id,
      body.title
    );
    if (!updated) {
      return jsonError("Conversation not found.", 404);
    }
    return jsonOk({ conversation: updated });
  } catch (error) {
    if (error instanceof ConversationValidationError) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/conversations/[id] PATCH] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to update conversation right now.", 500);
  }
}

export async function DELETE(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    rateLimitBucket: "api-conversation-delete",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const { id } = await context.params;
    if (!id || id.length > 128) {
      return jsonError("Conversation not found.", 404);
    }
    const deleted = await deleteUserConversation(authCheck.session.user.id, id);
    if (!deleted) {
      return jsonError("Conversation not found.", 404);
    }
    return jsonOk({ deleted: true });
  } catch (error) {
    console.error(
      "[api/conversations/[id] DELETE] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to delete conversation right now.", 500);
  }
}
