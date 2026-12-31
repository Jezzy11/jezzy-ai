"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowUp,
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Paperclip,
  Square,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PendingAttachmentItem } from "@/hooks/use-chat";
import {
  checkAttachmentModelCompatibility,
  FILE_INPUT_ACCEPT,
  formatFileSize,
  getFileFormatLabel,
  getMaxBytesForMimeType,
  isImageAttachment,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_CONVERSATION_ATTACHMENT_BYTES,
  MAX_CONVERSATION_ATTACHMENTS,
  MAX_MESSAGE_LENGTH,
  MAX_TOTAL_ATTACHMENT_BYTES,
  resolveSupportedMimeType,
  sanitizeFilename,
} from "@/lib/attachments";
import { createId } from "@/lib/chat-utils";
import { cn } from "@/lib/utils";
import type {
  AIModelInfo,
  ConversationAttachmentCapacity,
  SupportedAttachmentMimeType,
} from "@/types/chat";

interface UploadingFileState {
  tempId: string;
  name: string;
  mediaType: SupportedAttachmentMimeType;
  size: number;
  percent: number;
  phase: "uploading" | "indexing";
}

interface ChatInputProps {
  value: string;
  onChange: (value: string) => void;
  pendingAttachments: PendingAttachmentItem[];
  conversationCapacity?: ConversationAttachmentCapacity;
  activeProviderLabel?: string;
  activeModelInfo?: AIModelInfo;
  onUploadAttachment: (
    file: File,
    resolvedMimeType: SupportedAttachmentMimeType,
    onProgress?: (percent: number, phase: "uploading" | "indexing") => void
  ) => Promise<PendingAttachmentItem>;
  onAddAttachments: (items: PendingAttachmentItem[]) => void;
  onRemoveAttachment: (attachmentId: string) => void;
  onSubmit: () => void;
  onStopGenerating: () => void;
  onAttachmentError: (message: string) => void;
  isLoading?: boolean;
  isAnyStreaming?: boolean;
  focusTrigger?: number;
}

const CHAR_COUNTER_THRESHOLD = 6_500;

