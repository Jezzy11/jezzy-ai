import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import {
  getMaxBytesForMimeType,
  resolveSupportedMimeType,
  sanitizeFilename,
} from "@/lib/attachments";
import {
  buildStorageObjectKey,
  deleteObject,
  deleteObjectsByPrefix,
  getObjectBuffer,
  isObjectStorageConfigured,
  putObjectBuffer,
  shouldUseObjectStorage,
} from "@/lib/storage/object-storage";
import type { DocumentScope, SupportedAttachmentMimeType } from "@/types/chat";

const UPLOAD_ROOT = path.join(os.tmpdir(), "jezzy-ai-uploads");
const STAGING_DIR = path.join(UPLOAD_ROOT, "staging");
const IMAGES_DIR = path.join(UPLOAD_ROOT, "images");
const SAFE_ID_REGEX = /^[A-Za-z0-9_-]{8,128}$/;
const TEMP_FILE_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours for unpersisted local /tmp files

export class UploadStorageError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "UploadStorageError";
    this.status = status;
  }
}

interface UploadSessionMeta {
  uploadId: string;
  userId: string;
  fileName: string;
  mimeType: SupportedAttachmentMimeType;
  expectedSize: number;
  totalChunks: number;
  receivedBytes: number;
  receivedChunks: number[];
  conversationId: string | null;
  scope: DocumentScope;
  createdAt: number;
}

export interface TempImageMeta {
  imageId: string;
  userId: string;
  fileName: string;
  mimeType: SupportedAttachmentMimeType;
  fileSize: number;
  createdAt: number;
}

function assertSafeIdentifier(value: string, label: string): string {
  if (!SAFE_ID_REGEX.test(value)) {
    throw new UploadStorageError(`Invalid ${label}.`, 400);
  }
  return value;
}

function getSafeUserSegment(userId: string): string {
  return assertSafeIdentifier(userId, "user identifier");
}

function getUserStagingDir(userId: string): string {
  const safeUserId = getSafeUserSegment(userId);
  const dir = path.join(STAGING_DIR, safeUserId);
  if (!dir.startsWith(STAGING_DIR + path.sep)) {
    throw new UploadStorageError("Invalid staging path.", 400);
  }
  return dir;
}

function getUserImagesDir(userId: string): string {
  const safeUserId = getSafeUserSegment(userId);
  const dir = path.join(IMAGES_DIR, safeUserId);
  if (!dir.startsWith(IMAGES_DIR + path.sep)) {
    throw new UploadStorageError("Invalid image path.", 400);
  }
  return dir;
}

function getStagingMetaKey(userId: string, uploadId: string): string {
  return buildStorageObjectKey(
    "staging",
    getSafeUserSegment(userId),
    assertSafeIdentifier(uploadId, "upload identifier"),
    "meta.json"
  );
}

function getStagingChunkKey(
  userId: string,
  uploadId: string,
  chunkIndex: number
): string {
  return buildStorageObjectKey(
    "staging",
    getSafeUserSegment(userId),
    assertSafeIdentifier(uploadId, "upload identifier"),
    `chunk-${chunkIndex}`
  );
}

function getStagingPrefix(userId: string, uploadId: string): string {
  return `${buildStorageObjectKey(
    "staging",
    getSafeUserSegment(userId),
    assertSafeIdentifier(uploadId, "upload identifier")
  )}/`;
}

function getImageObjectKey(userId: string, imageId: string): string {
  return buildStorageObjectKey(
    "images",
    getSafeUserSegment(userId),
    `${assertSafeIdentifier(imageId, "image upload identifier")}.bin`
  );
}

function getImageMetaObjectKey(userId: string, imageId: string): string {
  return buildStorageObjectKey(
    "images",
    getSafeUserSegment(userId),
    `${assertSafeIdentifier(imageId, "image upload identifier")}.json`
  );
}

async function cleanupExpiredFilesInDir(dirPath: string): Promise<void> {
  try {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    const now = Date.now();
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      try {
        const stats = await fsp.stat(fullPath);
        if (now - stats.mtimeMs > TEMP_FILE_MAX_AGE_MS) {
          await fsp.rm(fullPath, { recursive: true, force: true });
        }
      } catch {
        // Ignore individual cleanup errors.
      }
    }
  } catch {
    // Directory may not exist yet.
  }
}

