import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, desc, eq, isNull } from "drizzle-orm";
import { sanitizeFilename } from "@/lib/attachments";
import { getDb } from "@/lib/db";
import { verifyUserConversationOwnership } from "@/lib/db/conversations";
import { generatedArtifacts } from "@/lib/db/schema";
import {
  buildStorageObjectKey,
  deleteObject,
  getObjectBuffer,
  putObjectBuffer,
  shouldUseObjectStorage,
} from "@/lib/storage/object-storage";
import type { GeneratedFileArtifact } from "@/types/chat";

const ARTIFACT_STORAGE_ROOT = path.join(os.tmpdir(), "jezzy-ai-generated");
const SAFE_ID_REGEX = /^[A-Za-z0-9_-]{8,128}$/;
const S3_KEY_PREFIX = "s3:";
export const MAX_GENERATED_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_GENERATED_ARTIFACTS_PER_USER = 150;

export class ArtifactStorageError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ArtifactStorageError";
    this.status = status;
  }
}

function getUserArtifactDir(userId: string): string {
  const safeUserId = userId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 128);
  return path.join(ARTIFACT_STORAGE_ROOT, safeUserId);
}

function buildArtifactObjectKey(userId: string, artifactId: string): string {
  const safeUserId = userId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 128);
  return buildStorageObjectKey("artifacts", safeUserId, `${artifactId}.bin`);
}

async function writeArtifactBytes(
  userId: string,
  artifactId: string,
  buffer: Buffer,
  mimeType: string
): Promise<string> {
  if (shouldUseObjectStorage()) {
    const objectKey = buildArtifactObjectKey(userId, artifactId);
    await putObjectBuffer(objectKey, buffer, mimeType);
    return `${S3_KEY_PREFIX}${objectKey}`;
  }

  const fileName = `${artifactId}.bin`;
  const userDir = getUserArtifactDir(userId);
  await fsp.mkdir(userDir, { recursive: true });
  await fsp.writeFile(path.join(userDir, fileName), buffer);
  return fileName;
}

async function readArtifactBytes(
  userId: string,
  storageName: string
): Promise<Buffer | null> {
  if (storageName.startsWith(S3_KEY_PREFIX)) {
    const objectKey = storageName.slice(S3_KEY_PREFIX.length);
    return getObjectBuffer(objectKey);
  }

  shouldUseObjectStorage();
  const filePath = path.join(getUserArtifactDir(userId), storageName);
  try {
    return await fsp.readFile(filePath);
  } catch {
    return null;
  }
}

async function removeArtifactBytes(
  userId: string,
  storageName: string
): Promise<void> {
  if (storageName.startsWith(S3_KEY_PREFIX)) {
    const objectKey = storageName.slice(S3_KEY_PREFIX.length);
    await deleteObject(objectKey);
    return;
  }
  await fsp
    .rm(path.join(getUserArtifactDir(userId), storageName), {
      force: true,
    })
    .catch(() => {});
}

export function mapArtifactRow(
  row: typeof generatedArtifacts.$inferSelect
): GeneratedFileArtifact {
  return {
    id: row.id,
    kind: row.kind,
    format: row.format,
    title: row.title,
    fileName: row.fileName,
    mimeType: row.mimeType,
    fileSize: row.fileSize,
    downloadUrl: `/api/artifacts/${row.id}`,
    prompt: row.prompt,
    createdAt: row.createdAt.getTime(),
  };
}