export function ChatInput({
  value,
  onChange,
  pendingAttachments,
  conversationCapacity,
  activeProviderLabel = "Google Gemini",
  activeModelInfo,
  onUploadAttachment,
  onAddAttachments,
  onRemoveAttachment,
  onSubmit,
  onStopGenerating,
  onAttachmentError,
  isLoading = false,
  isAnyStreaming = false,
  focusTrigger = 0,
}: ChatInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadingFiles, setUploadingFiles] = useState<UploadingFileState[]>(
    []
  );

  // Auto-resize textarea cleanly based on content up to a sensible max height.
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [value]);

  // Focus input when triggered externally (e.g., selecting a prompt or New Chat).
  useEffect(() => {
    if (focusTrigger > 0) {
      textareaRef.current?.focus();
    }
  }, [focusTrigger]);

  const isUploading = uploadingFiles.length > 0;
  const trimmedLength = value.trim().length;
  const isOverCharLimit = trimmedLength > MAX_MESSAGE_LENGTH;
  const showCharCounter = value.length >= CHAR_COUNTER_THRESHOLD;

  const pendingCompatibilityMap = new Map<string, string>();
  if (activeModelInfo) {
    for (const item of pendingAttachments) {
      const issue = checkAttachmentModelCompatibility(
        item.attachment,
        activeProviderLabel,
        activeModelInfo,
        "pending"
      );
      if (issue) {
        pendingCompatibilityMap.set(item.attachment.id, issue.reason);
      }
    }
  }
  const hasIncompatiblePending = pendingCompatibilityMap.size > 0;

  // Include staged image and draft-document counts in remaining capacity display.
  const isUnpersistedStaged = (item: PendingAttachmentItem) =>
    isImageAttachment(item.attachment.mediaType) ||
    item.attachment.documentScope === "draft" ||
    !item.attachment.documentId;
  const stagedUnpersistedCount = pendingAttachments.filter(isUnpersistedStaged).length;
  const stagedUnpersistedBytes = pendingAttachments
    .filter(isUnpersistedStaged)
    .reduce((sum, item) => sum + item.attachment.size, 0);

  const effectiveUsedCount =
    (conversationCapacity?.usedCount ?? 0) + stagedUnpersistedCount;
  const effectiveUsedBytes =
    (conversationCapacity?.usedBytes ?? 0) + stagedUnpersistedBytes;
  const maxConvCount =
    conversationCapacity?.maxCount ?? MAX_CONVERSATION_ATTACHMENTS;
  const maxConvBytes =
    conversationCapacity?.maxBytes ?? MAX_CONVERSATION_ATTACHMENT_BYTES;
  const effectiveRemainingCount = Math.max(0, maxConvCount - effectiveUsedCount);
  const effectiveRemainingBytes = Math.max(0, maxConvBytes - effectiveUsedBytes);

  const canSend =
    (Boolean(trimmedLength) || pendingAttachments.length > 0) &&
    !isOverCharLimit &&
    !isLoading &&
    !isAnyStreaming &&
    !isUploading &&
    !hasIncompatiblePending;

  function submitCurrentMessage() {
    if (hasIncompatiblePending) {
      const firstReason = pendingCompatibilityMap.values().next().value;
      if (firstReason) onAttachmentError(firstReason);
      return;
    }
    if (isOverCharLimit) {
      onAttachmentError(
        `Your message is ${trimmedLength.toLocaleString()} characters. Please keep messages under ${MAX_MESSAGE_LENGTH.toLocaleString()} characters.`
      );
      return;
    }
    if (!canSend) return;
    onSubmit();
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isLoading) {
      onStopGenerating();
      return;
    }
    submitCurrentMessage();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      submitCurrentMessage();
    }
  }

  async function handleFileSelection(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;

    let remainingMsgSlots =
      MAX_ATTACHMENTS_PER_MESSAGE -
      pendingAttachments.length -
      uploadingFiles.length;
    let remainingConvSlots = effectiveRemainingCount - uploadingFiles.length;
    let runningMsgBytes =
      pendingAttachments.reduce((sum, item) => sum + item.attachment.size, 0) +
      uploadingFiles.reduce((sum, item) => sum + item.size, 0);
    let runningConvBytesRemaining =
      effectiveRemainingBytes -
      uploadingFiles.reduce((sum, item) => sum + item.size, 0);

    const accepted: Array<{
      tempId: string;
      file: File;
      name: string;
      mediaType: SupportedAttachmentMimeType;
    }> = [];
    const errors: string[] = [];

    for (const file of files) {
      const name = sanitizeFilename(file.name);
      if (remainingMsgSlots <= 0) {
        errors.push(
          `"${name}" skipped (Jezzy per-message limit: ${MAX_ATTACHMENTS_PER_MESSAGE} files).`
        );
        continue;
      }

      if (remainingConvSlots <= 0) {
        errors.push(
          `"${name}" skipped (Jezzy conversation limit: ${maxConvCount} attachments per chat).`
        );
        continue;
      }

      const mediaType = resolveSupportedMimeType(file.type, name);
      if (!mediaType) {
        errors.push(
          `"${name}" is unsupported (allowed: PDF, DOCX, XLSX, CSV, TXT, JPG, PNG, WebP).`
        );
        continue;
      }

      if (file.size === 0) {
        errors.push(`"${name}" is empty.`);
        continue;
      }

      const maxFileBytes = getMaxBytesForMimeType(mediaType);
      if (file.size > maxFileBytes) {
        errors.push(
          `"${name}" exceeds Jezzy's ${formatFileSize(maxFileBytes)} limit for ${getFileFormatLabel(mediaType)} files.`
        );
        continue;
      }

      if (activeModelInfo && isImageAttachment(mediaType)) {
        const compatIssue = checkAttachmentModelCompatibility(
          { id: "candidate", name, mediaType, size: file.size },
          activeProviderLabel,
          activeModelInfo,
          "pending"
        );
        if (compatIssue) {
          errors.push(compatIssue.reason);
          continue;
        }
      }

      if (runningMsgBytes + file.size > MAX_TOTAL_ATTACHMENT_BYTES) {
        errors.push(
          `"${name}" exceeds Jezzy's ${formatFileSize(MAX_TOTAL_ATTACHMENT_BYTES)} per-message total limit.`
        );
        continue;
      }

      if (file.size > runningConvBytesRemaining) {
        errors.push(
          `"${name}" (${formatFileSize(file.size)}) exceeds remaining conversation capacity (${formatFileSize(Math.max(0, runningConvBytesRemaining))} of ${formatFileSize(maxConvBytes)} left).`
        );
        continue;
      }

      runningMsgBytes += file.size;
      runningConvBytesRemaining -= file.size;
      remainingMsgSlots -= 1;
      remainingConvSlots -= 1;
      accepted.push({ tempId: createId(), file, name, mediaType });
    }

    if (errors.length > 0) {
      onAttachmentError(errors.join(" "));
    }

    if (accepted.length === 0) return;

    setUploadingFiles((prev) => [
      ...prev,
      ...accepted.map((item) => ({
        tempId: item.tempId,
        name: item.name,
        mediaType: item.mediaType,
        size: item.file.size,
        percent: 5,
        phase: "uploading" as const,
      })),
    ]);

    for (const item of accepted) {
      try {
        const prepared = await onUploadAttachment(
          item.file,
          item.mediaType,
          (percent, phase) => {
            setUploadingFiles((prev) =>
              prev.map((u) =>
                u.tempId === item.tempId ? { ...u, percent, phase } : u
              )
            );
          }
        );
        onAddAttachments([prepared]);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : `Failed to upload "${item.name}".`;
        onAttachmentError(message);
      } finally {
        setUploadingFiles((prev) =>
          prev.filter((u) => u.tempId !== item.tempId)
        );
      }
    }
  }

  return (
    <div className="shrink-0 bg-white px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-[max(1.25rem,env(safe-area-inset-bottom))] dark:bg-slate-900">
      <form onSubmit={handleFormSubmit} className="mx-auto w-full max-w-3xl">
        <div
          className={cn(
            "rounded-xl border bg-white p-2 shadow-xs transition-all focus-within:ring-3 dark:bg-slate-800/90",
            isOverCharLimit
              ? "border-red-400 focus-within:border-red-500 focus-within:ring-red-500/15 dark:border-red-500/70"
              : "border-slate-200 focus-within:border-blue-500 focus-within:ring-blue-500/15 dark:border-slate-700 dark:focus-within:border-blue-500"
          )}
        >
          {(pendingAttachments.length > 0 || uploadingFiles.length > 0) && (
            <div className="mb-2 flex flex-wrap gap-2 px-1 pt-1">
              {uploadingFiles.map((item) => (
                <div
                  key={item.tempId}
                  className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-100"
                >
                  <Loader2 className="size-4 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
                  <div className="max-w-[160px] min-w-0">
                    <p className="truncate font-medium">{item.name}</p>
                    <p className="text-[11px] tabular-nums">
                      {item.phase === "uploading"
                        ? `Uploading ${item.percent}%`
                        : "Indexing document..."}
                    </p>
                  </div>
                </div>
              ))}

              {pendingAttachments.map(({ attachment }) => {
                const isImage = isImageAttachment(attachment.mediaType);
                const isSpreadsheet =
                  attachment.mediaType === "text/csv" ||
                  attachment.mediaType ===
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
                const DocIcon = isSpreadsheet ? FileSpreadsheet : FileText;
                const incompatReason = pendingCompatibilityMap.get(
                  attachment.id
                );

                return (
                  <div
                    key={attachment.id}
                    title={incompatReason}
                    className={cn(
                      "group relative flex items-center gap-2 rounded-xl border p-1.5 pr-9 text-xs md:pr-8",
                      incompatReason
                        ? "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100"
                        : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    )}
                  >
                    {isImage && attachment.previewUrl ? (
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-200/70 dark:bg-slate-800">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={attachment.previewUrl}
                          alt={attachment.name}
                          className="h-full w-full object-contain"
                        />
                      </div>
                    ) : (
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/70 dark:text-blue-400">
                        <DocIcon className="size-4" />
                      </div>
                    )}

                    <div className="max-w-[165px] min-w-0">
                      <p className="truncate font-medium">
                        {attachment.name}
                      </p>
                      <p className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{formatFileSize(attachment.size)}</span>
                        {incompatReason ? (
                          <span className="inline-flex items-center gap-0.5 font-medium text-amber-700 dark:text-amber-300">
                            <AlertTriangle className="size-3" />
                            <span>Exceeds model limit</span>
                          </span>
                        ) : (
                          attachment.documentId && (
                            <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="size-3" />
                              <span>Indexed</span>
                            </span>
                          )
                        )}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(attachment.id)}
                      aria-label={`Remove attachment ${attachment.name}`}
                      className="absolute top-1/2 right-1 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-200 hover:text-slate-800 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none md:top-1 md:right-1 md:size-6 md:translate-y-0 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex items-end gap-1.5 sm:gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={FILE_INPUT_ACCEPT}
              onChange={handleFileSelection}
              aria-label="Upload attachments"
              className="hidden"
            />

            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={isLoading || isAnyStreaming}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach file"
              title="Attach PDF (25 MB), DOCX (25 MB), XLSX/CSV (15 MB), TXT/Images (10 MB)"
              className="size-11 shrink-0 rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-900 md:size-9 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
            >
              {isUploading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Paperclip className="size-4" />
              )}
            </Button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={value}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Message Jezzy AI..."
              aria-label="Message Jezzy AI"
              aria-invalid={isOverCharLimit}
              className="max-h-40 min-h-11 flex-1 resize-none bg-transparent py-2.5 text-sm leading-6 text-slate-900 placeholder:text-slate-500 focus:outline-transparent md:min-h-9 md:py-1.5 dark:text-slate-100 dark:placeholder:text-slate-400"
            />

            {isLoading ? (
              <Button
                type="button"
                size="icon"
                onClick={onStopGenerating}
                aria-label="Stop generating"
                title="Stop generating"
                className="size-11 shrink-0 rounded-xl bg-slate-900 text-white shadow-xs transition-colors hover:bg-slate-800 md:size-9 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                <Square className="size-3.5 fill-current" />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon"
                disabled={!canSend}
                aria-label="Send message"
                title={
                  isUploading
                    ? "Wait for file upload and indexing to finish"
                    : isAnyStreaming && !isLoading
                      ? "Wait for the active response to finish"
                      : "Send message"
                }
                className={cn(
                  "size-11 shrink-0 rounded-xl shadow-xs transition-colors md:size-9",
                  canSend
                    ? "bg-blue-600 text-white hover:bg-blue-700"
                    : "bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300"
                )}
              >
                <ArrowUp className="size-4" />
              </Button>
            )}
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {effectiveUsedCount > 0 || pendingAttachments.length > 0 ? (
              <span>
                Chat capacity: {effectiveRemainingCount}/{maxConvCount} files &middot;{" "}
                {formatFileSize(effectiveRemainingBytes)} left
                {activeModelInfo
                  ? ` · ${activeModelInfo.label}: images up to ${formatFileSize(activeModelInfo.capabilities.maxDirectImageBytes)}`
                  : ""}
              </span>
            ) : (
              <span>
                Jezzy AI can make mistakes. Please verify important information.
              </span>
            )}
          </p>
          {showCharCounter && (
            <span
              className={cn(
                "shrink-0 text-xs tabular-nums",
                isOverCharLimit
                  ? "font-medium text-red-600 dark:text-red-400"
                  : "text-slate-500 dark:text-slate-400"
              )}
            >
              {trimmedLength.toLocaleString()} /{" "}
              {MAX_MESSAGE_LENGTH.toLocaleString()}
            </span>
          )}
        </div>
      </form>
    </div>
  );
}
