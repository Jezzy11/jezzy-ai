"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FolderInput,
  Loader2,
  RotateCcw,
  Undo2,
  X,
} from "lucide-react";
import { AccountSettingsSheet } from "@/components/auth/account-settings-sheet";
import { ChatHeader } from "@/components/chat/chat-header";
import { ChatInput } from "@/components/chat/chat-input";
import { ChatMessages } from "@/components/chat/chat-messages";
import { KnowledgeSheet } from "@/components/chat/knowledge-sheet";
import { MemorySheet } from "@/components/chat/memory-sheet";
import { Sidebar } from "@/components/layout/sidebar";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { useChat, type PendingAttachmentItem } from "@/hooks/use-chat";
import {
  checkAttachmentModelCompatibility,
  resolveSupportedMimeType,
} from "@/lib/attachments";
import { signOut } from "@/lib/auth-client";
import type { AuthenticatedUser } from "@/lib/auth-session";
import {
  clearAllActiveSessionConversationIds,
  notifyAuthStateChanged,
  subscribeToAuthStateChanges,
} from "@/lib/auth-sync";
import type { AttachmentCompatibilityIssue } from "@/types/chat";

interface ChatLayoutProps {
  user: AuthenticatedUser;
}

function revokePendingAttachmentPreviews(items: PendingAttachmentItem[]) {
  for (const item of items) {
    if (item.attachment.previewUrl) {
      URL.revokeObjectURL(item.attachment.previewUrl);
    }
  }
}

