import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import {
  ConversationValidationError,
  importLocalConversationsForUser,
} from "@/lib/db/conversations";

export const maxDuration = 60;

export async function POST(req: Request) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    requireJson: true,
    rateLimitBucket: "api-conversations-import",
    rateLimitMax: 20,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const body = (await req.json().catch(() => null)) as {
      conversations?: unknown;
    } | null;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonError("Request body must be a JSON object.", 400);
    }

    const result = await importLocalConversationsForUser(
      authCheck.session.user.id,
      body.conversations
    );

    return jsonOk(result);
  } catch (error) {
    if (error instanceof ConversationValidationError) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/conversations/import POST] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to import local conversations right now.", 500);
  }
}
