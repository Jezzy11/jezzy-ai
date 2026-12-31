import { connection } from "next/server";
import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import {
  clearUserConversations,
  ConversationValidationError,
  createUserConversation,
  listUserConversations,
} from "@/lib/db/conversations";

export async function GET(req: Request) {
  await connection();

  const authCheck = await requireAuthenticatedApiRequest(req, {
    rateLimitBucket: "api-conversations-list",
    rateLimitMax: 120,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const url = new URL(req.url);
    const searchQuery = url.searchParams.get("q")?.trim().slice(0, 120) || undefined;
    const items = await listUserConversations(
      authCheck.session.user.id,
      searchQuery
    );
    return jsonOk({
      userId: authCheck.session.user.id,
      conversations: items,
    });
  } catch (error) {
    console.error(
      "[api/conversations GET] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to load conversations right now.", 500);
  }
}

export async function POST(req: Request) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    requireJson: true,
    rateLimitBucket: "api-conversations-create",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const body = (await req.json().catch(() => null)) as {
      title?: unknown;
    } | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonError("Request body must be a JSON object.", 400);
    }

    const conversation = await createUserConversation(
      authCheck.session.user.id,
      body.title
    );
    return jsonOk({ conversation }, 201);
  } catch (error) {
    if (error instanceof ConversationValidationError) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/conversations POST] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to create conversation right now.", 500);
  }
}

export async function DELETE(req: Request) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    rateLimitBucket: "api-conversations-clear",
    rateLimitMax: 20,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const deletedCount = await clearUserConversations(
      authCheck.session.user.id
    );
    return jsonOk({ deletedCount });
  } catch (error) {
    console.error(
      "[api/conversations DELETE] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to clear conversations right now.", 500);
  }
}