export function ChatLayout({ user }: ChatLayoutProps) {
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isAccountSettingsOpen, setIsAccountSettingsOpen] = useState(false);
  const [isKnowledgeOpen, setIsKnowledgeOpen] = useState(false);
  const [isMemoryOpen, setIsMemoryOpen] = useState(false);
  const {
    conversations,
    activeConversation,
    activeConversationId,
    messages,
    isLoading,
    isLoadingConversations,
    isAnyStreaming,
    streamingConversationId,
    error,
    failedSubmission,
    deletedUndo,
    statusAnnouncement,
    excludedAttachmentNotice,
    pendingLocalImportCount,
    isImportingLocal,
    localImportNotice,
    conversationDocuments,
    savedDocuments,
    conversationCapacity,
    isLoadingDocuments,
    memories,
    memoryEnabled,
    isLoadingMemories,
    toggleMemoryEnabled,
    addMemory,
    editMemory,
    deleteMemory,
    clearAllMemories,
    uploadAttachmentFile,
    cleanupStagedAttachments,
    uploadSavedKnowledgeDocument,
    promoteDocumentToSaved,
    removeKnowledgeDocument,
    selectedProvider,
    selectedModel,
    selectionMode,
    lastAutoRouting,
    activeProviderLabel,
    activeModelInfo,
    providerStatuses,
    hasLoadedProviders,
    selectProvider,
    selectModel,
    selectAutoMode,
    refreshProviders,
    sendMessage,
    editUserMessage,
    regenerateAssistantMessage,
    renameConversation,
    stopGenerating,
    retryFailedSubmission,
    restoreFailedSubmissionToDraft,
    startNewChat,
    selectConversation,
    deleteConversation,
    undoDeleteConversation,
    dismissDeleteUndo,
    clearAllConversations,
    importLocalConversations,
    dismissLocalImport,
    resetClientSessionState,
    clearError,
    reportError,
  } = useChat(user.id);

  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<
    PendingAttachmentItem[]
  >([]);
  const pendingAttachmentsRef = useRef<PendingAttachmentItem[]>([]);
  const [focusTrigger, setFocusTrigger] = useState(0);

  useEffect(() => {
    pendingAttachmentsRef.current = pendingAttachments;
  }, [pendingAttachments]);

  const activeProviderStatus = providerStatuses.find(
    (item) => item.id === selectedProvider
  );
  const hasAnyConfiguredProvider = providerStatuses.some(
    (item) => item.isConfigured
  );
  const showUnconfiguredNotice =
    hasLoadedProviders &&
    (selectionMode === "auto"
      ? !hasAnyConfiguredProvider
      : activeProviderStatus !== undefined &&
        !activeProviderStatus.isConfigured) &&
    !error;

  function clearStagedAttachments() {
    const current = pendingAttachmentsRef.current;
    if (current.length > 0) {
      cleanupStagedAttachments(current);
    }
    pendingAttachmentsRef.current = [];
    setPendingAttachments([]);
  }

  function handleNewChat() {
    clearStagedAttachments();
    startNewChat();
    setInputValue("");
    setIsMobileSidebarOpen(false);
    setFocusTrigger((count) => count + 1);
  }

  function handleSelectChat(chatId: string) {
    clearStagedAttachments();
    selectConversation(chatId);
    setInputValue("");
    setIsMobileSidebarOpen(false);
  }

  function handleSelectPrompt(prompt: string) {
    setInputValue(prompt);
    setFocusTrigger((count) => count + 1);
  }

  function handleAddAttachments(items: PendingAttachmentItem[]) {
    setPendingAttachments((prev) => {
      const next = [...prev, ...items];
      pendingAttachmentsRef.current = next;
      return next;
    });
  }

  function handleRemoveAttachment(attachmentId: string) {
    const target = pendingAttachmentsRef.current.find(
      (item) => item.attachment.id === attachmentId
    );
    if (target) {
      cleanupStagedAttachments([target]);
    }
    setPendingAttachments((prev) => {
      const next = prev.filter((item) => item.attachment.id !== attachmentId);
      pendingAttachmentsRef.current = next;
      return next;
    });
  }

  function handleSubmitMessage() {
    const trimmed = inputValue.trim();
    if ((!trimmed && pendingAttachments.length === 0) || isAnyStreaming) {
      return;
    }
    const attachmentsToSend = pendingAttachments;
    pendingAttachmentsRef.current = [];
    setInputValue("");
    setPendingAttachments([]);
    void sendMessage(trimmed, attachmentsToSend);
  }

  function handleRestoreDraft() {
    const restored = restoreFailedSubmissionToDraft();
    if (!restored) return;
    setInputValue(restored.content);
    pendingAttachmentsRef.current = restored.pendingAttachments;
    setPendingAttachments(restored.pendingAttachments);
    setFocusTrigger((count) => count + 1);
  }

  async function handleSignOut() {
    if (isSigningOut) return;
    setIsSigningOut(true);
    setIsAccountSettingsOpen(false);
    try {
      const result = await signOut();
      if (result?.error) {
        reportError("Unable to sign out right now. Please try again.");
        setIsSigningOut(false);
        return;
      }

      clearStagedAttachments();
      setInputValue("");
      resetClientSessionState();
      clearAllActiveSessionConversationIds();
      notifyAuthStateChanged("sign-out");
      window.location.replace("/login");
    } catch {
      reportError("Unable to sign out right now. Please try again.");
      setIsSigningOut(false);
    }
  }

  useEffect(() => {
    const clearAndRedirect = (target: string) => {
      const current = pendingAttachmentsRef.current;
      if (current.length > 0) {
        revokePendingAttachmentPreviews(current);
      }
      pendingAttachmentsRef.current = [];
      setPendingAttachments([]);
      setInputValue("");
      resetClientSessionState();
      clearAllActiveSessionConversationIds();
      window.location.replace(target);
    };

    const unsubscribe = subscribeToAuthStateChanges((eventType) => {
      clearAndRedirect(eventType === "sign-out" ? "/login" : "/");
    });

    async function verifyActiveAccount() {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/auth/get-session", {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          user?: { id?: string } | null;
        } | null;
        const serverUserId = data?.user?.id ?? null;
        if (!serverUserId) {
          clearAndRedirect("/login");
        } else if (serverUserId !== user.id) {
          clearAndRedirect("/");
        }
      } catch {
        // Ignore transient network errors when checking focus sync.
      }
    }

    const handleVisibilityChange = () => {
      void verifyActiveAccount();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [resetClientSessionState, user.id]);

  const compatibilityIssues: AttachmentCompatibilityIssue[] = [];
  for (const item of pendingAttachments) {
    const issue = checkAttachmentModelCompatibility(
      item.attachment,
      activeProviderLabel,
      activeModelInfo,
      "pending"
    );
    if (issue) compatibilityIssues.push(issue);
  }
  for (const msg of messages) {
    if (msg.role !== "user" || !msg.attachments?.length) continue;
    for (const att of msg.attachments) {
      const issue = checkAttachmentModelCompatibility(
        att,
        activeProviderLabel,
        activeModelInfo,
        "conversation"
      );
      if (issue) compatibilityIssues.push(issue);
    }
  }

  const isProviderStatusError =
    error?.includes("provider availability") ?? false;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-white dark:bg-slate-900">
      {/* Desktop persistent sidebar */}
      <div className="hidden md:flex md:w-[260px] md:shrink-0 md:border-r md:border-slate-200 dark:md:border-slate-800">
        <Sidebar
          user={user}
          isSigningOut={isSigningOut}
          isLoadingConversations={isLoadingConversations}
          onSignOut={() => void handleSignOut()}
          onOpenAccountSettings={() => setIsAccountSettingsOpen(true)}
          conversations={conversations}
          activeConversationId={activeConversationId}
          streamingConversationId={streamingConversationId}
          onSelectChat={handleSelectChat}
          onRenameChat={(chatId, newTitle) =>
            void renameConversation(chatId, newTitle)
          }
          onDeleteChat={deleteConversation}
          onClearAllChats={clearAllConversations}
          onNewChat={handleNewChat}
        />
      </div>

      {/* Mobile slide-over drawer */}
      <Sheet open={isMobileSidebarOpen} onOpenChange={setIsMobileSidebarOpen}>
        <SheetContent
          side="left"
          className="w-[280px] border-r border-slate-200 bg-slate-50 p-0 text-slate-900 sm:max-w-[280px] dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 [&>[data-slot=sheet-close]]:size-11 [&>[data-slot=sheet-close]]:text-slate-600 [&>[data-slot=sheet-close]]:hover:bg-slate-200/70 [&>[data-slot=sheet-close]]:hover:text-slate-900 dark:[&>[data-slot=sheet-close]]:text-slate-300 dark:[&>[data-slot=sheet-close]]:hover:bg-slate-800 dark:[&>[data-slot=sheet-close]]:hover:text-white md:[&>[data-slot=sheet-close]]:size-7"
        >
          <SheetTitle className="sr-only">Jezzy AI Navigation</SheetTitle>
          <SheetDescription className="sr-only">
            Chat history and workspace navigation
          </SheetDescription>
          <Sidebar
            user={user}
            isSigningOut={isSigningOut}
            isLoadingConversations={isLoadingConversations}
            onSignOut={() => void handleSignOut()}
            onOpenAccountSettings={() => {
              setIsMobileSidebarOpen(false);
              setIsAccountSettingsOpen(true);
            }}
            conversations={conversations}
            activeConversationId={activeConversationId}
            streamingConversationId={streamingConversationId}
            onSelectChat={handleSelectChat}
            onRenameChat={(chatId, newTitle) =>
              void renameConversation(chatId, newTitle)
            }
            onDeleteChat={deleteConversation}
            onClearAllChats={clearAllConversations}
            onNewChat={handleNewChat}
          />
        </SheetContent>
      </Sheet>

      {/* Main chat area */}
      <main
        id="main-content"
        className="flex min-w-0 flex-1 flex-col bg-white dark:bg-slate-900"
      >
        <ChatHeader
          onOpenSidebar={() => setIsMobileSidebarOpen(true)}
          onNewChat={handleNewChat}
          activeConversation={activeConversation}
          onExportError={reportError}
          selectedProvider={selectedProvider}
          selectedModel={selectedModel}
          selectionMode={selectionMode}
          lastAutoRouting={lastAutoRouting}
          providerStatuses={providerStatuses}
          hasLoadedProviders={hasLoadedProviders}
          onSelectProvider={selectProvider}
          onSelectModel={selectModel}
          onSelectAutoMode={selectAutoMode}
          isLoading={isAnyStreaming}
        />

        <ChatMessages
          messages={messages}
          isLoading={isLoading}
          isAnyStreaming={isAnyStreaming}
          statusAnnouncement={statusAnnouncement}
          excludedAttachmentNotice={excludedAttachmentNotice}
          onSelectPrompt={handleSelectPrompt}
          onEditMessage={editUserMessage}
          onRegenerateMessage={regenerateAssistantMessage}
        />

        {/* Pinned recovery & import banners directly above the composer */}
        {(error ||
          deletedUndo ||
          showUnconfiguredNotice ||
          compatibilityIssues.length > 0 ||
          pendingLocalImportCount > 0 ||
          localImportNotice) && (
          <div className="shrink-0 bg-white px-4 pt-1 sm:px-6 dark:bg-slate-900">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-2">
              {pendingLocalImportCount > 0 && (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-100"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <FolderInput className="size-4 shrink-0 text-blue-600 dark:text-blue-400" />
                    <span>
                      Found{" "}
                      <strong>
                        {pendingLocalImportCount} saved browser conversation
                        {pendingLocalImportCount === 1 ? "" : "s"}
                      </strong>
                      . Import into <strong>{user.email}</strong>?
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isImportingLocal}
                      onClick={() => void importLocalConversations()}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none disabled:opacity-50 md:min-h-7"
                    >
                      {isImportingLocal && (
                        <Loader2 className="size-3 animate-spin" />
                      )}
                      <span>
                        {isImportingLocal ? "Importing..." : "Import chats"}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={isImportingLocal}
                      onClick={dismissLocalImport}
                      className="inline-flex min-h-9 items-center rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-xs font-medium text-blue-800 transition-colors hover:bg-blue-100 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none disabled:opacity-50 md:min-h-7 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-200 dark:hover:bg-blue-950"
                    >
                      Not now
                    </button>
                  </div>
                </div>
              )}

              {localImportNotice && (
                <div
                  role="status"
                  className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>{localImportNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={clearError}
                    aria-label="Dismiss import notice"
                    className="flex size-8 items-center justify-center rounded-lg text-emerald-700 hover:bg-emerald-100 md:size-6 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              )}
              {deletedUndo && (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <span className="truncate">
                    Deleted &ldquo;{deletedUndo.conversation.title}&rdquo;.
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={undoDeleteConversation}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1 text-xs font-medium text-white hover:bg-slate-800 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none md:min-h-7 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
                    >
                      <Undo2 className="size-3.5" />
                      Undo
                    </button>
                    <button
                      type="button"
                      onClick={dismissDeleteUndo}
                      aria-label="Dismiss delete notice"
                      className="flex size-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-800 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none md:size-7 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-100"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {showUnconfiguredNotice && (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200"
                >
                  <AlertCircle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    {selectionMode === "auto"
                      ? "No AI providers are configured yet."
                      : `${activeProviderStatus?.label ?? "Selected AI provider"} is not configured yet.`}{" "}
                    Add an API key to <code className="font-mono">.env.local</code>{" "}
                    and restart the server before sending.
                  </span>
                </div>
              )}

              {compatibilityIssues.length > 0 && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-100"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-medium">
                      Attachment compatibility notice for {activeProviderLabel}{" "}
                      ({activeModelInfo.label})
                    </p>
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-amber-900 dark:text-amber-200">
                      {compatibilityIssues.map((issue) => (
                        <li key={`${issue.location}-${issue.attachmentId}`}>
                          {issue.reason}
                        </li>
                      ))}
                    </ul>
                    <p className="text-[11px] text-amber-800 dark:text-amber-300">
                      Existing files remain saved in this conversation. Switch
                      to a compatible provider or remove incompatible draft
                      attachments before sending.
                    </p>
                  </div>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-800 sm:text-sm dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400" />
                    <span>{error}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {isProviderStatusError && (
                      <button
                        type="button"
                        onClick={() => {
                          clearError();
                          void refreshProviders();
                        }}
                        className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:outline-none md:min-h-7 dark:border-red-800 dark:bg-slate-900 dark:text-red-300 dark:hover:bg-red-950"
                      >
                        <RotateCcw className="size-3" />
                        Retry
                      </button>
                    )}
                    {failedSubmission && (
                      <>
                        <button
                          type="button"
                          onClick={() => void retryFailedSubmission()}
                          className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-red-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-800 focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:outline-none md:min-h-7"
                        >
                          <RotateCcw className="size-3" />
                          Retry
                        </button>
                        <button
                          type="button"
                          onClick={handleRestoreDraft}
                          className="inline-flex min-h-10 items-center rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:outline-none md:min-h-7 dark:border-red-800 dark:bg-slate-900 dark:text-red-300 dark:hover:bg-red-950"
                        >
                          Edit draft
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={clearError}
                      aria-label="Dismiss error"
                      className="flex size-10 items-center justify-center rounded-lg text-red-600 transition-colors hover:bg-red-100 hover:text-red-800 focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:outline-none md:size-7 dark:text-red-300 dark:hover:bg-red-900/60 dark:hover:text-red-100"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        <ChatInput
          value={inputValue}
          onChange={setInputValue}
          pendingAttachments={pendingAttachments}
          conversationCapacity={conversationCapacity}
          activeProviderLabel={activeProviderLabel}
          activeModelInfo={activeModelInfo}
          onUploadAttachment={uploadAttachmentFile}
          onAddAttachments={handleAddAttachments}
          onRemoveAttachment={handleRemoveAttachment}
          onSubmit={handleSubmitMessage}
          onStopGenerating={stopGenerating}
          onAttachmentError={reportError}
          isLoading={isLoading}
          isAnyStreaming={isAnyStreaming}
          focusTrigger={focusTrigger}
        />
      </main>

      <KnowledgeSheet
        open={isKnowledgeOpen}
        onOpenChange={setIsKnowledgeOpen}
        hasActiveConversation={Boolean(activeConversationId)}
        conversationCapacity={conversationCapacity}
        activeProviderLabel={activeProviderLabel}
        activeModelInfo={activeModelInfo}
        conversationDocuments={conversationDocuments}
        savedDocuments={savedDocuments}
        isLoadingDocuments={isLoadingDocuments}
        onUploadSavedDocument={async (file, onProgress) => {
          const mime = resolveSupportedMimeType(file.type, file.name);
          if (!mime) {
            throw new Error(`Unsupported file format for "${file.name}".`);
          }
          await uploadSavedKnowledgeDocument(file, mime, onProgress);
        }}
        onPromoteToSaved={promoteDocumentToSaved}
        onDeleteDocument={removeKnowledgeDocument}
      />

      <MemorySheet
        open={isMemoryOpen}
        onOpenChange={setIsMemoryOpen}
        memoryEnabled={memoryEnabled}
        memories={memories}
        isLoading={isLoadingMemories}
        onToggleMemoryEnabled={toggleMemoryEnabled}
        onAddMemory={addMemory}
        onEditMemory={editMemory}
        onDeleteMemory={deleteMemory}
        onClearAllMemories={clearAllMemories}
      />

      <AccountSettingsSheet
        open={isAccountSettingsOpen}
        onOpenChange={setIsAccountSettingsOpen}
        user={user}
        isSigningOut={isSigningOut}
        onSignOut={() => void handleSignOut()}
        onOpenMemory={() => setIsMemoryOpen(true)}
        memoryCount={memories.length}
        onOpenKnowledge={() => setIsKnowledgeOpen(true)}
        knowledgeCount={conversationDocuments.length + savedDocuments.length}
      />
    </div>
  );
}