export async function validateFileSignature(
  filePath: string,
  mediaType: SupportedAttachmentMimeType
): Promise<void> {
  const handle = await fsp.open(filePath, "r");
  try {
    const headerBuf = Buffer.alloc(65_536);
    const { bytesRead } = await handle.read(headerBuf, 0, headerBuf.length, 0);
    const slice = headerBuf.subarray(0, bytesRead);

    if (bytesRead === 0) {
      throw new UploadStorageError("The uploaded file is empty.", 400);
    }

    switch (mediaType) {
      case "image/jpeg":
        if (
          slice.length < 3 ||
          slice[0] !== 0xff ||
          slice[1] !== 0xd8 ||
          slice[2] !== 0xff
        ) {
          throw new UploadStorageError(
            "The uploaded JPEG file has an invalid file signature.",
            400
          );
        }
        return;
      case "image/png":
        if (
          slice.length < 8 ||
          slice[0] !== 0x89 ||
          slice[1] !== 0x50 ||
          slice[2] !== 0x4e ||
          slice[3] !== 0x47 ||
          slice[4] !== 0x0d ||
          slice[5] !== 0x0a ||
          slice[6] !== 0x1a ||
          slice[7] !== 0x0a
        ) {
          throw new UploadStorageError(
            "The uploaded PNG file has an invalid file signature.",
            400
          );
        }
        return;
      case "image/webp":
        if (
          slice.length < 12 ||
          slice.subarray(0, 4).toString("ascii") !== "RIFF" ||
          slice.subarray(8, 12).toString("ascii") !== "WEBP"
        ) {
          throw new UploadStorageError(
            "The uploaded WebP file has an invalid file signature.",
            400
          );
        }
        return;
      case "application/pdf":
        if (
          slice.length < 5 ||
          slice.subarray(0, 5).toString("ascii") !== "%PDF-"
        ) {
          throw new UploadStorageError(
            "The uploaded PDF file does not start with a valid %PDF- header.",
            400
          );
        }
        return;
      case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
        if (
          slice.length < 4 ||
          slice[0] !== 0x50 ||
          slice[1] !== 0x4b ||
          slice[2] !== 0x03 ||
          slice[3] !== 0x04
        ) {
          throw new UploadStorageError(
            "The uploaded Office document is corrupted or not a valid DOCX/XLSX archive.",
            400
          );
        }
        return;
      case "text/plain":
      case "text/csv": {
        if (slice.includes(0)) {
          throw new UploadStorageError(
            "Binary content is not allowed in TXT or CSV files.",
            400
          );
        }
        const decoder = new TextDecoder("utf-8", { fatal: true });
        try {
          const safeLen =
            bytesRead === headerBuf.length ? Math.max(0, bytesRead - 4) : bytesRead;
          decoder.decode(slice.subarray(0, safeLen));
        } catch {
          throw new UploadStorageError(
            "The uploaded text/CSV file is not valid UTF-8 text.",
            400
          );
        }
      }
    }
  } finally {
    await handle.close();
  }
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export async function saveWebFileStreamToTemp(
  userId: string,
  file: File
): Promise<{
  filePath: string;
  fileName: string;
  mimeType: SupportedAttachmentMimeType;
  fileSize: number;
  sha256: string;
}> {
  const fileName = sanitizeFilename(file.name);
  const mimeType = resolveSupportedMimeType(file.type, fileName);
  if (!mimeType) {
    throw new UploadStorageError(
      `Unsupported file format for "${fileName}". Allowed: PDF, DOCX, XLSX, CSV, TXT, JPG, PNG, WebP.`,
      400
    );
  }

  const maxBytes = getMaxBytesForMimeType(mimeType);
  if (file.size === 0) {
    throw new UploadStorageError(`"${fileName}" is empty.`, 400);
  }
  if (file.size > maxBytes) {
    throw new UploadStorageError(
      `"${fileName}" exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB limit for this file type.`,
      413
    );
  }

  const userDir = getUserStagingDir(userId);
  await fsp.mkdir(userDir, { recursive: true });
  void cleanupExpiredFilesInDir(userDir);

  const tempId = crypto.randomUUID();
  const filePath = path.join(userDir, `${tempId}.upload`);
  const hash = crypto.createHash("sha256");
  let bytesWritten = 0;

  const nodeReadable = Readable.fromWeb(
    file.stream() as unknown as import("node:stream/web").ReadableStream
  );
  const writeStream = fs.createWriteStream(filePath, { flags: "wx" });

  try {
    await new Promise<void>((resolve, reject) => {
      nodeReadable.on("data", (chunk: Buffer) => {
        bytesWritten += chunk.length;
        if (bytesWritten > maxBytes) {
          nodeReadable.destroy(
            new UploadStorageError(
              `"${fileName}" exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB limit.`,
              413
            )
          );
          return;
        }
        hash.update(chunk);
        if (!writeStream.write(chunk)) {
          nodeReadable.pause();
        }
      });
      writeStream.on("drain", () => nodeReadable.resume());
      nodeReadable.on("error", reject);
      writeStream.on("error", reject);
      nodeReadable.on("end", () => {
        writeStream.end(() => resolve());
      });
    });

    await validateFileSignature(filePath, mimeType);
    return {
      filePath,
      fileName,
      mimeType,
      fileSize: bytesWritten,
      sha256: hash.digest("hex"),
    };
  } catch (error) {
    await safeRemoveFile(filePath);
    throw error;
  }
}

export async function initChunkedUploadSession(
  userId: string,
  input: {
    fileName: string;
    mimeType: string;
    fileSize: number;
    totalChunks: number;
    conversationId: string | null;
    scope: DocumentScope;
  }
): Promise<UploadSessionMeta> {
  const fileName = sanitizeFilename(input.fileName);
  const resolvedMime = resolveSupportedMimeType(input.mimeType, fileName);
  if (!resolvedMime) {
    throw new UploadStorageError(
      `Unsupported file format for "${fileName}".`,
      400
    );
  }

  const maxBytes = getMaxBytesForMimeType(resolvedMime);
  if (!Number.isFinite(input.fileSize) || input.fileSize <= 0) {
    throw new UploadStorageError("File size must be positive.", 400);
  }
  if (input.fileSize > maxBytes) {
    throw new UploadStorageError(
      `"${fileName}" exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB limit for this file type.`,
      413
    );
  }
  if (
    !Number.isInteger(input.totalChunks) ||
    input.totalChunks < 1 ||
    input.totalChunks > 64
  ) {
    throw new UploadStorageError("Invalid upload chunk count.", 400);
  }

  const uploadId = crypto.randomUUID();
  const meta: UploadSessionMeta = {
    uploadId,
    userId,
    fileName,
    mimeType: resolvedMime,
    expectedSize: Math.round(input.fileSize),
    totalChunks: input.totalChunks,
    receivedBytes: 0,
    receivedChunks: [],
    conversationId: input.conversationId,
    scope: input.scope,
    createdAt: Date.now(),
  };

  if (shouldUseObjectStorage()) {
    await putObjectBuffer(
      getStagingMetaKey(userId, uploadId),
      Buffer.from(JSON.stringify(meta), "utf8"),
      "application/json"
    );
    return meta;
  }

  const userDir = getUserStagingDir(userId);
  await fsp.mkdir(userDir, { recursive: true });
  void cleanupExpiredFilesInDir(userDir);

  await fsp.writeFile(
    path.join(userDir, `${uploadId}.meta.json`),
    JSON.stringify(meta),
    "utf8"
  );
  await fsp.writeFile(path.join(userDir, `${uploadId}.part`), Buffer.alloc(0));

  return meta;
}

async function readReadableStreamBounded(
  bodyStream: ReadableStream<Uint8Array>,
  maxChunkBytes: number,
  remainingFileBudget: number
): Promise<Buffer> {
  const reader = Readable.fromWeb(
    bodyStream as unknown as import("node:stream/web").ReadableStream
  );
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const raw of reader) {
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    total += buf.length;
    if (total > maxChunkBytes) {
      throw new UploadStorageError("Upload chunk exceeds maximum chunk size.", 413);
    }
    if (total > remainingFileBudget) {
      throw new UploadStorageError(
        "Uploaded file exceeds the allowed size limit.",
        413
      );
    }
    chunks.push(buf);
  }

  if (total === 0) {
    throw new UploadStorageError("Uploaded chunk cannot be empty.", 400);
  }

  return Buffer.concat(chunks, total);
}

