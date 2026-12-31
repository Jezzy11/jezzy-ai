"use client";

import { useRef, useState, type ChangeEvent } from "react";
import {
  AlertCircle,
  Bookmark,
  BookOpen,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  formatFileSize,
  getFileFormatLabel,
  getMaxBytesForMimeType,
  isImageAttachment,
  resolveSupportedMimeType,
  sanitizeFilename,
} from "@/lib/attachments";
import { cn } from "@/lib/utils";
import type {
  AIModelInfo,
  ConversationAttachmentCapacity,
  DocumentSummaryInfo,
} from "@/types/chat";

interface KnowledgeSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hasActiveConversation: boolean;
  conversationCapacity?: ConversationAttachmentCapacity;
  activeProviderLabel?: string;
  activeModelInfo?: AIModelInfo;
  conversationDocuments: DocumentSummaryInfo[];
  savedDocuments: DocumentSummaryInfo[];
  isLoadingDocuments: boolean;
  onUploadSavedDocument: (
    file: File,
    onProgress: (percent: number, phase: "uploading" | "indexing") => void
  ) => Promise<void>;
  onPromoteToSaved: (documentId: string) => Promise<void>;
  onDeleteDocument: (documentId: string) => Promise<void>;
}

const DOC_UPLOAD_ACCEPT =
  ".pdf,.docx,.xlsx,.csv,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain";

function DocumentStatusBadge({ doc }: { doc: DocumentSummaryInfo }) {
  if (doc.status === "ready") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
        <CheckCircle2 className="size-3" />
        Ready
      </span>
    );
  }
  if (doc.status === "processing") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
        <Loader2 className="size-3 animate-spin" />
        Indexing
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300">
      <AlertCircle className="size-3" />
      Failed
    </span>
  );
}

function DocumentRowCard({
  doc,
  actionSlot,
}: {
  doc: DocumentSummaryInfo;
  actionSlot: React.ReactNode;
}) {
  const isSpreadsheet =
    doc.mimeType === "text/csv" ||
    doc.mimeType ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const Icon = isSpreadsheet ? FileSpreadsheet : FileText;

  const metaParts: string[] = [
    getFileFormatLabel(doc.mimeType),
    formatFileSize(doc.fileSize),
  ];
  if (doc.pageCount) {
    metaParts.push(`${doc.pageCount} pg${doc.pageCount === 1 ? "" : "s"}`);
  }
  if (doc.sheetCount) {
    metaParts.push(`${doc.sheetCount} sheet${doc.sheetCount === 1 ? "" : "s"}`);
  }
  if (doc.chunkCount > 0) {
    metaParts.push(`${doc.chunkCount} chunks`);
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/50">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
            <Icon className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-slate-900 dark:text-slate-100">
              {doc.title}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {metaParts.join(" · ")}
            </p>
          </div>
        </div>
        <DocumentStatusBadge doc={doc} />
      </div>

      {doc.status === "failed" && doc.errorMessage && (
        <p className="mt-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {doc.errorMessage}
        </p>
      )}

      <div className="mt-2.5 flex items-center justify-end gap-1.5">
        {actionSlot}
      </div>
    </div>
  );
}

