import { SUPPORTED_ATTACHMENT_MIME_TYPES } from "@/lib/attachments";
import type {
  ChatAttachment,
  ChatHistoryGroup,
  ChatMessage,
  Conversation,
} from "@/types/chat";

const STORAGE_KEY = "jezzy-ai:conversations:v1";
const ACTIVE_ID_STORAGE_KEY = "jezzy-ai:active-conversation:v1";
const MAX_TITLE_LENGTH = 42;

export function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Generates a concise sidebar title from the user's first message or attachment.
 */
export function generateConversationTitle(message: string): string {
  const normalized = message.replace(/\s+/g, " ").trim();
  if (!normalized) return "New Chat";
  if (normalized.length <= MAX_TITLE_LENGTH) return normalized;
  return `${normalized.slice(0, MAX_TITLE_LENGTH - 3).trimEnd()}...`;
}

/**
 * Groups conversations by relative local calendar day for the sidebar.
 */
export function getHistoryGroup(
  timestamp: number,
  now: number = Date.now()
): ChatHistoryGroup {
  const target = new Date(timestamp);
  const current = new Date(now);

  const startOfToday = new Date(
    current.getFullYear(),
    current.getMonth(),
    current.getDate()
  ).getTime();
  const startOfTarget = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate()
  ).getTime();

  const diffDays = Math.round((startOfToday - startOfTarget) / 86_400_000);

  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays <= 7) return "Previous 7 Days";
  return "Older";
}

export function formatMessageTime(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function isValidAttachment(value: unknown): value is ChatAttachment {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ChatAttachment>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.name === "string" &&
    typeof candidate.mediaType === "string" &&
    SUPPORTED_ATTACHMENT_MIME_TYPES.includes(candidate.mediaType) &&
    typeof candidate.size === "number"
  );
}

function isValidMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ChatMessage>;
  return (
    typeof candidate.id === "string" &&
    (candidate.role === "user" || candidate.role === "assistant") &&
    typeof candidate.content === "string" &&
    typeof candidate.createdAt === "number" &&
    (candidate.attachments === undefined ||
      (Array.isArray(candidate.attachments) &&
        candidate.attachments.every(isValidAttachment)))
  );
}

function isValidConversation(value: unknown): value is Conversation {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<Conversation>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.title === "string" &&
    Array.isArray(candidate.messages) &&
    candidate.messages.every(isValidMessage) &&
    typeof candidate.createdAt === "number" &&
    typeof candidate.updatedAt === "number"
  );
}

function sanitizeConversationForStorage(
  conversation: Conversation
): Conversation {
  return {
    ...conversation,
    messages: conversation.messages.map((message) => {
      if (!message.attachments?.length) return message;
      return {
        ...message,
        // Never persist binary previews/blob URLs in localStorage; mark as unavailable after refresh.
        attachments: message.attachments.map((att) => ({
          id: att.id,
          name: att.name,
          mediaType: att.mediaType,
          size: att.size,
          isLocalFileUnavailable: true,
        })),
      };
    }),
  };
}

export function loadStoredConversations(): {
  conversations: Conversation[];
  activeConversationId: string | null;
  error: string | null;
} {
  if (typeof window === "undefined") {
    return { conversations: [], activeConversationId: null, error: null };
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    const conversations = Array.isArray(parsed)
      ? parsed
          .filter(isValidConversation)
          .map((conv) => ({
            ...conv,
            messages: conv.messages.map((msg) =>
              msg.attachments?.length
                ? {
                    ...msg,
                    attachments: msg.attachments.map((att) => ({
                      ...att,
                      previewUrl: undefined,
                      isLocalFileUnavailable: true,
                    })),
                  }
                : msg
            ),
          }))
          .sort((a, b) => b.updatedAt - a.updatedAt)
      : [];

    const storedActiveId = window.localStorage.getItem(ACTIVE_ID_STORAGE_KEY);
    const activeConversationId =
      storedActiveId && conversations.some((c) => c.id === storedActiveId)
        ? storedActiveId
        : null;

    return { conversations, activeConversationId, error: null };
  } catch {
    return {
      conversations: [],
      activeConversationId: null,
      error: "Could not read saved conversations from browser storage.",
    };
  }
}

export function saveStoredConversations(
  conversations: Conversation[],
  activeConversationId: string | null
): string | null {
  if (typeof window === "undefined") return null;

  try {
    const serialized = conversations.map(sanitizeConversationForStorage);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(serialized));
    if (activeConversationId) {
      window.localStorage.setItem(ACTIVE_ID_STORAGE_KEY, activeConversationId);
    } else {
      window.localStorage.removeItem(ACTIVE_ID_STORAGE_KEY);
    }
    return null;
  } catch {
    return "Could not save your conversation to browser storage.";
  }
}

export function clearStoredConversations(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(ACTIVE_ID_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors gracefully.
  }
}
