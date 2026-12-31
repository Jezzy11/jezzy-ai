"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AuthenticationRequiredError,
  streamChatResponse,
} from "@/lib/ai/chat-client";
import {
  checkAttachmentModelCompatibility,
  computeConversationAttachmentCapacity,
  formatFileSize,
  isImageAttachment,
  MAX_CONVERSATION_ATTACHMENT_BYTES,
  MAX_CONVERSATION_ATTACHMENTS,
  MAX_MESSAGE_LENGTH,
  MAX_TOTAL_ATTACHMENT_BYTES,
} from "@/lib/attachments";
import {
  clearAllActiveSessionConversationIds,
  clearOtherUsersActiveSessionConversationIds,
  getActiveSessionConversationKey,
} from "@/lib/auth-sync";
import {
  clearStoredConversations,
  createId,
  generateConversationTitle,
  loadStoredConversations,
} from "@/lib/chat-utils";
import {
  clearAllConversationsApi,
  createConversationApi,
  deleteConversationApi,
  editConversationMessageApi,
  fetchConversationByIdApi,
  fetchConversationsApi,
  importLocalConversationsApi,
  mapAttachmentsToMetadata,
  renameConversationApi,
  saveConversationMessageApi,
  truncateFromMessageApi,
} from "@/lib/conversations-client";
import {
  clearAllUserMemoriesApi,
  createUserMemoryApi,
  deleteUserMemoryApi,
  fetchUserMemoriesApi,
  setUserMemoryEnabledApi,
  updateUserMemoryApi,
} from "@/lib/memory/memories-client";
import {
  clearTempUploadsApi,
  deleteTempImageApi,
  deleteUserDocumentApi,
  fetchUserDocumentsApi,
  updateUserDocumentScopeApi,
  uploadFileSmart,
} from "@/lib/rag/documents-client";
import {
  DEFAULT_AI_PROVIDER,
  DEFAULT_PROVIDER_STATUSES,
  type AIModelInfo,
  type AIProviderId,
  type AIProviderStatusInfo,
  type AttachmentUploadPayload,
  type AutoModelRoutingInfo,
  type ChatAttachment,
  type ChatMessage,
  type Conversation,
  type ConversationAttachmentCapacity,
  type DocumentSummaryInfo,
  type GeneratedFileArtifact,
  type MemoryCategory,
  type ModelSelectionMode,
  type RagSourceCitation,
  type SupportedAttachmentMimeType,
  type UserMemoryItem,
  type WebSourceCitation,
} from "@/types/chat";

export interface PendingAttachmentItem {
  attachment: ChatAttachment;
  uploadPayload: AttachmentUploadPayload;
}

interface FailedSubmission {
  conversationId: string;
  userMessageId: string;
  content: string;
  pendingAttachments: PendingAttachmentItem[];
}

interface DeletedConversationUndo {
  conversation: Conversation;
  previousActiveId: string | null;
}

function redirectToLogin() {
  clearAllActiveSessionConversationIds();
  if (typeof window !== "undefined") {
    window.location.replace("/login?redirectTo=%2F");
  }
}

function readActiveSessionConversationId(userId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(getActiveSessionConversationKey(userId));
  } catch {
    return null;
  }
}

function writeActiveSessionConversationId(
  userId: string,
  conversationId: string | null
): void {
  if (typeof window === "undefined") return;
  try {
    const key = getActiveSessionConversationKey(userId);
    if (conversationId) {
      window.sessionStorage.setItem(key, conversationId);
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors gracefully.
  }
}

function releaseMessagesAttachments(
  messages: ChatMessage[] | undefined,
  payloadMap: Map<string, AttachmentUploadPayload>
) {
  if (!messages) return;
  for (const msg of messages) {
    if (!msg.attachments) continue;
    for (const att of msg.attachments) {
      if (att.previewUrl) {
        URL.revokeObjectURL(att.previewUrl);
      }
      payloadMap.delete(att.id);
    }
  }
}

function releaseConversationAttachments(
  conversation: Conversation | undefined,
  payloadMap: Map<string, AttachmentUploadPayload>
) {
  releaseMessagesAttachments(conversation?.messages, payloadMap);
}

/**
 * Resolves compatible session attachment binaries within Jezzy's per-request budget
 * and the selected provider/model's capability limits, keeping recent attachments first.
 */
function buildRequestMessages(
  messages: ChatMessage[],
  payloadMap: Map<string, AttachmentUploadPayload>,
  providerLabel: string,
  modelInfo: AIModelInfo
): {
  requestMessages: Array<{
    role: "user" | "assistant";
    content: string;
    attachments?: AttachmentUploadPayload[];
  }>;
  excludedAttachmentIds: Set<string>;
} {
  let remainingAttachmentBudget = Math.min(
    MAX_TOTAL_ATTACHMENT_BYTES,
    modelInfo.capabilities.maxDirectRequestBytes
  );
  let remainingImageSlots = modelInfo.capabilities.maxImagesPerRequest;
  const resolvedAttachmentsByMsg = new Map<string, AttachmentUploadPayload[]>();
  const excludedAttachmentIds = new Set<string>();
  const incompatibleReasons = new Map<string, string>();

  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== "user" || !msg.attachments?.length) continue;

    const payloads: AttachmentUploadPayload[] = [];
    for (const att of msg.attachments) {
      if (!isImageAttachment(att.mediaType)) {
        continue;
      }

      const compatIssue = checkAttachmentModelCompatibility(
        att,
        providerLabel,
        modelInfo,
        "conversation"
      );
      if (compatIssue) {
        excludedAttachmentIds.add(att.id);
        incompatibleReasons.set(att.id, compatIssue.reason);
        continue;
      }

      if (remainingImageSlots <= 0) {
        excludedAttachmentIds.add(att.id);
        incompatibleReasons.set(
          att.id,
          `${providerLabel} (${modelInfo.label}) allows at most ${modelInfo.capabilities.maxImagesPerRequest} direct images per request.`
        );
        continue;
      }

      const payload = payloadMap.get(att.id);
      if (payload && payload.size <= remainingAttachmentBudget) {
        payloads.push(payload);
        remainingAttachmentBudget -= payload.size;
        remainingImageSlots -= 1;
      } else {
        excludedAttachmentIds.add(att.id);
      }
    }

    if (payloads.length > 0) {
      resolvedAttachmentsByMsg.set(msg.id, payloads);
    }
  }

  const requestMessages = messages.map((msg) => {
    const attachments = resolvedAttachmentsByMsg.get(msg.id);
    const unavailableNames: string[] = [];
    const skippedNotes: string[] = [];

    for (const att of msg.attachments ?? []) {
      if (!excludedAttachmentIds.has(att.id)) continue;
      const reason = incompatibleReasons.get(att.id);
      if (reason) {
        skippedNotes.push(
          `[Attachment "${att.name}" omitted for ${providerLabel}: ${reason}]`
        );
      } else {
        unavailableNames.push(att.name);
      }
    }

    const unavailableNote =
      unavailableNames.length > 0
        ? `[Attachment(s) not available in this request: ${unavailableNames.join(", ")}]`
        : "";

    const combinedText = [
      msg.content.trim(),
      ...skippedNotes,
      unavailableNote,
    ]
      .filter(Boolean)
      .join("\n\n");

    if (attachments) {
      return {
        role: msg.role,
        content: combinedText,
        attachments,
      };
    }

    return {
      role: msg.role,
      content: combinedText,
    };
  });

  return {
    requestMessages,
    excludedAttachmentIds,
  };
}