export async function saveUserGeneratedArtifact(input: {
  userId: string;
  conversationId?: string | null;
  kind: "document" | "image";
  format: string;
  title: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  prompt?: string | null;
}): Promise<{ artifact: GeneratedFileArtifact; deduplicated: boolean }> {
  const { userId, kind, format, mimeType, buffer } = input;
  const cleanTitle = input.title.replace(/\s+/g, " ").trim().slice(0, 140) || "Generated file";
  const cleanFileName = sanitizeFilename(input.fileName);

  if (buffer.length === 0) {
    throw new ArtifactStorageError("Generated file cannot be empty.", 400);
  }
  if (buffer.length > MAX_GENERATED_FILE_BYTES) {
    throw new ArtifactStorageError(
      `Generated file exceeds the ${(MAX_GENERATED_FILE_BYTES / (1024 * 1024)).toFixed(0)} MB limit.`,
      413
    );
  }

  let verifiedConversationId: string | null = null;
  if (typeof input.conversationId === "string" && input.conversationId.trim()) {
    const candidate = input.conversationId.trim().slice(0, 128);
    const owns = await verifyUserConversationOwnership(userId, candidate);
    if (!owns) {
      throw new ArtifactStorageError("Conversation not found.", 404);
    }
    verifiedConversationId = candidate;
  }

  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const db = getDb();

  // Prevent duplicate identical files within the same conversation & user scope.
  const existing = await db
    .select()
    .from(generatedArtifacts)
    .where(
      and(
        eq(generatedArtifacts.userId, userId),
        verifiedConversationId
          ? eq(generatedArtifacts.conversationId, verifiedConversationId)
          : isNull(generatedArtifacts.conversationId),
        eq(generatedArtifacts.kind, kind),
        eq(generatedArtifacts.format, format),
        eq(generatedArtifacts.sha256, sha256)
      )
    )
    .limit(1);

  if (existing.length > 0) {
    const row = existing[0];
    const existingBytes = await readArtifactBytes(userId, row.storageName);
    if (existingBytes) {
      return {
        artifact: mapArtifactRow(row),
        deduplicated: true,
      };
    }

    // Rewrite missing artifact cleanly and update storage reference if backend changed.
    const nextStorageName = await writeArtifactBytes(
      userId,
      row.id,
      buffer,
      mimeType
    );
    if (nextStorageName !== row.storageName) {
      await db
        .update(generatedArtifacts)
        .set({ storageName: nextStorageName })
        .where(
          and(
            eq(generatedArtifacts.id, row.id),
            eq(generatedArtifacts.userId, userId)
          )
        );
    }
    return {
      artifact: mapArtifactRow(row),
      deduplicated: true,
    };
  }

  // Enforce bounded generated artifact count per user.
  const existingList = await db
    .select({ id: generatedArtifacts.id })
    .from(generatedArtifacts)
    .where(eq(generatedArtifacts.userId, userId))
    .orderBy(desc(generatedArtifacts.createdAt))
    .limit(MAX_GENERATED_ARTIFACTS_PER_USER + 1);

  if (existingList.length >= MAX_GENERATED_ARTIFACTS_PER_USER) {
    throw new ArtifactStorageError(
      `Generated file limit reached (${MAX_GENERATED_ARTIFACTS_PER_USER}). Delete older files before generating more.`,
      400
    );
  }

  const id = crypto.randomUUID();
  const storageName = await writeArtifactBytes(userId, id, buffer, mimeType);

  const [created] = await db
    .insert(generatedArtifacts)
    .values({
      id,
      userId,
      conversationId: verifiedConversationId,
      kind,
      format,
      title: cleanTitle,
      fileName: cleanFileName,
      mimeType,
      fileSize: buffer.length,
      storageName,
      sha256,
      prompt: input.prompt ? input.prompt.slice(0, 600) : null,
      createdAt: new Date(),
    })
    .returning();

  return {
    artifact: mapArtifactRow(created),
    deduplicated: false,
  };
}

export async function readUserGeneratedArtifactFile(
  userId: string,
  artifactId: string
): Promise<{
  artifact: typeof generatedArtifacts.$inferSelect;
  buffer: Buffer;
} | null> {
  if (!SAFE_ID_REGEX.test(artifactId)) {
    return null;
  }

  const db = getDb();
  const [row] = await db
    .select()
    .from(generatedArtifacts)
    .where(
      and(
        eq(generatedArtifacts.id, artifactId),
        eq(generatedArtifacts.userId, userId)
      )
    )
    .limit(1);

  if (!row) return null;

  const buffer = await readArtifactBytes(userId, row.storageName);
  if (!buffer) return null;
  return { artifact: row, buffer };
}

export async function deleteUserGeneratedArtifact(
  userId: string,
  artifactId: string
): Promise<boolean> {
  if (!SAFE_ID_REGEX.test(artifactId)) {
    return false;
  }
  const db = getDb();
  const [deleted] = await db
    .delete(generatedArtifacts)
    .where(
      and(
        eq(generatedArtifacts.id, artifactId),
        eq(generatedArtifacts.userId, userId)
      )
    )
    .returning();

  if (!deleted) return false;
  await removeArtifactBytes(userId, deleted.storageName);
  return true;
}

export async function deleteConversationArtifactsFromStorage(
  userId: string,
  conversationId?: string
): Promise<void> {
  const db = getDb();
  const rows = await db
    .select({ storageName: generatedArtifacts.storageName })
    .from(generatedArtifacts)
    .where(
      conversationId
        ? and(
            eq(generatedArtifacts.userId, userId),
            eq(generatedArtifacts.conversationId, conversationId)
          )
        : eq(generatedArtifacts.userId, userId)
    );

  await Promise.all(
    rows.map((row) => removeArtifactBytes(userId, row.storageName))
  );
}
