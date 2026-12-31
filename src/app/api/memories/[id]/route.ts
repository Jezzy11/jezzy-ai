import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import {
  deleteUserMemory,
  MemoryValidationError,
  updateUserMemory,
} from "@/lib/memory/service";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    requireJson: true,
    rateLimitBucket: "api-memories-item-patch",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const { id } = await context.params;
    if (!id || id.length > 128) {
      return jsonError("Memory not found.", 404);
    }

    const body = (await req.json().catch(() => null)) as {
      content?: unknown;
      category?: unknown;
    } | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonError("Request body must be a JSON object.", 400);
    }

    const updated = await updateUserMemory(authCheck.session.user.id, id, {
      content: body.content,
      category: body.category,
    });
    if (!updated) {
      return jsonError("Memory not found.", 404);
    }

    return jsonOk({ memory: updated });
  } catch (error) {
    if (error instanceof MemoryValidationError) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/memories/[id] PATCH] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to update memory right now.", 500);
  }
}

export async function DELETE(req: Request, context: RouteContext) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    rateLimitBucket: "api-memories-item-delete",
    rateLimitMax: 60,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const { id } = await context.params;
    if (!id || id.length > 128) {
      return jsonError("Memory not found.", 404);
    }

    const deleted = await deleteUserMemory(authCheck.session.user.id, id);
    if (!deleted) {
      return jsonError("Memory not found.", 404);
    }

    return jsonOk({ deleted: true });
  } catch (error) {
    console.error(
      "[api/memories/[id] DELETE] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to delete memory right now.", 500);
  }
}
