"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  Bookmark,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Globe,
  Image as ImageIcon,
  Pencil,
  Presentation,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { MarkdownContent } from "@/components/chat/markdown-content";
import {
  formatFileSize,
  getFileFormatLabel,
  isImageAttachment,
  MAX_MESSAGE_LENGTH,
} from "@/lib/attachments";
import { formatMessageTime } from "@/lib/chat-utils";
import { cn } from "@/lib/utils";
import type {
  ChatAttachment,
  ChatMessage,
  RagSourceCitation,
} from "@/types/chat";

interface MessageAttachmentCardProps {
  attachment: ChatAttachment;
  isUser: boolean;
}

function MessageAttachmentCard({
  attachment,
  isUser,
}: MessageAttachmentCardProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const isImage = isImageAttachment(attachment.mediaType);
  const showImagePreview =
    isImage &&
    Boolean(attachment.previewUrl) &&
    !attachment.isLocalFileUnavailable &&
    !imageFailed;

  if (showImagePreview) {
    return (
      <div
        className={cn(
          "inline-flex w-fit max-w-full flex-col overflow-hidden rounded-xl border shadow-2xs",
          isUser
            ? "border-blue-400/50 bg-blue-700/80"
            : "border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/90"
        )}
      >
        <div className="flex items-center justify-center bg-slate-950/5 dark:bg-slate-950/35">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={attachment.previewUrl}
            alt={attachment.name}
            onError={() => setImageFailed(true)}
            className="block h-auto max-h-60 w-auto max-w-[230px] object-contain sm:max-w-[280px]"
          />
        </div>
        <div
          className={cn(
            "flex w-full min-w-0 max-w-[230px] items-center justify-between gap-2 border-t px-2.5 py-1.5 text-[11px] sm:max-w-[280px]",
            isUser
              ? "border-blue-400/40 text-blue-50"
              : "border-slate-200/80 text-slate-600 dark:border-slate-700 dark:text-slate-300"
          )}
        >
          <span className="min-w-0 truncate font-medium">
            {attachment.name}
          </span>
          <span className="shrink-0 tabular-nums opacity-90">
            {formatFileSize(attachment.size)}
          </span>
        </div>
      </div>
    );
  }

  const isSpreadsheet =
    attachment.mediaType === "text/csv" ||
    attachment.mediaType ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const Icon = isImage
    ? ImageIcon
    : isSpreadsheet
      ? FileSpreadsheet
      : FileText;
  const isIndexedDoc = !isImage && Boolean(attachment.documentId);

  return (
    <div
      className={cn(
        "flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs",
        isUser
          ? "border-blue-400/50 bg-blue-700/45 text-white"
          : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
      )}
    >
      <div
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-md",
          isUser
            ? "bg-blue-500/60 text-white"
            : "bg-slate-200/70 text-slate-700 dark:bg-slate-700 dark:text-slate-200"
        )}
      >
        <Icon className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{attachment.name}</p>
        <p
          className={cn(
            "text-[11px] tabular-nums",
            isUser ? "text-blue-50" : "text-slate-500 dark:text-slate-400"
          )}
        >
          {getFileFormatLabel(attachment.mediaType)} ·{" "}
          {formatFileSize(attachment.size)}
          {isIndexedDoc
            ? " • Indexed in knowledge"
            : attachment.isLocalFileUnavailable
              ? " • Unavailable after refresh"
              : ""}
        </p>
      </div>
    </div>
  );
}

function formatCitationLabel(citation: RagSourceCitation): string {
  const loc: string[] = [];
  if (citation.pageStart !== null) {
    loc.push(
      citation.pageEnd && citation.pageEnd !== citation.pageStart
        ? `pp. ${citation.pageStart}–${citation.pageEnd}`
        : `p. ${citation.pageStart}`
    );
  }
  if (citation.sectionTitle && !citation.sectionTitle.startsWith("Page ")) {
    loc.push(citation.sectionTitle);
  }
  if (citation.rowStart !== null) {
    loc.push(
      citation.rowEnd && citation.rowEnd !== citation.rowStart
        ? `rows ${citation.rowStart}–${citation.rowEnd}`
        : `row ${citation.rowStart}`
    );
  }
  return loc.length > 0
    ? `${citation.documentName} · ${loc.join(", ")}`
    : citation.documentName;
}