export async function appendUploadChunk(
  userId: string,
  uploadId: string,
  chunkIndex: number,
  bodyStream: ReadableStream<Uint8Array> | null
): Promise<{ receivedBytes: number; chunkIndex: number }> {
  const safeUploadId = assertSafeIdentifier(uploadId, "upload identifier");
  const maxChunkBytes = 4 * 1024 * 1024; // 4 MB hard cap per chunk request

  if (!bodyStream) {
    throw new UploadStorageError("Chunk body is required.", 400);
  }

  if (shouldUseObjectStorage()) {
    const metaKey = getStagingMetaKey(userId, safeUploadId);
    const metaBuf = await getObjectBuffer(metaKey);
    if (!metaBuf) {
      throw new UploadStorageError("Upload session not found or expired.", 404);
    }

    let meta: UploadSessionMeta;
    try {
      meta = JSON.parse(metaBuf.toString("utf8")) as UploadSessionMeta;
    } catch {
      throw new UploadStorageError("Upload session metadata is invalid.", 400);
    }

    if (meta.userId !== userId) {
      throw new UploadStorageError("Upload session not found.", 404);
    }
    if (
      !Number.isInteger(chunkIndex) ||
      chunkIndex < 0 ||
      chunkIndex >= meta.totalChunks
    ) {
      throw new UploadStorageError("Invalid chunk index.", 400);
    }
    if (chunkIndex !== meta.receivedChunks.length) {
      throw new UploadStorageError(
        `Expected chunk ${meta.receivedChunks.length}, received ${chunkIndex}.`,
        409
      );
    }

    const maxBytes = getMaxBytesForMimeType(meta.mimeType);
    const chunkBuf = await readReadableStreamBounded(
      bodyStream,
      maxChunkBytes,
      maxBytes - meta.receivedBytes
    );

    await putObjectBuffer(
      getStagingChunkKey(userId, safeUploadId, chunkIndex),
      chunkBuf,
      "application/octet-stream"
    );

    meta.receivedBytes += chunkBuf.length;
    meta.receivedChunks.push(chunkIndex);
    await putObjectBuffer(
      metaKey,
      Buffer.from(JSON.stringify(meta), "utf8"),
      "application/json"
    );

    return {
      receivedBytes: meta.receivedBytes,
      chunkIndex,
    };
  }

  const userDir = getUserStagingDir(userId);
  const metaPath = path.join(userDir, `${safeUploadId}.meta.json`);
  const partPath = path.join(userDir, `${safeUploadId}.part`);

  let meta: UploadSessionMeta;
  try {
    meta = JSON.parse(await fsp.readFile(metaPath, "utf8")) as UploadSessionMeta;
  } catch {
    throw new UploadStorageError("Upload session not found or expired.", 404);
  }

  if (meta.userId !== userId) {
    throw new UploadStorageError("Upload session not found.", 404);
  }
  if (
    !Number.isInteger(chunkIndex) ||
    chunkIndex < 0 ||
    chunkIndex >= meta.totalChunks
  ) {
    throw new UploadStorageError("Invalid chunk index.", 400);
  }
  if (chunkIndex !== meta.receivedChunks.length) {
    throw new UploadStorageError(
      `Expected chunk ${meta.receivedChunks.length}, received ${chunkIndex}.`,
      409
    );
  }

  const maxBytes = getMaxBytesForMimeType(meta.mimeType);
  let chunkBytes = 0;

  const reader = Readable.fromWeb(
    bodyStream as unknown as import("node:stream/web").ReadableStream
  );
  const writer = fs.createWriteStream(partPath, { flags: "a" });

  await new Promise<void>((resolve, reject) => {
    reader.on("data", (chunk: Buffer) => {
      chunkBytes += chunk.length;
      if (chunkBytes > maxChunkBytes) {
        reader.destroy(
          new UploadStorageError("Upload chunk exceeds maximum chunk size.", 413)
        );
        return;
      }
      if (meta.receivedBytes + chunkBytes > maxBytes) {
        reader.destroy(
          new UploadStorageError(
            "Uploaded file exceeds the allowed size limit.",
            413
          )
        );
        return;
      }
      if (!writer.write(chunk)) {
        reader.pause();
      }
    });
    writer.on("drain", () => reader.resume());
    reader.on("error", reject);
    writer.on("error", reject);
    reader.on("end", () => {
      writer.end(() => resolve());
    });
  });

  if (chunkBytes === 0) {
    throw new UploadStorageError("Uploaded chunk cannot be empty.", 400);
  }

  meta.receivedBytes += chunkBytes;
  meta.receivedChunks.push(chunkIndex);
  await fsp.writeFile(metaPath, JSON.stringify(meta), "utf8");

  return {
    receivedBytes: meta.receivedBytes,
    chunkIndex,
  };
}

