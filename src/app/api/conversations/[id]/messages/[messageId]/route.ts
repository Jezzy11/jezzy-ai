import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import {
  ConversationValidationError,
  editUserConversationMessage,
  truncateFromConversationMessage,
} from "@/lib/db/conversations";

interface RouteContext {
  params: Promise<{ id: string; messageId: string }>;
}

export async function PATCH(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    requireJson: true,
    rateLimitBucket: "api-conversation-message-edit",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const { id, messageId } = await context.params;
    if (!id || id.length > 128 || !messageId || messageId.length > 128) {
      return jsonError("Conversation or message not found.", 404);
    }
    const body = (await req.json().catch(() => null)) as {
      content?: unknown;
    } | null;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonError("Request body must be a JSON object.", 400);
    }

    const updated = await editUserConversationMessage(
      authCheck.session.user.id,
      id,
      messageId,
      body.content
    );
    if (!updated) {
      return jsonError("Conversation or message not found.", 404);
    }

    return jsonOk({ conversation: updated });
  } catch (error) {
    if (error instanceof ConversationValidationError) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/conversations/[id]/messages/[messageId] PATCH] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to update message right now.", 500);
  }
}

export async function DELETE(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    rateLimitBucket: "api-conversation-message-truncate",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const { id, messageId } = await context.params;
    if (!id || id.length > 128 || !messageId || messageId.length > 128) {
      return jsonError("Conversation or message not found.", 404);
    }
    const result = await truncateFromConversationMessage(
      authCheck.session.user.id,
      id,
      messageId
    );
    if (!result) {
      return jsonError("Conversation or message not found.", 404);
    }

    return jsonOk(result);
  } catch (error) {
    if (error instanceof ConversationValidationError) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/conversations/[id]/messages/[messageId] DELETE] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to update conversation messages right now.", 500);
  }
}
