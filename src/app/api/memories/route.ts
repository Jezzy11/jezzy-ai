import { connection } from "next/server";
import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import {
  clearUserMemories,
  createUserMemory,
  getUserMemoryState,
  MemoryValidationError,
  setUserMemoryEnabled,
} from "@/lib/memory/service";

export async function GET(req: Request) {
  await connection();

  const authCheck = await requireAuthenticatedApiRequest(req, {
    rateLimitBucket: "api-memories-get",
    rateLimitMax: 120,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const state = await getUserMemoryState(authCheck.session.user.id);
    return jsonOk(state);
  } catch (error) {
    console.error(
      "[api/memories GET] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to load saved memories right now.", 500);
  }
}

export async function POST(req: Request) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    requireJson: true,
    rateLimitBucket: "api-memories-post",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const body = (await req.json().catch(() => null)) as {
      content?: unknown;
      category?: unknown;
      sourceConversationId?: unknown;
    } | null;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonError("Request body must be a JSON object.", 400);
    }

    const result = await createUserMemory(authCheck.session.user.id, {
      content: body.content,
      category: body.category,
      sourceConversationId:
        typeof body.sourceConversationId === "string"
          ? body.sourceConversationId
          : null,
    });

    return jsonOk(result, result.created ? 201 : 200);
  } catch (error) {
    if (error instanceof MemoryValidationError) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/memories POST] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to save memory right now.", 500);
  }
}

export async function PATCH(req: Request) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    requireJson: true,
    rateLimitBucket: "api-memories-toggle",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const body = (await req.json().catch(() => null)) as {
      memoryEnabled?: unknown;
    } | null;

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      typeof body.memoryEnabled !== "boolean"
    ) {
      return jsonError("memoryEnabled must be a boolean.", 400);
    }

    const memoryEnabled = await setUserMemoryEnabled(
      authCheck.session.user.id,
      body.memoryEnabled
    );
    return jsonOk({ memoryEnabled });
  } catch (error) {
    console.error(
      "[api/memories PATCH] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to update memory preference right now.", 500);
  }
}

export async function DELETE(req: Request) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    rateLimitBucket: "api-memories-clear",
    rateLimitMax: 20,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const deletedCount = await clearUserMemories(authCheck.session.user.id);
    return jsonOk({ cleared: true, deletedCount });
  } catch (error) {
    console.error(
      "[api/memories DELETE] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to clear saved memories right now.", 500);
  }
}