export async function finalizeChunkedUploadSession(
  userId: string,
  uploadId: string
): Promise<{
  filePath: string;
  metaPath?: string;
  fileName: string;
  mimeType: SupportedAttachmentMimeType;
  fileSize: number;
  sha256: string;
  conversationId: string | null;
  scope: DocumentScope;
}> {
  const safeUploadId = assertSafeIdentifier(uploadId, "upload identifier");

  if (shouldUseObjectStorage()) {
    const metaKey = getStagingMetaKey(userId, safeUploadId);
    const metaBuf = await getObjectBuffer(metaKey);
    if (!metaBuf) {
      throw new UploadStorageError("Upload session not found or expired.", 404);
    }

    let meta: UploadSessionMeta;
    try {
      meta = JSON.parse(metaBuf.toString("utf8")) as UploadSessionMeta;
    } catch {
      throw new UploadStorageError("Upload session metadata is invalid.", 400);
    }

    if (meta.userId !== userId) {
      throw new UploadStorageError("Upload session not found.", 404);
    }
    if (meta.receivedChunks.length !== meta.totalChunks) {
      throw new UploadStorageError(
        `Upload incomplete: received ${meta.receivedChunks.length} of ${meta.totalChunks} chunks.`,
        400
      );
    }

    const userDir = getUserStagingDir(userId);
    await fsp.mkdir(userDir, { recursive: true });
    const assembledPath = path.join(userDir, `${safeUploadId}.assembled`);

    try {
      const writeHandle = await fsp.open(assembledPath, "w");
      try {
        for (let idx = 0; idx < meta.totalChunks; idx += 1) {
          const chunkBuf = await getObjectBuffer(
            getStagingChunkKey(userId, safeUploadId, idx)
          );
          if (!chunkBuf) {
            throw new UploadStorageError(
              `Missing upload chunk ${idx + 1}. Please retry the upload.`,
              400
            );
          }
          await writeHandle.write(chunkBuf);
        }
      } finally {
        await writeHandle.close();
      }

      const stat = await fsp.stat(assembledPath);
      if (stat.size !== meta.expectedSize) {
        throw new UploadStorageError(
          "Uploaded file size does not match declared file size.",
          400
        );
      }

      await validateFileSignature(assembledPath, meta.mimeType);
      const sha256 = await computeFileSha256(assembledPath);

      return {
        filePath: assembledPath,
        fileName: meta.fileName,
        mimeType: meta.mimeType,
        fileSize: stat.size,
        sha256,
        conversationId: meta.conversationId,
        scope: meta.scope,
      };
    } catch (error) {
      await safeRemoveFile(assembledPath);
      throw error;
    } finally {
      void deleteObjectsByPrefix(getStagingPrefix(userId, safeUploadId));
    }
  }

  const userDir = getUserStagingDir(userId);
  const metaPath = path.join(userDir, `${safeUploadId}.meta.json`);
  const partPath = path.join(userDir, `${safeUploadId}.part`);

  let meta: UploadSessionMeta;
  try {
    meta = JSON.parse(await fsp.readFile(metaPath, "utf8")) as UploadSessionMeta;
  } catch {
    throw new UploadStorageError("Upload session not found or expired.", 404);
  }

  if (meta.userId !== userId) {
    throw new UploadStorageError("Upload session not found.", 404);
  }

  if (meta.receivedChunks.length !== meta.totalChunks) {
    throw new UploadStorageError(
      `Upload incomplete: received ${meta.receivedChunks.length} of ${meta.totalChunks} chunks.`,
      400
    );
  }

  const stat = await fsp.stat(partPath);
  if (stat.size !== meta.expectedSize) {
    throw new UploadStorageError(
      "Uploaded file size does not match declared file size.",
      400
    );
  }

  await validateFileSignature(partPath, meta.mimeType);
  const sha256 = await computeFileSha256(partPath);

  return {
    filePath: partPath,
    metaPath,
    fileName: meta.fileName,
    mimeType: meta.mimeType,
    fileSize: stat.size,
    sha256,
    conversationId: meta.conversationId,
    scope: meta.scope,
  };
}

