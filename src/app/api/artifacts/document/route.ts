import {
  jsonError,
  jsonOk,
  requireAuthenticatedApiRequest,
} from "@/lib/api-security";
import {
  ArtifactStorageError,
  saveUserGeneratedArtifact,
} from "@/lib/generators/artifact-storage";
import {
  buildGeneratedDocumentBuffer,
  isValidGeneratedDocumentFormat,
} from "@/lib/generators/document-generator";
import { ObjectStorageConfigurationError } from "@/lib/storage/object-storage";
import type { GeneratedDocumentFormat } from "@/types/chat";

export const maxDuration = 60;

export async function POST(req: Request) {
  const authCheck = await requireAuthenticatedApiRequest(req, {
    checkOrigin: true,
    requireJson: true,
    rateLimitBucket: "api-artifacts-document-create",
    rateLimitMax: 30,
  });
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const body = (await req.json().catch(() => null)) as {
      format?: unknown;
      title?: unknown;
      fileName?: unknown;
      markdownContent?: unknown;
      conversationId?: unknown;
      sheets?: unknown;
      slides?: unknown;
      sections?: unknown;
    } | null;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonError("Request body must be a JSON object.", 400);
    }

    if (!isValidGeneratedDocumentFormat(body.format)) {
      return jsonError(
        "Unsupported document format. Allowed: docx, pdf, xlsx, pptx, txt, md.",
        400
      );
    }
    const format = body.format.toLowerCase().trim() as GeneratedDocumentFormat;

    const title =
      typeof body.title === "string" && body.title.trim()
        ? body.title.trim().slice(0, 140)
        : "Untitled Document";
    const fileName =
      typeof body.fileName === "string" && body.fileName.trim()
        ? body.fileName.trim()
        : undefined;
    const markdownContent =
      typeof body.markdownContent === "string"
        ? body.markdownContent.slice(0, 100_000)
        : undefined;
    const conversationId =
      typeof body.conversationId === "string" && body.conversationId.trim()
        ? body.conversationId.trim().slice(0, 128)
        : null;

    if (
      !markdownContent?.trim() &&
      !Array.isArray(body.sections) &&
      !Array.isArray(body.sheets) &&
      !Array.isArray(body.slides)
    ) {
      return jsonError(
        "Please enter document content, sections, spreadsheet rows, or slides.",
        400
      );
    }

    const built = await buildGeneratedDocumentBuffer({
      format,
      title,
      fileName,
      markdownContent,
      sections: Array.isArray(body.sections) ? body.sections : undefined,
      sheets: Array.isArray(body.sheets) ? body.sheets : undefined,
      slides: Array.isArray(body.slides) ? body.slides : undefined,
    });

    const saved = await saveUserGeneratedArtifact({
      userId: authCheck.session.user.id,
      conversationId,
      kind: "document",
      format,
      title,
      fileName: built.fileName,
      mimeType: built.mimeType,
      buffer: built.buffer,
      prompt: title,
    });

    return jsonOk(saved, saved.deduplicated ? 200 : 201);
  } catch (error) {
    if (
      error instanceof ArtifactStorageError ||
      error instanceof ObjectStorageConfigurationError
    ) {
      return jsonError(error.message, error.status);
    }
    console.error(
      "[api/artifacts/document POST] Failure:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return jsonError("Unable to generate the requested document right now.", 500);
  }
}