interface MessageBubbleProps {
  message: ChatMessage;
  isAnyStreaming?: boolean;
  onEditMessage?: (messageId: string, newContent: string) => void;
  onRegenerateMessage?: (assistantMessageId: string) => void;
}

export function MessageBubble({
  message,
  isAnyStreaming = false,
  onEditMessage,
  onRegenerateMessage,
}: MessageBubbleProps) {
  const isUser = message.role === "user";
  const hasAttachments = Boolean(message.attachments?.length);
  const hasText = Boolean(message.content.trim());

  const [isEditing, setIsEditing] = useState(false);
  const [draftContent, setDraftContent] = useState(message.content);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  async function handleCopyResponse() {
    if (!message.content) return;

    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }

    try {
      if (
        typeof navigator !== "undefined" &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === "function"
      ) {
        await navigator.clipboard.writeText(message.content);
      } else if (typeof document !== "undefined") {
        const helper = document.createElement("textarea");
        helper.value = message.content;
        helper.setAttribute("readonly", "");
        helper.style.position = "fixed";
        helper.style.left = "-9999px";
        document.body.appendChild(helper);
        helper.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(helper);
        if (!ok) {
          throw new Error("Copy command rejected");
        }
      } else {
        throw new Error("Clipboard unavailable");
      }

      setCopyState("copied");
    } catch {
      setCopyState("error");
    }

    copyTimerRef.current = setTimeout(() => {
      setCopyState("idle");
      copyTimerRef.current = null;
    }, 2000);
  }

  const trimmedDraft = draftContent.trim();
  const isOverLimit = trimmedDraft.length > MAX_MESSAGE_LENGTH;
  const canSaveEdit =
    !isAnyStreaming &&
    !isOverLimit &&
    (trimmedDraft.length > 0 || hasAttachments);

  function startEditing() {
    if (isAnyStreaming) return;
    setDraftContent(message.content);
    setIsEditing(true);
    requestAnimationFrame(() => {
      const textarea = editTextareaRef.current;
      if (!textarea) return;
      textarea.focus();
      textarea.style.height = "auto";
      textarea.style.height = `${Math.min(textarea.scrollHeight, 240)}px`;
    });
  }

  function cancelEditing() {
    setIsEditing(false);
    setDraftContent(message.content);
  }

  function saveEditing() {
    if (!canSaveEdit || !onEditMessage) return;
    setIsEditing(false);
    void onEditMessage(message.id, trimmedDraft);
  }

  function handleEditKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelEditing();
      return;
    }

    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      saveEditing();
    }
  }

  if (!isUser) {
    return (
      <div className="animate-message-in group flex items-start gap-3.5">
        <div
          aria-hidden="true"
          className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-blue-600 dark:border-slate-800 dark:bg-slate-800 dark:text-blue-400"
        >
          <Sparkles className="size-3.5" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="max-w-[72ch] text-sm leading-relaxed break-words text-slate-800 dark:text-slate-100">
            {hasAttachments && (
              <div
                className={cn(
                  "flex flex-wrap items-start gap-2",
                  hasText ? "mb-3" : ""
                )}
              >
                {message.attachments?.map((attachment) => (
                  <MessageAttachmentCard
                    key={attachment.id}
                    attachment={attachment}
                    isUser={false}
                  />
                ))}
              </div>
            )}

            {hasText && <MarkdownContent content={message.content} />}

            {message.generatedFiles && message.generatedFiles.length > 0 && (
              <div
                aria-label="Generated files"
                className="mt-3 flex flex-col gap-2.5"
              >
                {message.generatedFiles.map((file) => {
                  const FileIcon =
                    file.format === "xlsx"
                      ? FileSpreadsheet
                      : file.format === "pptx"
                        ? Presentation
                        : FileText;

                  return (
                    <div
                      key={file.id}
                      className="flex w-fit max-w-full min-w-[240px] items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-800/80"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/70 dark:text-blue-400">
                          <FileIcon className="size-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                            {file.fileName}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                            {file.format.toUpperCase()} ·{" "}
                            {formatFileSize(file.fileSize)}
                          </p>
                        </div>
                      </div>
                      <a
                        href={`${file.downloadUrl}?download=1`}
                        download={file.fileName}
                        aria-label={`Download ${file.fileName}`}
                        className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1 text-[11px] font-medium text-white transition-colors hover:bg-blue-700"
                      >
                        <Download className="size-3.5" />
                        <span>Download</span>
                      </a>
                    </div>
                  );
                })}
              </div>
            )}

            {message.citations && message.citations.length > 0 && (
              <div
                aria-label="Document sources"
                className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2.5 dark:border-slate-800"
              >
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Sources:
                </span>
                {message.citations.map((citation, idx) => (
                  <span
                    key={`${citation.documentId}-${idx}`}
                    title={
                      citation.scope === "saved"
                        ? "Saved knowledge document"
                        : "Conversation document"
                    }
                    className="inline-flex max-w-full items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
                  >
                    {citation.scope === "saved" ? (
                      <Bookmark className="size-3 shrink-0 text-blue-600 dark:text-blue-400" />
                    ) : (
                      <FileText className="size-3 shrink-0 text-slate-500 dark:text-slate-400" />
                    )}
                    <span className="truncate">
                      {formatCitationLabel(citation)}
                    </span>
                  </span>
                ))}
              </div>
            )}

            {message.webSources && message.webSources.length > 0 && (
              <div
                aria-label="Web search sources"
                className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2.5 dark:border-slate-800"
              >
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Web sources:
                </span>
                {message.webSources.map((src, idx) => (
                  <a
                    key={`${src.url}-${idx}`}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={
                      src.publishedDate
                        ? `${src.title} (${src.source}, ${src.publishedDate})`
                        : `${src.title} (${src.source})`
                    }
                    className="inline-flex max-w-full items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-blue-700 dark:hover:bg-blue-950/50 dark:hover:text-blue-300"
                  >
                    <Globe className="size-3 shrink-0 text-blue-600 dark:text-blue-400" />
                    <span className="max-w-[200px] truncate">{src.title}</span>
                    {src.publishedDate && (
                      <span className="shrink-0 text-[10px] text-slate-500 dark:text-slate-400">
                        · {src.publishedDate}
                      </span>
                    )}
                    <ExternalLink className="size-2.5 shrink-0 opacity-70" />
                  </a>
                ))}
              </div>
            )}
          </div>

          <div className="mt-2 flex items-center gap-2">
            <span
              suppressHydrationWarning
              className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400"
            >
              {formatMessageTime(message.createdAt)}
            </span>

            {hasText && (
              <button
                type="button"
                onClick={() => void handleCopyResponse()}
                aria-label={
                  copyState === "copied"
                    ? "Response copied"
                    : copyState === "error"
                      ? "Copy failed"
                      : "Copy response"
                }
                title="Copy response"
                className={cn(
                  "inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-opacity hover:bg-slate-100 hover:text-slate-800 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none dark:hover:bg-slate-800 dark:hover:text-slate-200",
                  copyState === "copied"
                    ? "text-emerald-700 opacity-100 dark:text-emerald-400"
                    : copyState === "error"
                      ? "text-red-600 opacity-100 dark:text-red-400"
                      : "text-slate-500 sm:opacity-0 sm:group-hover:opacity-100 dark:text-slate-400"
                )}
              >
                {copyState === "copied" ? (
                  <>
                    <Check className="size-3" />
                    <span>Copied!</span>
                  </>
                ) : copyState === "error" ? (
                  <>
                    <Copy className="size-3" />
                    <span>Copy failed</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            )}

            {onRegenerateMessage && (!isAnyStreaming || hasText) && (
              <button
                type="button"
                disabled={isAnyStreaming}
                onClick={() => onRegenerateMessage(message.id)}
                aria-label="Regenerate response"
                title="Regenerate response"
                className="inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-500 transition-opacity hover:bg-slate-100 hover:text-slate-800 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40 sm:opacity-0 sm:group-hover:opacity-100 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <RotateCcw className="size-3" />
                <span>Regenerate</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="animate-message-in group flex items-end justify-end gap-3">
      <div
        className={cn(
          "flex min-w-0 flex-col items-end",
          isEditing
            ? "w-full max-w-[92%] sm:max-w-[82%]"
            : "max-w-[85%] sm:max-w-[76%]"
        )}
      >
        {isEditing ? (
          <div className="w-full rounded-xl border border-blue-500/40 bg-white p-3 text-slate-900 shadow-xs dark:border-blue-400/40 dark:bg-slate-800 dark:text-slate-100">
            {hasAttachments && (
              <div className="mb-2.5 flex flex-col gap-2">
                {message.attachments?.map((attachment) => (
                  <MessageAttachmentCard
                    key={attachment.id}
                    attachment={attachment}
                    isUser={false}
                  />
                ))}
              </div>
            )}

            <textarea
              ref={editTextareaRef}
              rows={2}
              value={draftContent}
              onChange={(event) => {
                setDraftContent(event.target.value);
                event.target.style.height = "auto";
                event.target.style.height = `${Math.min(
                  event.target.scrollHeight,
                  240
                )}px`;
              }}
              onKeyDown={handleEditKeyDown}
              aria-label="Edit message"
              aria-invalid={isOverLimit}
              placeholder="Edit your message..."
              className="max-h-60 min-h-[60px] w-full resize-none bg-transparent text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500"
            />

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-700/70">
              <span
                className={cn(
                  "text-[11px] tabular-nums",
                  isOverLimit
                    ? "font-medium text-red-600 dark:text-red-400"
                    : "text-slate-500 dark:text-slate-400"
                )}
              >
                {isOverLimit
                  ? `${trimmedDraft.length.toLocaleString()} / ${MAX_MESSAGE_LENGTH.toLocaleString()} characters`
                  : "Editing updates the conversation from this message."}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={cancelEditing}
                  className="inline-flex min-h-8 items-center rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!canSaveEdit}
                  onClick={saveEditing}
                  className={cn(
                    "inline-flex min-h-8 items-center rounded-lg px-3 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none",
                    canSaveEdit
                      ? "bg-blue-600 text-white hover:bg-blue-700"
                      : "bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300"
                  )}
                >
                  Save &amp; Send
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex w-fit max-w-full flex-col items-end gap-1.5">
            {hasAttachments && (
              <div className="flex flex-wrap items-end justify-end gap-2">
                {message.attachments?.map((attachment) => (
                  <MessageAttachmentCard
                    key={attachment.id}
                    attachment={attachment}
                    isUser={true}
                  />
                ))}
              </div>
            )}

            {hasText && (
              <div className="max-w-full rounded-xl rounded-br-sm bg-blue-600 px-3.5 py-2.5 text-sm leading-relaxed break-words text-white shadow-xs">
                <div className="whitespace-pre-wrap">{message.content}</div>
              </div>
            )}
          </div>
        )}

        <div className="mt-1 flex flex-row-reverse items-center gap-1.5 px-1">
          <span
            suppressHydrationWarning
            className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400"
          >
            {formatMessageTime(message.createdAt)}
          </span>

          {!isEditing && onEditMessage && (
            <button
              type="button"
              disabled={isAnyStreaming}
              onClick={startEditing}
              aria-label="Edit message"
              title="Edit message"
              className="inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-500 transition-opacity hover:bg-slate-100 hover:text-slate-800 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40 sm:opacity-0 sm:group-hover:opacity-100 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <Pencil className="size-3" />
              <span>Edit</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function AssistantLoadingBubble() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="animate-message-in flex items-center gap-3.5"
    >
      <div
        aria-hidden="true"
        className="flex size-7 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-blue-600 dark:border-slate-800 dark:bg-slate-800 dark:text-blue-400"
      >
        <Sparkles className="size-3.5" />
      </div>

      <div className="flex items-center gap-2 py-1 text-sm text-slate-600 dark:text-slate-300">
        <span className="flex items-center gap-1" aria-hidden="true">
          <span className="size-1.5 animate-pulse rounded-full bg-blue-600 [animation-delay:-0.3s] dark:bg-blue-400" />
          <span className="size-1.5 animate-pulse rounded-full bg-blue-600 [animation-delay:-0.15s] dark:bg-blue-400" />
          <span className="size-1.5 animate-pulse rounded-full bg-blue-600 dark:bg-blue-400" />
        </span>
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
          Thinking...
        </span>
      </div>
    </div>
  );
}