export async function saveTempImageFromPath(
  userId: string,
  sourcePath: string,
  fileName: string,
  mimeType: SupportedAttachmentMimeType,
  fileSize: number
): Promise<TempImageMeta> {
  const imageId = crypto.randomUUID();
  const meta: TempImageMeta = {
    imageId,
    userId,
    fileName,
    mimeType,
    fileSize,
    createdAt: Date.now(),
  };

  if (shouldUseObjectStorage()) {
    const buffer = await fsp.readFile(sourcePath);
    await Promise.all([
      putObjectBuffer(getImageObjectKey(userId, imageId), buffer, mimeType),
      putObjectBuffer(
        getImageMetaObjectKey(userId, imageId),
        Buffer.from(JSON.stringify(meta), "utf8"),
        "application/json"
      ),
    ]);
    return meta;
  }

  const userDir = getUserImagesDir(userId);
  await fsp.mkdir(userDir, { recursive: true });
  void cleanupExpiredFilesInDir(userDir);

  const binPath = path.join(userDir, `${imageId}.bin`);
  const metaPath = path.join(userDir, `${imageId}.json`);
  await fsp.copyFile(sourcePath, binPath);
  await fsp.writeFile(metaPath, JSON.stringify(meta), "utf8");
  return meta;
}

export async function readUserTempImage(
  userId: string,
  imageId: string
): Promise<{
  meta: TempImageMeta;
  buffer: Buffer;
} | null> {
  const safeImageId = assertSafeIdentifier(imageId, "image upload identifier");

  if (shouldUseObjectStorage()) {
    const [metaBuf, binBuf] = await Promise.all([
      getObjectBuffer(getImageMetaObjectKey(userId, safeImageId)),
      getObjectBuffer(getImageObjectKey(userId, safeImageId)),
    ]);
    if (!metaBuf || !binBuf) return null;
    try {
      const meta = JSON.parse(metaBuf.toString("utf8")) as TempImageMeta;
      if (meta.userId !== userId) return null;
      return { meta, buffer: binBuf };
    } catch {
      return null;
    }
  }

  const userDir = getUserImagesDir(userId);
  const binPath = path.join(userDir, `${safeImageId}.bin`);
  const metaPath = path.join(userDir, `${safeImageId}.json`);

  try {
    const meta = JSON.parse(
      await fsp.readFile(metaPath, "utf8")
    ) as TempImageMeta;
    if (meta.userId !== userId) return null;
    if (Date.now() - meta.createdAt > TEMP_FILE_MAX_AGE_MS) {
      await safeRemoveFile(binPath);
      await safeRemoveFile(metaPath);
      return null;
    }
    const buffer = await fsp.readFile(binPath);
    return { meta, buffer };
  } catch {
    return null;
  }
}