export function KnowledgeSheet({
  open,
  onOpenChange,
  hasActiveConversation,
  conversationCapacity,
  activeProviderLabel,
  activeModelInfo,
  conversationDocuments,
  savedDocuments,
  isLoadingDocuments,
  onUploadSavedDocument,
  onPromoteToSaved,
  onDeleteDocument,
}: KnowledgeSheetProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadStatus, setUploadStatus] = useState<{
    fileName: string;
    percent: number;
    phase: "uploading" | "indexing";
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);

  async function handleSavedFilePick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setUploadError(null);
    const name = sanitizeFilename(file.name);
    const mime = resolveSupportedMimeType(file.type, name);
    if (!mime || isImageAttachment(mime)) {
      setUploadError(
        `"${name}" is not supported in Saved Knowledge. Supported formats: PDF, DOCX, XLSX, CSV, TXT.`
      );
      return;
    }

    const maxBytes = getMaxBytesForMimeType(mime);
    if (file.size === 0) {
      setUploadError(`"${name}" is empty.`);
      return;
    }
    if (file.size > maxBytes) {
      setUploadError(
        `"${name}" exceeds the ${formatFileSize(maxBytes)} limit for ${getFileFormatLabel(mime)}.`
      );
      return;
    }

    setUploadStatus({ fileName: name, percent: 5, phase: "uploading" });
    try {
      await onUploadSavedDocument(file, (percent, phase) => {
        setUploadStatus({ fileName: name, percent, phase });
      });
    } catch (error) {
      setUploadError(
        error instanceof Error
          ? error.message
          : `Could not index "${name}".`
      );
    } finally {
      setUploadStatus(null);
    }
  }

  async function handlePromote(documentId: string) {
    setBusyDocId(documentId);
    setUploadError(null);
    try {
      await onPromoteToSaved(documentId);
    } catch (error) {
      setUploadError(
        error instanceof Error
          ? error.message
          : "Could not save document to knowledge library."
      );
    } finally {
      setBusyDocId(null);
    }
  }

  async function handleDelete(documentId: string) {
    setBusyDocId(documentId);
    setUploadError(null);
    try {
      await onDeleteDocument(documentId);
    } catch (error) {
      setUploadError(
        error instanceof Error ? error.message : "Could not delete document."
      );
    } finally {
      setBusyDocId(null);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full max-w-md flex-col border-l border-slate-200 bg-white p-6 text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        <SheetTitle className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <BookOpen className="size-4 text-blue-600 dark:text-blue-400" />
          <span>Document Knowledge</span>
        </SheetTitle>
        <SheetDescription className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Chat attachments stay scoped to the active conversation unless you
          explicitly save them to your Knowledge Library.
        </SheetDescription>

        <div className="mt-5 flex-1 space-y-6 overflow-y-auto pr-1">
          {uploadError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}

          {/* Conversation Knowledge */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold tracking-wider text-slate-600 uppercase dark:text-slate-300">
                This Conversation ({conversationDocuments.length})
              </h3>
              {conversationCapacity && (
                <span className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                  {conversationCapacity.usedCount}/
                  {conversationCapacity.maxCount} files &middot;{" "}
                  {formatFileSize(conversationCapacity.remainingBytes)} left
                </span>
              )}
            </div>

            {activeModelInfo && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-300">
                <span className="font-medium text-slate-800 dark:text-slate-100">
                  {activeProviderLabel} ({activeModelInfo.label}):
                </span>{" "}
                Docs (PDF/DOCX 25 MB, XLSX/CSV 15 MB, TXT 10 MB) retrieved via
                RAG &middot; Direct images up to{" "}
                {formatFileSize(
                  activeModelInfo.capabilities.maxDirectImageBytes
                )}{" "}
                &middot;{" "}
                {(
                  activeModelInfo.capabilities.contextWindowTokens / 1000
                ).toLocaleString()}
                k context
              </div>
            )}

            {!hasActiveConversation ? (
              <p className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Attach a document in the chat composer to index it for this
                conversation.
              </p>
            ) : isLoadingDocuments && conversationDocuments.length === 0 ? (
              <div className="flex items-center gap-2 py-3 text-xs text-slate-500">
                <Loader2 className="size-3.5 animate-spin" />
                <span>Loading conversation documents...</span>
              </div>
            ) : conversationDocuments.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                No conversation-only documents uploaded here yet.
              </p>
            ) : (
              <div className="space-y-2">
                {conversationDocuments.map((doc) => {
                  const isBusy = busyDocId === doc.id;
                  return (
                    <DocumentRowCard
                      key={doc.id}
                      doc={doc}
                      actionSlot={
                        <>
                          {doc.status === "ready" && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => void handlePromote(doc.id)}
                              className="h-7 gap-1 px-2 text-[11px]"
                            >
                              <Bookmark className="size-3" />
                              <span>Save to Knowledge</span>
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => void handleDelete(doc.id)}
                            aria-label={`Delete ${doc.title}`}
                            className="h-7 gap-1 px-2 text-[11px] text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-950/50"
                          >
                            <Trash2 className="size-3" />
                            <span>Remove</span>
                          </Button>
                        </>
                      }
                    />
                  );
                })}
              </div>
            )}
          </section>

          {/* Saved Knowledge Library */}
          <section className="space-y-2.5 border-t border-slate-200 pt-5 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold tracking-wider text-slate-600 uppercase dark:text-slate-300">
                  Saved Knowledge ({savedDocuments.length})
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Available across all future conversations.
                </p>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept={DOC_UPLOAD_ACCEPT}
                onChange={handleSavedFilePick}
                className="hidden"
              />
              <Button
                type="button"
                size="sm"
                disabled={Boolean(uploadStatus)}
                onClick={() => fileInputRef.current?.click()}
                className="h-8 gap-1.5 bg-blue-600 px-3 text-xs text-white hover:bg-blue-700"
              >
                {uploadStatus ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Upload className="size-3.5" />
                )}
                <span>Add file</span>
              </Button>
            </div>

            {uploadStatus && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-3 text-xs text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-100">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">
                    {uploadStatus.fileName}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {uploadStatus.phase === "uploading"
                      ? `Uploading ${uploadStatus.percent}%`
                      : "Indexing & embedding..."}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-blue-200 dark:bg-blue-900">
                  <div
                    className={cn(
                      "h-full bg-blue-600 transition-all dark:bg-blue-400",
                      uploadStatus.phase === "indexing" && "animate-pulse"
                    )}
                    style={{ width: `${uploadStatus.percent}%` }}
                  />
                </div>
              </div>
            )}

            {savedDocuments.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                No saved knowledge documents yet. Save a conversation document or
                upload PDF, DOCX, XLSX, CSV, or TXT files here.
              </p>
            ) : (
              <div className="space-y-2">
                {savedDocuments.map((doc) => {
                  const isBusy = busyDocId === doc.id;
                  return (
                    <DocumentRowCard
                      key={doc.id}
                      doc={doc}
                      actionSlot={
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleDelete(doc.id)}
                          aria-label={`Delete saved document ${doc.title}`}
                          className="h-7 gap-1 px-2 text-[11px] text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-950/50"
                        >
                          <Trash2 className="size-3" />
                          <span>Delete</span>
                        </Button>
                      }
                    />
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