function mergeSessionAttachmentPreviews(
  conversations: Conversation[],
  previewUrlsByAttId: Map<string, string>,
  payloadMap: Map<string, AttachmentUploadPayload>
): Conversation[] {
  return conversations.map((conv) => ({
    ...conv,
    messages: conv.messages.map((msg) =>
      msg.attachments?.length
        ? {
            ...msg,
            attachments: msg.attachments.map((att) => {
              const localPreview = previewUrlsByAttId.get(att.id);
              const isImage = isImageAttachment(att.mediaType);
              if (isImage && att.imageUploadId && !payloadMap.has(att.id)) {
                payloadMap.set(att.id, {
                  id: att.id,
                  name: att.name,
                  mediaType: att.mediaType,
                  size: att.size,
                  imageUploadId: att.imageUploadId,
                });
              }
              const hasPayload = payloadMap.has(att.id);
              return {
                ...att,
                previewUrl: localPreview ?? att.previewUrl,
                isLocalFileUnavailable: isImage
                  ? !hasPayload
                  : !att.documentId && !hasPayload,
              };
            }),
          }
        : msg
    ),
  }));
}

async function fetchProviderStatusList(): Promise<AIProviderStatusInfo[]> {
  const res = await fetch("/api/providers", { cache: "no-store" });
  if (res.status === 401) {
    throw new AuthenticationRequiredError();
  }
  if (!res.ok) {
    throw new Error("Could not check which AI providers are configured.");
  }
  const data = (await res.json()) as {
    providers?: AIProviderStatusInfo[];
  };
  if (!data?.providers) {
    throw new Error("Invalid provider status response.");
  }
  return data.providers;
}