export async function deleteUserTempImage(
  userId: string,
  imageId: string
): Promise<boolean> {
  const safeImageId = assertSafeIdentifier(imageId, "image upload identifier");

  if (shouldUseObjectStorage()) {
    const metaBuf = await getObjectBuffer(getImageMetaObjectKey(userId, safeImageId));
    if (!metaBuf) return false;
    try {
      const meta = JSON.parse(metaBuf.toString("utf8")) as TempImageMeta;
      if (meta.userId !== userId) return false;
    } catch {
      return false;
    }
    await Promise.all([
      deleteObject(getImageObjectKey(userId, safeImageId)),
      deleteObject(getImageMetaObjectKey(userId, safeImageId)),
    ]);
    return true;
  }

  const userDir = getUserImagesDir(userId);
  const binPath = path.join(userDir, `${safeImageId}.bin`);
  const metaPath = path.join(userDir, `${safeImageId}.json`);

  try {
    const meta = JSON.parse(
      await fsp.readFile(metaPath, "utf8")
    ) as TempImageMeta;
    if (meta.userId !== userId) return false;
    await safeRemoveFile(binPath);
    await safeRemoveFile(metaPath);
    return true;
  } catch {
    return false;
  }
}

export async function clearUserTempUploads(userId: string): Promise<void> {
  try {
    await fsp.rm(getUserImagesDir(userId), { recursive: true, force: true });
    await fsp.rm(getUserStagingDir(userId), { recursive: true, force: true });
  } catch {
    // Ignore local cleanup errors.
  }

  if (isObjectStorageConfigured()) {
    const safeUserId = getSafeUserSegment(userId);
    await deleteObjectsByPrefix(`${buildStorageObjectKey("staging", safeUserId)}/`);
  }
}

export async function safeRemoveFile(filePath: string | undefined): Promise<void> {
  if (!filePath) return;
  try {
    await fsp.rm(filePath, { force: true });
  } catch {
    // Ignore cleanup errors.
  }
}
