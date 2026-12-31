import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import {
  addUserConversationMessage,
  ConversationValidationError,
} from "@/lib/db/conversations";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    requireJson: true,
    rateLimitBucket: "api-conversation-messages-post",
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
    const body = (await req.json().catch(() => null)) as {
      role?: unknown;
      content?: unknown;
      attachments?: unknown;
      citations?: unknown;
      webSources?: unknown;
      generatedFiles?: unknown;
      titleIfFirst?: unknown;
    } | null;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonError("Request body must be a JSON object.", 400);
    }

    const result = await addUserConversationMessage(
      authCheck.session.user.id,
      id,
      {
        role: body.role,
        content: body.content,
        attachments: body.attachments,
        citations: body.citations,
        webSources: body.webSources,
        generatedFiles: body.generatedFiles,
        titleIfFirst: body.titleIfFirst,
      }
    );

    if (!result) {
      return jsonError("Conversation not found.", 404);
    }

    return jsonOk(result, 201);
  } catch (error) {
    if (error instanceof ConversationValidationError) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/conversations/[id]/messages POST] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to save message right now.", 500);
  }
}