export function useChat(userId: string) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<
    string | null
  >(null);
  const [isLoadingConversations, setIsLoadingConversations] = useState(true);
  const [selectedProvider, setSelectedProvider] =
    useState<AIProviderId>(DEFAULT_AI_PROVIDER);
  const [selectionMode, setSelectionMode] =
    useState<ModelSelectionMode>("manual");
  const [lastAutoRouting, setLastAutoRouting] =
    useState<AutoModelRoutingInfo | null>(null);
  const [selectedModelsByProvider, setSelectedModelsByProvider] = useState<
    Record<AIProviderId, string>
  >(() => ({
    google: DEFAULT_PROVIDER_STATUSES[0].defaultModelId,
    openai: DEFAULT_PROVIDER_STATUSES[1].defaultModelId,
    anthropic: DEFAULT_PROVIDER_STATUSES[2].defaultModelId,
  }));
  const [providerStatuses, setProviderStatuses] = useState<
    AIProviderStatusInfo[]
  >(DEFAULT_PROVIDER_STATUSES);
  const [hasLoadedProviders, setHasLoadedProviders] = useState(false);
  const [streamingConversationId, setStreamingConversationId] = useState<
    string | null
  >(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [failedSubmission, setFailedSubmission] =
    useState<FailedSubmission | null>(null);
  const [deletedUndo, setDeletedUndo] =
    useState<DeletedConversationUndo | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState("");
  const [pendingLocalImportCount, setPendingLocalImportCount] = useState(0);
  const [isImportingLocal, setIsImportingLocal] = useState(false);
  const [localImportNotice, setLocalImportNotice] = useState<string | null>(null);
  const [conversationDocuments, setConversationDocuments] = useState<
    DocumentSummaryInfo[]
  >([]);
  const [savedDocuments, setSavedDocuments] = useState<DocumentSummaryInfo[]>(
    []
  );
  const [serverConversationCapacity, setServerConversationCapacity] =
    useState<ConversationAttachmentCapacity>(() =>
      computeConversationAttachmentCapacity(0, 0)
    );
  const [isLoadingDocuments, setIsLoadingDocuments] = useState(false);
  const [memories, setMemories] = useState<UserMemoryItem[]>([]);
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [isLoadingMemories, setIsLoadingMemories] = useState(false);

  const conversationsRef = useRef<Conversation[]>([]);
  const activeConversationIdRef = useRef<string | null>(null);
  const pendingConvCreationRef = useRef<Promise<Conversation> | null>(null);
  const sessionAttachmentPayloadsRef = useRef(
    new Map<string, AttachmentUploadPayload>()
  );
  const sessionPreviewUrlsRef = useRef(new Map<string, string>());
  const abortControllerRef = useRef<AbortController | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deletedUndoRef = useRef<DeletedConversationUndo | null>(null);

  const commitConversations = useCallback(
    (nextConversations: Conversation[], nextActiveId: string | null) => {
      conversationsRef.current = nextConversations;
      activeConversationIdRef.current = nextActiveId;
      writeActiveSessionConversationId(userId, nextActiveId);
      setConversations(nextConversations);
      setActiveConversationId(nextActiveId);
    },
    [userId]
  );

  const resetClientSessionState = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    if (deletedUndoRef.current) {
      releaseConversationAttachments(
        deletedUndoRef.current.conversation,
        sessionAttachmentPayloadsRef.current
      );
      deletedUndoRef.current = null;
      setDeletedUndo(null);
    }
    for (const conv of conversationsRef.current) {
      releaseConversationAttachments(conv, sessionAttachmentPayloadsRef.current);
    }
    for (const url of sessionPreviewUrlsRef.current.values()) {
      URL.revokeObjectURL(url);
    }
    sessionPreviewUrlsRef.current.clear();
    sessionAttachmentPayloadsRef.current.clear();
    clearAllActiveSessionConversationIds();
    commitConversations([], null);
    setStreamingConversationId(null);
    setFailedSubmission(null);
    setRequestError(null);
    setPendingLocalImportCount(0);
    setLocalImportNotice(null);
    setConversationDocuments([]);
    setSavedDocuments([]);
    setServerConversationCapacity(computeConversationAttachmentCapacity(0, 0));
    setMemories([]);
    setMemoryEnabled(true);
    setLastAutoRouting(null);
    setStatusAnnouncement("");
    void clearTempUploadsApi();
  }, [commitConversations]);

  const applyLoadedProviders = useCallback((providers: AIProviderStatusInfo[]) => {
    setProviderStatuses(providers);
    setHasLoadedProviders(true);
    setSelectedModelsByProvider((prev) => {
      const next = { ...prev };
      for (const provider of providers) {
        const currentModel = next[provider.id];
        const stillValid = provider.models.some((m) => m.id === currentModel);
        if (!stillValid) {
          next[provider.id] = provider.defaultModelId;
        }
      }
      return next;
    });
    setSelectedProvider((current) => {
      const match = providers.find((item) => item.id === current);
      if (current !== "google" && !match?.isConfigured) {
        return DEFAULT_AI_PROVIDER;
      }
      return current;
    });
  }, []);

  const refreshProviders = useCallback(async () => {
    try {
      const providers = await fetchProviderStatusList();
      applyLoadedProviders(providers);
    } catch (error) {
      if (error instanceof AuthenticationRequiredError) {
        redirectToLogin();
        return;
      }
      setHasLoadedProviders(true);
      setRequestError(
        "Unable to check AI provider availability. Please refresh or try again."
      );
    }
  }, [applyLoadedProviders]);

  // Load user-scoped conversations from PostgreSQL and inspect unmigrated localStorage data.
  useEffect(() => {
    let active = true;
    const payloadMap = sessionAttachmentPayloadsRef.current;
    const previewMap = sessionPreviewUrlsRef.current;

    clearOtherUsersActiveSessionConversationIds(userId);
    conversationsRef.current = [];
    activeConversationIdRef.current = null;

    async function loadInitialUserWorkspace() {
      setConversations([]);
      setActiveConversationId(null);
      setFailedSubmission(null);
      setDeletedUndo(null);
      setPendingLocalImportCount(0);
      setLocalImportNotice(null);
      setIsLoadingConversations(true);
      setRequestError(null);

      try {
        const [{ userId: serverUserId, conversations: dbConversations }, providers, memoryState] =
          await Promise.all([
            fetchConversationsApi(),
            fetchProviderStatusList(),
            fetchUserMemoriesApi().catch(() => ({
              memoryEnabled: true,
              memories: [] as UserMemoryItem[],
            })),
          ]);

        if (!active) return;

        if (serverUserId !== userId) {
          clearAllActiveSessionConversationIds();
          if (typeof window !== "undefined") {
            window.location.replace("/");
          }
          return;
        }

        const savedActiveId = readActiveSessionConversationId(userId);
        const isSavedActiveValid =
          savedActiveId !== null &&
          dbConversations.some((item) => item.id === savedActiveId);
        if (savedActiveId && !isSavedActiveValid) {
          writeActiveSessionConversationId(userId, null);
        }
        const resolvedActiveId = isSavedActiveValid ? savedActiveId : null;

        let initialConversations = dbConversations;
        if (resolvedActiveId) {
          try {
            const activeFull = await fetchConversationByIdApi(resolvedActiveId);
            if (!active) return;
            initialConversations = dbConversations.map((item) =>
              item.id === resolvedActiveId ? activeFull : item
            );
          } catch {
            // Fall back cleanly if the previously open conversation fails to load.
          }
        }

        const hydrated = mergeSessionAttachmentPreviews(
          initialConversations,
          previewMap,
          payloadMap
        );
        commitConversations(hydrated, resolvedActiveId);
        applyLoadedProviders(providers);
        setMemoryEnabled(memoryState.memoryEnabled);
        setMemories(memoryState.memories);

        const local = loadStoredConversations();
        if (local.conversations.length > 0) {
          setPendingLocalImportCount(local.conversations.length);
        }
      } catch (error) {
        if (!active) return;
        if (error instanceof AuthenticationRequiredError) {
          redirectToLogin();
          return;
        }
        setHasLoadedProviders(true);
        setRequestError(
          error instanceof Error
            ? error.message
            : "Unable to load your conversations right now."
        );
      } finally {
        if (active) {
          setIsLoadingConversations(false);
        }
      }
    }

    void loadInitialUserWorkspace();

    return () => {
      active = false;
      abortControllerRef.current?.abort();
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
      }
      if (deletedUndoRef.current) {
        releaseConversationAttachments(deletedUndoRef.current.conversation, payloadMap);
      }
      for (const conv of conversationsRef.current) {
        releaseConversationAttachments(conv, payloadMap);
      }
      for (const url of previewMap.values()) {
        URL.revokeObjectURL(url);
      }
      previewMap.clear();
      payloadMap.clear();
    };
  }, [userId, applyLoadedProviders, commitConversations]);

  const activeConversation = useMemo(
    () =>
      conversations.find((item) => item.id === activeConversationId) ?? null,
    [conversations, activeConversationId]
  );

  const messages = useMemo(
    () => activeConversation?.messages ?? [],
    [activeConversation]
  );

  const isLoading =
    streamingConversationId !== null &&
    streamingConversationId === activeConversationId;

  const isAnyStreaming = streamingConversationId !== null;
  const error = requestError;

  const excludedAttachmentNotice = useMemo(() => {
    if (!activeConversation) return null;
    let remainingBudget = MAX_TOTAL_ATTACHMENT_BYTES;
    let hasExcluded = false;

    for (let i = activeConversation.messages.length - 1; i >= 0; i--) {
      const msg = activeConversation.messages[i];
      if (msg.role !== "user" || !msg.attachments?.length) continue;
      for (const att of msg.attachments) {
        if (!isImageAttachment(att.mediaType) && att.documentId) {
          continue;
        }
        if (att.isLocalFileUnavailable || att.size > remainingBudget) {
          hasExcluded = true;
        } else {
          remainingBudget -= att.size;
        }
      }
    }

    if (!hasExcluded) return null;
    return "Earlier image attachments aren't stored in cloud object storage yet and won't be re-sent after a browser refresh.";
  }, [activeConversation]);

  const refreshDocuments = useCallback(
    async (convId?: string | null) => {
      const targetConvId =
        convId !== undefined ? convId : activeConversationIdRef.current;
      setIsLoadingDocuments(true);
      try {
        const docs = await fetchUserDocumentsApi(targetConvId);
        setConversationDocuments(docs.conversationDocuments);
        setSavedDocuments(docs.savedDocuments);
        setServerConversationCapacity(docs.capacity);
      } catch (err) {
        if (err instanceof AuthenticationRequiredError) {
          redirectToLogin();
        }
      } finally {
        setIsLoadingDocuments(false);
      }
    },
    []
  );

  useEffect(() => {
    if (isLoadingConversations) return;
    let active = true;
    fetchUserDocumentsApi(activeConversationId)
      .then((docs) => {
        if (!active) return;
        setConversationDocuments(docs.conversationDocuments);
        setSavedDocuments(docs.savedDocuments);
        setServerConversationCapacity(docs.capacity);
        setIsLoadingDocuments(false);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof AuthenticationRequiredError) {
          redirectToLogin();
        }
        setIsLoadingDocuments(false);
      });
    return () => {
      active = false;
    };
  }, [activeConversationId, isLoadingConversations]);

  const ensureActiveConversation = useCallback(
    async (titleSeed: string): Promise<Conversation> => {
      const existing = conversationsRef.current.find(
        (item) => item.id === activeConversationIdRef.current
      );
      if (existing) return existing;

      if (!pendingConvCreationRef.current) {
        pendingConvCreationRef.current = createConversationApi(
          generateConversationTitle(titleSeed)
        ).then((created) => {
          commitConversations(
            [created, ...conversationsRef.current],
            created.id
          );
          return created;
        });
      }

      try {
        return await pendingConvCreationRef.current;
      } finally {
        pendingConvCreationRef.current = null;
      }
    },
    [commitConversations]
  );

  const uploadAttachmentFile = useCallback(
    async (
      file: File,
      resolvedMimeType: SupportedAttachmentMimeType,
      onProgress?: (percent: number, phase: "uploading" | "indexing") => void
    ): Promise<PendingAttachmentItem> => {
      const currentConvId = activeConversationIdRef.current;

      if (currentConvId) {
        if (serverConversationCapacity.remainingCount <= 0) {
          throw new Error(
            `This conversation has reached Jezzy AI's ${MAX_CONVERSATION_ATTACHMENTS}-attachment limit. Remove existing files or start a new chat.`
          );
        }
        if (file.size > serverConversationCapacity.remainingBytes) {
          throw new Error(
            `Adding "${file.name}" (${formatFileSize(file.size)}) exceeds Jezzy AI's ${formatFileSize(MAX_CONVERSATION_ATTACHMENT_BYTES)} combined conversation limit (${formatFileSize(serverConversationCapacity.remainingBytes)} remaining).`
          );
        }
      }

      const uploaded = await uploadFileSmart({
        file,
        resolvedMimeType,
        conversationId: currentConvId,
        scope: currentConvId ? "conversation" : "draft",
        onProgress,
      });

      const localId = createId();
      if (uploaded.kind === "image") {
        const previewUrl = URL.createObjectURL(file);
        return {
          attachment: {
            id: localId,
            name: uploaded.imageUpload.fileName,
            mediaType: uploaded.imageUpload.mimeType,
            size: uploaded.imageUpload.fileSize,
            imageUploadId: uploaded.imageUpload.imageId,
            previewUrl,
          },
          uploadPayload: {
            id: localId,
            name: uploaded.imageUpload.fileName,
            mediaType: uploaded.imageUpload.mimeType,
            size: uploaded.imageUpload.fileSize,
            imageUploadId: uploaded.imageUpload.imageId,
          },
        };
      }

      if (currentConvId) {
        await refreshDocuments(currentConvId);
      }

      return {
        attachment: {
          id: localId,
          name: uploaded.document.fileName,
          mediaType: uploaded.document.mimeType,
          size: uploaded.document.fileSize,
          documentId: uploaded.document.id,
          documentScope: uploaded.document.scope,
          processingStatus: uploaded.document.status,
        },
        uploadPayload: {
          id: localId,
          name: uploaded.document.fileName,
          mediaType: uploaded.document.mimeType,
          size: uploaded.document.fileSize,
        },
      };
    },
    [
      refreshDocuments,
      serverConversationCapacity.remainingBytes,
      serverConversationCapacity.remainingCount,
    ]
  );

  const cleanupStagedAttachments = useCallback(
    (items: PendingAttachmentItem[]) => {
      if (items.length === 0) return;

      for (const item of items) {
        if (item.attachment.previewUrl) {
          URL.revokeObjectURL(item.attachment.previewUrl);
        }
        if (item.attachment.imageUploadId) {
          void deleteTempImageApi(item.attachment.imageUploadId);
        }
        const docId = item.attachment.documentId;
        if (!docId) continue;

        const isReferencedInSavedMessage = conversationsRef.current.some(
          (conv) =>
            conv.messages.some((msg) =>
              msg.attachments?.some((att) => att.documentId === docId)
            )
        );
        if (!isReferencedInSavedMessage && item.attachment.documentScope !== "saved") {
          const shouldRefreshConv =
            item.attachment.documentScope === "conversation";
          void deleteUserDocumentApi(docId)
            .then(() => {
              if (shouldRefreshConv && activeConversationIdRef.current) {
                void refreshDocuments(activeConversationIdRef.current);
              }
            })
            .catch(() => {});
        }
      }
    },
    [refreshDocuments]
  );

  const uploadSavedKnowledgeDocument = useCallback(
    async (
      file: File,
      resolvedMimeType: SupportedAttachmentMimeType,
      onProgress?: (percent: number, phase: "uploading" | "indexing") => void
    ) => {
      await uploadFileSmart({
        file,
        resolvedMimeType,
        conversationId: null,
        scope: "saved",
        onProgress,
      });
      await refreshDocuments(activeConversationIdRef.current);
    },
    [refreshDocuments]
  );

  const promoteDocumentToSaved = useCallback(
    async (documentId: string) => {
      await updateUserDocumentScopeApi(documentId, "saved");
      await refreshDocuments(activeConversationIdRef.current);
    },
    [refreshDocuments]
  );

  const refreshMemories = useCallback(async () => {
    setIsLoadingMemories(true);
    try {
      const state = await fetchUserMemoriesApi();
      setMemoryEnabled(state.memoryEnabled);
      setMemories(state.memories);
    } catch (err) {
      if (err instanceof AuthenticationRequiredError) {
        redirectToLogin();
      }
    } finally {
      setIsLoadingMemories(false);
    }
  }, []);

  const toggleMemoryEnabled = useCallback(async (enabled: boolean) => {
    const updated = await setUserMemoryEnabledApi(enabled);
    setMemoryEnabled(updated);
  }, []);

  const addMemory = useCallback(
    async (content: string, category: MemoryCategory = "general") => {
      await createUserMemoryApi(content, category);
      await refreshMemories();
    },
    [refreshMemories]
  );

  const editMemory = useCallback(
    async (
      memoryId: string,
      updates: { content?: string; category?: MemoryCategory }
    ) => {
      const updated = await updateUserMemoryApi(memoryId, updates);
      setMemories((prev) =>
        prev.map((item) => (item.id === memoryId ? updated : item))
      );
    },
    []
  );

  const deleteMemory = useCallback(async (memoryId: string) => {
    await deleteUserMemoryApi(memoryId);
    setMemories((prev) => prev.filter((item) => item.id !== memoryId));
  }, []);

  const clearAllMemories = useCallback(async () => {
    await clearAllUserMemoriesApi();
    setMemories([]);
  }, []);

  const removeKnowledgeDocument = useCallback(
    async (documentId: string) => {
      await deleteUserDocumentApi(documentId);
      await refreshDocuments(activeConversationIdRef.current);
    },
    [refreshDocuments]
  );

  const clearError = useCallback(() => {
    setRequestError(null);
    setFailedSubmission(null);
    setLocalImportNotice(null);
  }, []);

  const reportError = useCallback((message: string) => {
    setRequestError(message);
  }, []);

  const activeProviderStatus = useMemo(() => {
    if (selectionMode === "auto") {
      const routed = lastAutoRouting
        ? providerStatuses.find((item) => item.id === lastAutoRouting.providerId)
        : undefined;
      return (
        routed ??
        providerStatuses.find((item) => item.isConfigured) ??
        providerStatuses[0]
      );
    }
    return (
      providerStatuses.find((item) => item.id === selectedProvider) ??
      providerStatuses[0]
    );
  }, [lastAutoRouting, providerStatuses, selectedProvider, selectionMode]);

  const activeProviderLabel =
    selectionMode === "auto"
      ? `Auto (${activeProviderStatus?.label ?? "Smart selection"})`
      : activeProviderStatus?.label ?? "Google Gemini";

  const selectedModel = useMemo(() => {
    if (selectionMode === "auto" && lastAutoRouting) {
      return lastAutoRouting.modelId;
    }
    const candidate = selectedModelsByProvider[selectedProvider];
    if (
      activeProviderStatus?.models.some((model) => model.id === candidate)
    ) {
      return candidate;
    }
    return (
      activeProviderStatus?.defaultModelId ??
      DEFAULT_PROVIDER_STATUSES[0].defaultModelId
    );
  }, [
    activeProviderStatus,
    lastAutoRouting,
    selectedModelsByProvider,
    selectedProvider,
    selectionMode,
  ]);

  const activeModelInfo = useMemo(
    () =>
      activeProviderStatus?.models.find((m) => m.id === selectedModel) ??
      activeProviderStatus?.models[0] ??
      DEFAULT_PROVIDER_STATUSES[0].models[0],
    [activeProviderStatus, selectedModel]
  );

  const conversationCapacity = useMemo(() => {
    if (!activeConversationId) {
      return computeConversationAttachmentCapacity(0, 0);
    }
    return serverConversationCapacity;
  }, [activeConversationId, serverConversationCapacity]);

  const selectProvider = useCallback((providerId: AIProviderId) => {
    setRequestError(null);
    setSelectionMode("manual");
    setLastAutoRouting(null);
    setSelectedProvider(providerId);
  }, []);

  const selectModel = useCallback(
    (modelId: string) => {
      setRequestError(null);
      setSelectionMode("manual");
      setLastAutoRouting(null);
      setSelectedModelsByProvider((prev) => ({
        ...prev,
        [selectedProvider]: modelId,
      }));
    },
    [selectedProvider]
  );

  const selectAutoMode = useCallback(() => {
    setRequestError(null);
    setSelectionMode("auto");
  }, []);

  const stopGenerating = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStreamingConversationId(null);
    setStatusAnnouncement("Response stopped.");
  }, []);

  const startNewChat = useCallback(() => {
    setRequestError(null);
    setFailedSubmission(null);
    setLastAutoRouting(null);
    commitConversations(conversationsRef.current, null);
  }, [commitConversations]);

  const selectConversation = useCallback(
    async (conversationId: string) => {
      setRequestError(null);
      setLastAutoRouting(null);
      const target = conversationsRef.current.find(
        (item) => item.id === conversationId
      );
      if (!target) {
        commitConversations(conversationsRef.current, null);
        return;
      }

      commitConversations(conversationsRef.current, conversationId);

      if (target.hasLoadedMessages) {
        return;
      }

      try {
        const fullConversation = await fetchConversationByIdApi(conversationId);
        const hydrated = mergeSessionAttachmentPreviews(
          [fullConversation],
          sessionPreviewUrlsRef.current,
          sessionAttachmentPayloadsRef.current
        )[0];

        const updatedList = conversationsRef.current.map((item) =>
          item.id === conversationId ? hydrated : item
        );
        commitConversations(updatedList, activeConversationIdRef.current);
      } catch (err) {
        if (err instanceof AuthenticationRequiredError) {
          redirectToLogin();
          return;
        }
        setRequestError(
          err instanceof Error
            ? err.message
            : "Unable to load messages for this conversation."
        );
      }
    },
    [commitConversations]
  );

  const dismissLocalImport = useCallback(() => {
    setPendingLocalImportCount(0);
  }, []);

  const importLocalConversations = useCallback(async () => {
    if (isImportingLocal) return;
    const local = loadStoredConversations();
    if (local.conversations.length === 0) {
      setPendingLocalImportCount(0);
      return;
    }

    setIsImportingLocal(true);
    setRequestError(null);
    setLocalImportNotice(null);

    try {
      const result = await importLocalConversationsApi(
        local.conversations.map((conv) => ({
          sourceId: conv.id,
          title: conv.title,
          createdAt: conv.createdAt,
          updatedAt: conv.updatedAt,
          messages: conv.messages.map((msg) => ({
            role: msg.role,
            content: msg.content,
            createdAt: msg.createdAt,
            attachments: mapAttachmentsToMetadata(msg.attachments),
          })),
        }))
      );

      // Clear localStorage ONLY after server confirmation returns verified database records.
      clearStoredConversations();
      setPendingLocalImportCount(0);

      const hydrated = mergeSessionAttachmentPreviews(
        result.conversations,
        sessionPreviewUrlsRef.current,
        sessionAttachmentPayloadsRef.current
      );
      const nextActive =
        activeConversationIdRef.current ?? hydrated[0]?.id ?? null;
      commitConversations(hydrated, nextActive);

      if (result.importedCount > 0) {
        setLocalImportNotice(
          `Imported ${result.importedCount} conversation${result.importedCount === 1 ? "" : "s"} to your account.`
        );
      } else {
        setLocalImportNotice(
          "Those browser conversations were already imported to your account."
        );
      }
    } catch (err) {
      if (err instanceof AuthenticationRequiredError) {
        redirectToLogin();
        return;
      }
      setRequestError(
        err instanceof Error
          ? err.message
          : "Could not import local conversations. Your browser data was kept safely."
      );
    } finally {
      setIsImportingLocal(false);
    }
  }, [isImportingLocal, commitConversations]);

  const dismissDeleteUndo = useCallback(() => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    if (deletedUndoRef.current) {
      releaseConversationAttachments(
        deletedUndoRef.current.conversation,
        sessionAttachmentPayloadsRef.current
      );
      deletedUndoRef.current = null;
    }
    setDeletedUndo(null);
  }, []);

  const undoDeleteConversation = useCallback(async () => {
    const pendingUndo = deletedUndoRef.current;
    if (!pendingUndo) return;

    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    deletedUndoRef.current = null;
    setDeletedUndo(null);

    try {
      if (pendingUndo.conversation.messages.length > 0) {
        const result = await importLocalConversationsApi([
          {
            title: pendingUndo.conversation.title,
            createdAt: pendingUndo.conversation.createdAt,
            updatedAt: pendingUndo.conversation.updatedAt,
            messages: pendingUndo.conversation.messages.map((msg) => ({
              role: msg.role,
              content: msg.content,
              createdAt: msg.createdAt,
              attachments: mapAttachmentsToMetadata(msg.attachments),
            })),
          },
        ]);
        const hydrated = mergeSessionAttachmentPreviews(
          result.conversations,
          sessionPreviewUrlsRef.current,
          sessionAttachmentPayloadsRef.current
        );
        commitConversations(hydrated, hydrated[0]?.id ?? null);
      } else {
        const created = await createConversationApi(
          pendingUndo.conversation.title
        );
        const updated = [created, ...conversationsRef.current];
        commitConversations(updated, created.id);
      }
    } catch (err) {
      if (err instanceof AuthenticationRequiredError) {
        redirectToLogin();
        return;
      }
      setRequestError(
        err instanceof Error
          ? err.message
          : "Could not restore the deleted conversation."
      );
    }
  }, [commitConversations]);

  const deleteConversation = useCallback(
    async (conversationId: string) => {
      const target = conversationsRef.current.find(
        (item) => item.id === conversationId
      );
      if (!target) return;

      if (conversationId === streamingConversationId) {
        abortControllerRef.current?.abort();
        abortControllerRef.current = null;
        setStreamingConversationId(null);
      }

      const previousList = conversationsRef.current;
      const previousActiveId = activeConversationIdRef.current;
      const remaining = previousList.filter((item) => item.id !== conversationId);
      const nextActiveId =
        previousActiveId === conversationId
          ? (remaining[0]?.id ?? null)
          : previousActiveId;

      commitConversations(remaining, nextActiveId);

      try {
        await deleteConversationApi(conversationId);
      } catch (err) {
        commitConversations(previousList, previousActiveId);
        if (err instanceof AuthenticationRequiredError) {
          redirectToLogin();
          return;
        }
        setRequestError(
          err instanceof Error
            ? err.message
            : "Could not delete conversation. Please try again."
        );
        return;
      }

      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      if (deletedUndoRef.current) {
        releaseConversationAttachments(
          deletedUndoRef.current.conversation,
          sessionAttachmentPayloadsRef.current
        );
      }

      if (target.hasLoadedMessages || (target.messageCount ?? 0) === 0) {
        const undoEntry: DeletedConversationUndo = {
          conversation: target,
          previousActiveId,
        };
        deletedUndoRef.current = undoEntry;
        setDeletedUndo(undoEntry);

        undoTimerRef.current = setTimeout(() => {
          releaseConversationAttachments(
            deletedUndoRef.current?.conversation,
            sessionAttachmentPayloadsRef.current
          );
          deletedUndoRef.current = null;
          undoTimerRef.current = null;
          setDeletedUndo(null);
        }, 6000);
      } else {
        deletedUndoRef.current = null;
        setDeletedUndo(null);
      }
    },
    [streamingConversationId, commitConversations]
  );

  const clearAllConversations = useCallback(async () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStreamingConversationId(null);
    setFailedSubmission(null);
    setRequestError(null);

    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    if (deletedUndoRef.current) {
      releaseConversationAttachments(
        deletedUndoRef.current.conversation,
        sessionAttachmentPayloadsRef.current
      );
      deletedUndoRef.current = null;
      setDeletedUndo(null);
    }

    try {
      await clearAllConversationsApi();
      for (const conv of conversationsRef.current) {
        releaseConversationAttachments(
          conv,
          sessionAttachmentPayloadsRef.current
        );
      }
      for (const url of sessionPreviewUrlsRef.current.values()) {
        URL.revokeObjectURL(url);
      }
      sessionPreviewUrlsRef.current.clear();
      sessionAttachmentPayloadsRef.current.clear();
      commitConversations([], null);
    } catch (err) {
      if (err instanceof AuthenticationRequiredError) {
        redirectToLogin();
        return;
      }
      setRequestError(
        err instanceof Error
          ? err.message
          : "Could not clear your conversations right now."
      );
    }
  }, [commitConversations]);

  const executeStream = useCallback(
    async (
      targetConversationId: string,
      userMessageId: string,
      content: string,
      pendingAttachments: PendingAttachmentItem[],
      conversationMessages: ChatMessage[]
    ) => {
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setStreamingConversationId(targetConversationId);
      setStatusAnnouncement("Jezzy AI is thinking.");

      const draftAssistantId = `draft-${createId()}`;
      let hasInsertedDraft = false;
      let savedAssistantToDb = false;
      let streamCitations: RagSourceCitation[] = [];
      let streamWebSources: WebSourceCitation[] = [];
      let streamGeneratedFiles: GeneratedFileArtifact[] = [];

      try {
        const { requestMessages } = buildRequestMessages(
          conversationMessages,
          sessionAttachmentPayloadsRef.current,
          activeProviderLabel,
          activeModelInfo
        );

        const { fullText, citations, webSources, generatedFiles } =
          await streamChatResponse({
            providerId: selectedProvider,
            modelId: selectedModel,
            selectionMode,
            conversationId: targetConversationId,
            messages: requestMessages,
            signal: controller.signal,
            onModelRouting: (routing) => {
              setLastAutoRouting(routing);
            },
            onMemoriesSaved: () => {
              void refreshMemories();
            },
            onDocumentsLearned: () => {
              void refreshDocuments(targetConversationId);
            },
            onCitations: (nextCitations) => {
              streamCitations = nextCitations;
              if (!hasInsertedDraft) return;
              const withCitations = conversationsRef.current.map((item) =>
                item.id === targetConversationId
                  ? {
                      ...item,
                      messages: item.messages.map((msg) =>
                        msg.id === draftAssistantId
                          ? { ...msg, citations: nextCitations }
                          : msg
                      ),
                    }
                  : item
              );
              commitConversations(
                withCitations,
                activeConversationIdRef.current
              );
            },
            onWebSources: (nextWebSources) => {
              streamWebSources = nextWebSources;
              if (!hasInsertedDraft) return;
              const withWebSources = conversationsRef.current.map((item) =>
                item.id === targetConversationId
                  ? {
                      ...item,
                      messages: item.messages.map((msg) =>
                        msg.id === draftAssistantId
                          ? { ...msg, webSources: nextWebSources }
                          : msg
                      ),
                    }
                  : item
              );
              commitConversations(
                withWebSources,
                activeConversationIdRef.current
              );
            },
            onGeneratedFiles: (nextFiles) => {
              streamGeneratedFiles = nextFiles;
              if (!hasInsertedDraft) return;
              const withFiles = conversationsRef.current.map((item) =>
                item.id === targetConversationId
                  ? {
                      ...item,
                      messages: item.messages.map((msg) =>
                        msg.id === draftAssistantId
                          ? { ...msg, generatedFiles: nextFiles }
                          : msg
                      ),
                    }
                  : item
              );
              commitConversations(withFiles, activeConversationIdRef.current);
            },
            onTextDelta: (delta) => {
              const deltaTimestamp = Date.now();
              const updated = conversationsRef.current
                .map((item) => {
                  if (item.id !== targetConversationId) return item;

                  if (!hasInsertedDraft) {
                    hasInsertedDraft = true;
                    return {
                      ...item,
                      messages: [
                        ...item.messages,
                        {
                          id: draftAssistantId,
                          role: "assistant" as const,
                          content: delta,
                          ...(streamCitations.length > 0
                            ? { citations: streamCitations }
                            : {}),
                          ...(streamWebSources.length > 0
                            ? { webSources: streamWebSources }
                            : {}),
                          ...(streamGeneratedFiles.length > 0
                            ? { generatedFiles: streamGeneratedFiles }
                            : {}),
                          createdAt: deltaTimestamp,
                        },
                      ],
                      updatedAt: deltaTimestamp,
                    };
                  }

                  return {
                    ...item,
                    messages: item.messages.map((msg) =>
                      msg.id === draftAssistantId
                        ? { ...msg, content: msg.content + delta }
                        : msg
                    ),
                    updatedAt: deltaTimestamp,
                  };
                })
                .sort((a, b) => b.updatedAt - a.updatedAt);

              commitConversations(updated, activeConversationIdRef.current);
            },
          });

        // Persist completed assistant message cleanly once (preventing duplicates or incomplete saves).
        if (!savedAssistantToDb) {
          savedAssistantToDb = true;
          const savedReply = await saveConversationMessageApi(
            targetConversationId,
            {
              role: "assistant",
              content: fullText,
              ...(citations.length > 0 ? { citations } : {}),
              ...(webSources.length > 0 ? { webSources } : {}),
              ...(generatedFiles.length > 0 ? { generatedFiles } : {}),
            }
          );

          const finalized = conversationsRef.current
            .map((item) => {
              if (item.id !== targetConversationId) return item;
              return {
                ...item,
                title: savedReply.title,
                updatedAt: savedReply.updatedAt,
                messages: hasInsertedDraft
                  ? item.messages.map((msg) =>
                      msg.id === draftAssistantId ? savedReply.message : msg
                    )
                  : [...item.messages, savedReply.message],
              };
            })
            .sort((a, b) => b.updatedAt - a.updatedAt);

          commitConversations(finalized, activeConversationIdRef.current);
        }

        setFailedSubmission(null);
        setStatusAnnouncement("Jezzy AI finished responding.");
      } catch (err) {
        // Remove incomplete draft assistant bubble so partial outputs are never left behind.
        if (hasInsertedDraft) {
          const cleaned = conversationsRef.current.map((item) =>
            item.id === targetConversationId
              ? {
                  ...item,
                  messages: item.messages.filter(
                    (msg) => msg.id !== draftAssistantId
                  ),
                }
              : item
          );
          commitConversations(cleaned, activeConversationIdRef.current);
        }

        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (err instanceof AuthenticationRequiredError) {
          setStatusAnnouncement("Authentication required.");
          setRequestError(err.message);
          redirectToLogin();
          return;
        }
        setStatusAnnouncement("Response failed.");
        setFailedSubmission({
          conversationId: targetConversationId,
          userMessageId,
          content,
          pendingAttachments,
        });
        setRequestError(
          err instanceof Error
            ? err.message
            : "Something went wrong while generating a response. Please try again."
        );
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setStreamingConversationId(null);
        }
      }
    },
    [
      selectedProvider,
      selectedModel,
      selectionMode,
      activeProviderLabel,
      activeModelInfo,
      commitConversations,
      refreshMemories,
      refreshDocuments,
    ]
  );

  const sendMessage = useCallback(
    async (
      rawContent: string,
      pendingAttachments: PendingAttachmentItem[] = []
    ) => {
      const content = rawContent.trim();
      if ((!content && pendingAttachments.length === 0) || isAnyStreaming) {
        return;
      }

      setRequestError(null);
      setFailedSubmission(null);
      setLocalImportNotice(null);

      try {
        const titleSeed =
          content || pendingAttachments[0]?.attachment.name || "New Chat";
        const generatedTitle = generateConversationTitle(titleSeed);

        let targetConversation = conversationsRef.current.find(
          (item) => item.id === activeConversationIdRef.current
        );

        if (!targetConversation) {
          targetConversation = await ensureActiveConversation(titleSeed);
        }

        const savedUser = await saveConversationMessageApi(
          targetConversation.id,
          {
            role: "user",
            content,
            titleIfFirst: generatedTitle,
            attachments: pendingAttachments.map((item) => ({
              fileName: item.attachment.name,
              mimeType: item.attachment.mediaType,
              fileSize: item.attachment.size,
              ...(item.attachment.documentId
                ? { documentId: item.attachment.documentId }
                : {}),
              ...(item.uploadPayload.imageUploadId
                ? { imageUploadId: item.uploadPayload.imageUploadId }
                : {}),
            })),
          }
        );

        // Bind client-side attachment payloads and preview URLs to server-issued attachment IDs.
        const hydratedAttachments: ChatAttachment[] = (
          savedUser.message.attachments ?? []
        ).map((serverAtt, idx) => {
          const localItem = pendingAttachments[idx];
          if (localItem) {
            sessionAttachmentPayloadsRef.current.set(serverAtt.id, {
              ...localItem.uploadPayload,
              id: serverAtt.id,
            });
            if (localItem.attachment.previewUrl) {
              sessionPreviewUrlsRef.current.set(
                serverAtt.id,
                localItem.attachment.previewUrl
              );
            }
            return {
              ...serverAtt,
              previewUrl: localItem.attachment.previewUrl,
              isLocalFileUnavailable: false,
            };
          }
          return serverAtt;
        });

        const persistedUserMessage: ChatMessage = {
          ...savedUser.message,
          ...(hydratedAttachments.length > 0
            ? { attachments: hydratedAttachments }
            : {}),
        };

        const currentTarget =
          conversationsRef.current.find(
            (c) => c.id === targetConversation!.id
          ) ?? targetConversation;
        const nextMessages = [...currentTarget.messages, persistedUserMessage];

        const nextConversations = conversationsRef.current
          .map((item) =>
            item.id === targetConversation!.id
              ? {
                  ...item,
                  title: savedUser.title,
                  updatedAt: savedUser.updatedAt,
                  messages: nextMessages,
                }
              : item
          )
          .sort((a, b) => b.updatedAt - a.updatedAt);

        commitConversations(nextConversations, targetConversation.id);
        if (pendingAttachments.length > 0) {
          void refreshDocuments(targetConversation.id);
        }

        await executeStream(
          targetConversation.id,
          persistedUserMessage.id,
          content,
          pendingAttachments,
          nextMessages
        );
      } catch (err) {
        if (err instanceof AuthenticationRequiredError) {
          redirectToLogin();
          return;
        }
        setRequestError(
          err instanceof Error
            ? err.message
            : "Could not save your message. Please try again."
        );
      }
    },
    [
      executeStream,
      isAnyStreaming,
      commitConversations,
      ensureActiveConversation,
      refreshDocuments,
    ]
  );

  const retryFailedSubmission = useCallback(async () => {
    if (!failedSubmission || isAnyStreaming) return;
    const targetConv = conversationsRef.current.find(
      (item) => item.id === failedSubmission.conversationId
    );
    if (!targetConv) {
      setFailedSubmission(null);
      return;
    }

    setRequestError(null);
    const failed = failedSubmission;
    setFailedSubmission(null);
    await executeStream(
      failed.conversationId,
      failed.userMessageId,
      failed.content,
      failed.pendingAttachments,
      targetConv.messages
    );
  }, [executeStream, failedSubmission, isAnyStreaming]);

  const restoreFailedSubmissionToDraft = useCallback((): {
    content: string;
    pendingAttachments: PendingAttachmentItem[];
  } | null => {
    if (!failedSubmission) return null;
    const failed = failedSubmission;
    setFailedSubmission(null);
    setRequestError(null);

    const targetConv = conversationsRef.current.find(
      (item) => item.id === failed.conversationId
    );
    const shouldDeleteConv =
      targetConv &&
      targetConv.messages.length === 1 &&
      targetConv.messages[0]?.id === failed.userMessageId;

    if (shouldDeleteConv) {
      const docIdsToPreserve = failed.pendingAttachments
        .map((item) => item.attachment.documentId)
        .filter((id): id is string => Boolean(id));
      void (async () => {
        if (docIdsToPreserve.length > 0) {
          await Promise.all(
            docIdsToPreserve.map((docId) =>
              updateUserDocumentScopeApi(docId, "draft").catch(() => {})
            )
          );
        }
        await deleteConversationApi(failed.conversationId).catch(() => {});
      })();
    } else {
      void truncateFromMessageApi(
        failed.conversationId,
        failed.userMessageId
      ).catch(() => {});
    }

    const nextConversations = conversationsRef.current
      .map((item) => {
        if (item.id !== failed.conversationId) return item;
        return {
          ...item,
          messages: item.messages.filter(
            (msg) => msg.id !== failed.userMessageId
          ),
        };
      })
      .filter((item) => item.messages.length > 0);

    const nextActiveId = nextConversations.some(
      (item) => item.id === activeConversationIdRef.current
    )
      ? activeConversationIdRef.current
      : (nextConversations[0]?.id ?? null);

    commitConversations(nextConversations, nextActiveId);

    const restoredAttachments: PendingAttachmentItem[] = shouldDeleteConv
      ? failed.pendingAttachments.map((item) =>
          item.attachment.documentId
            ? {
                ...item,
                attachment: {
                  ...item.attachment,
                  documentScope: "draft",
                },
              }
            : item
        )
      : failed.pendingAttachments;

    return {
      content: failed.content,
      pendingAttachments: restoredAttachments,
    };
  }, [failedSubmission, commitConversations]);

  const editUserMessage = useCallback(
    async (messageId: string, rawNewContent: string) => {
      if (isAnyStreaming) return;

      const content = rawNewContent.trim();
      if (content.length > MAX_MESSAGE_LENGTH) {
        setRequestError(
          `Your edited message is ${content.length.toLocaleString()} characters. Please keep messages under ${MAX_MESSAGE_LENGTH.toLocaleString()} characters.`
        );
        return;
      }

      const targetConv = conversationsRef.current.find(
        (item) => item.id === activeConversationIdRef.current
      );
      if (!targetConv) return;

      const msgIndex = targetConv.messages.findIndex(
        (msg) => msg.id === messageId
      );
      if (msgIndex === -1) return;

      const targetMsg = targetConv.messages[msgIndex];
      if (targetMsg.role !== "user") return;
      if (!content && !targetMsg.attachments?.length) {
        setRequestError("Edited message cannot be empty.");
        return;
      }

      setRequestError(null);
      setFailedSubmission(null);

      try {
        const discardedMessages = targetConv.messages.slice(msgIndex + 1);
        releaseMessagesAttachments(
          discardedMessages,
          sessionAttachmentPayloadsRef.current
        );

        const updatedFromDb = await editConversationMessageApi(
          targetConv.id,
          messageId,
          content
        );
        const [hydrated] = mergeSessionAttachmentPreviews(
          [updatedFromDb],
          sessionPreviewUrlsRef.current,
          sessionAttachmentPayloadsRef.current
        );

        const nextConversations = conversationsRef.current
          .map((item) => (item.id === targetConv.id ? hydrated : item))
          .sort((a, b) => b.updatedAt - a.updatedAt);

        commitConversations(nextConversations, targetConv.id);

        await executeStream(
          targetConv.id,
          messageId,
          content,
          [],
          hydrated.messages
        );
      } catch (err) {
        if (err instanceof AuthenticationRequiredError) {
          redirectToLogin();
          return;
        }
        setRequestError(
          err instanceof Error
            ? err.message
            : "Could not save your edited message."
        );
      }
    },
    [executeStream, isAnyStreaming, commitConversations]
  );

  const regenerateAssistantMessage = useCallback(
    async (assistantMessageId: string) => {
      if (isAnyStreaming) return;

      const targetConv = conversationsRef.current.find(
        (item) => item.id === activeConversationIdRef.current
      );
      if (!targetConv) return;

      const msgIndex = targetConv.messages.findIndex(
        (msg) => msg.id === assistantMessageId
      );
      if (msgIndex === -1 || targetConv.messages[msgIndex].role !== "assistant") {
        return;
      }

      let precedingUserIndex = msgIndex - 1;
      while (
        precedingUserIndex >= 0 &&
        targetConv.messages[precedingUserIndex].role !== "user"
      ) {
        precedingUserIndex -= 1;
      }
      if (precedingUserIndex < 0) return;

      const precedingUserMsg = targetConv.messages[precedingUserIndex];
      setRequestError(null);
      setFailedSubmission(null);

      try {
        const discardedMessages = targetConv.messages.slice(msgIndex);
        releaseMessagesAttachments(
          discardedMessages,
          sessionAttachmentPayloadsRef.current
        );

        const truncated = await truncateFromMessageApi(
          targetConv.id,
          assistantMessageId
        );
        const [hydrated] = mergeSessionAttachmentPreviews(
          [truncated.conversation],
          sessionPreviewUrlsRef.current,
          sessionAttachmentPayloadsRef.current
        );

        const nextConversations = conversationsRef.current
          .map((item) => (item.id === targetConv.id ? hydrated : item))
          .sort((a, b) => b.updatedAt - a.updatedAt);

        commitConversations(nextConversations, targetConv.id);

        await executeStream(
          targetConv.id,
          precedingUserMsg.id,
          precedingUserMsg.content,
          [],
          hydrated.messages
        );
      } catch (err) {
        if (err instanceof AuthenticationRequiredError) {
          redirectToLogin();
          return;
        }
        setRequestError(
          err instanceof Error
            ? err.message
            : "Could not regenerate the response right now."
        );
      }
    },
    [executeStream, isAnyStreaming, commitConversations]
  );

  const renameConversation = useCallback(
    async (conversationId: string, rawTitle: string) => {
      const nextTitle = rawTitle.replace(/\s+/g, " ").trim();
      if (!nextTitle) {
        setRequestError("Conversation title cannot be empty.");
        return;
      }

      const previous = conversationsRef.current;
      const optimistic = previous
        .map((item) =>
          item.id === conversationId ? { ...item, title: nextTitle } : item
        );
      commitConversations(optimistic, activeConversationIdRef.current);

      try {
        const updated = await renameConversationApi(conversationId, nextTitle);
        const synced = conversationsRef.current.map((item) =>
          item.id === conversationId
            ? { ...item, title: updated.title, updatedAt: updated.updatedAt }
            : item
        );
        commitConversations(synced, activeConversationIdRef.current);
      } catch (err) {
        commitConversations(previous, activeConversationIdRef.current);
        if (err instanceof AuthenticationRequiredError) {
          redirectToLogin();
          return;
        }
        setRequestError(
          err instanceof Error
            ? err.message
            : "Could not rename conversation right now."
        );
      }
    },
    [commitConversations]
  );

  return {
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
    refreshMemories,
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
    refreshDocuments,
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
  };
}
