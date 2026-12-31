"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Check,
  LogOut,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import type { AuthenticatedUser } from "@/lib/auth-session";
import { getHistoryGroup } from "@/lib/chat-utils";
import { fetchConversationsApi } from "@/lib/conversations-client";
import { cn } from "@/lib/utils";
import type { ChatHistoryGroup, Conversation } from "@/types/chat";

interface SidebarProps {
  user: AuthenticatedUser;
  isSigningOut?: boolean;
  isLoadingConversations?: boolean;
  onSignOut: () => void;
  onOpenAccountSettings: () => void;
  conversations: Conversation[];
  activeConversationId: string | null;
  streamingConversationId: string | null;
  onSelectChat: (chatId: string) => void;
  onRenameChat: (chatId: string, newTitle: string) => void;
  onDeleteChat: (chatId: string) => void;
  onClearAllChats: () => void;
  onNewChat: () => void;
  className?: string;
}

function getSafeAvatarUrl(url: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function getUserInitials(name: string, email: string): string {
  const source = name.trim() || email.trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase() || "JA";
}

const HISTORY_GROUPS: ChatHistoryGroup[] = [
  "Today",
  "Yesterday",
  "Previous 7 Days",
  "Older",
];

function findMatchingSnippet(
  conversation: Conversation,
  normalizedQuery: string
): string | null {
  if (conversation.title.toLowerCase().includes(normalizedQuery)) {
    return null;
  }

  if (conversation.searchSnippet) {
    return conversation.searchSnippet;
  }

  for (const message of conversation.messages) {
    const idx = message.content.toLowerCase().indexOf(normalizedQuery);
    if (idx !== -1) {
      const start = Math.max(0, idx - 18);
      const end = Math.min(message.content.length, idx + 42);
      const snippet = message.content.slice(start, end).replace(/\s+/g, " ").trim();
      return `${start > 0 ? "..." : ""}${snippet}${end < message.content.length ? "..." : ""}`;
    }
  }

  return null;
}

export function Sidebar({
  user,
  isSigningOut = false,
  isLoadingConversations = false,
  onSignOut,
  onOpenAccountSettings,
  conversations,
  activeConversationId,
  streamingConversationId,
  onSelectChat,
  onRenameChat,
  onDeleteChat,
  onClearAllChats,
  onNewChat,
  className,
}: SidebarProps) {
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [serverSearchState, setServerSearchState] = useState<{
    query: string;
    items: Conversation[];
  } | null>(null);
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const safeAvatarUrl = getSafeAvatarUrl(user.image);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetchConversationsApi(trimmed);
        if (!cancelled) {
          setServerSearchState({ query: trimmed, items: res.conversations });
        }
      } catch {
        if (!cancelled) {
          setServerSearchState(null);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  const serverSearchResults =
    serverSearchState && serverSearchState.query === searchQuery.trim()
      ? serverSearchState.items
      : null;

  const filteredConversations = useMemo(() => {
    if (!normalizedQuery) return conversations;
    const localMatches = conversations.filter((item) => {
      if (item.title.toLowerCase().includes(normalizedQuery)) return true;
      return item.messages.some(
        (msg) =>
          msg.content.toLowerCase().includes(normalizedQuery) ||
          msg.attachments?.some((att) =>
            att.name.toLowerCase().includes(normalizedQuery)
          )
      );
    });

    if (!serverSearchResults) return localMatches;

    const merged = new Map<string, Conversation>();
    for (const item of localMatches) {
      merged.set(item.id, item);
    }
    for (const remote of serverSearchResults) {
      const existing = merged.get(remote.id);
      if (existing) {
        merged.set(remote.id, {
          ...existing,
          searchSnippet: existing.searchSnippet ?? remote.searchSnippet,
        });
      } else {
        merged.set(remote.id, remote);
      }
    }
    return Array.from(merged.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }, [conversations, normalizedQuery, serverSearchResults]);

  return (
    <aside
      aria-label="Chat navigation"
      className={cn(
        "flex h-full w-full flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100",
        className
      )}
    >
      {/* Top brand bar */}
      <div className="flex h-14 shrink-0 items-center justify-between px-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex size-7 items-center justify-center rounded-md bg-blue-600 text-white">
            <Sparkles className="size-3.5" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white">
            Jezzy AI
          </span>
        </div>
      </div>

      {/* New Chat & Search */}
      <div className="space-y-2 px-3 pt-0.5 pb-3">
        <Button
          type="button"
          onClick={onNewChat}
          className="h-9 w-full justify-start gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 shadow-none transition-colors hover:border-slate-300 hover:bg-slate-100 md:h-8 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-slate-700 dark:hover:bg-slate-800"
        >
          <Plus className="size-3.5 text-blue-600 dark:text-blue-400" />
          New chat
        </Button>

        <div className="relative flex items-center">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 size-3.5 text-slate-400"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search conversations..."
            aria-label="Search conversations"
            className="h-9 w-full rounded-lg border border-slate-200 bg-white pr-8 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 focus:outline-transparent md:h-8 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-100 dark:placeholder:text-slate-400 dark:focus:ring-blue-500/25"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              className="absolute right-1 flex size-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-transparent md:size-6 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 dark:focus-visible:ring-blue-400"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Conversation history list */}
      <nav
        aria-label="Recent conversations"
        className="flex-1 overflow-y-auto px-2 py-1"
      >
        {isLoadingConversations && conversations.length === 0 ? (
          <div className="space-y-2 px-2.5 py-3">
            <div className="h-8 animate-pulse rounded-lg bg-slate-200/80 dark:bg-slate-900" />
            <div className="h-8 animate-pulse rounded-lg bg-slate-200/60 dark:bg-slate-900/70" />
            <div className="h-8 animate-pulse rounded-lg bg-slate-200/40 dark:bg-slate-900/50" />
          </div>
        ) : conversations.length === 0 ? (
          <p className="px-2.5 py-4 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            No conversations yet. Start a new chat to begin.
          </p>
        ) : filteredConversations.length === 0 ? (
          <div className="px-2.5 py-4 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            <p>No conversations match &ldquo;{searchQuery.trim()}&rdquo;.</p>
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="mt-2 font-medium text-blue-600 hover:text-blue-700 focus-visible:underline focus-visible:outline-transparent dark:text-blue-400 dark:hover:text-blue-300"
            >
              Clear search
            </button>
          </div>
        ) : (
          HISTORY_GROUPS.map((group) => {
            const items = filteredConversations.filter(
              (item) => getHistoryGroup(item.updatedAt) === group
            );
            if (items.length === 0) return null;

            return (
              <div key={group} className="mb-4">
                <p className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wider text-slate-500 uppercase dark:text-slate-400">
                  {group}
                </p>
                <ul className="space-y-0.5">
                  {items.map((item) => {
                    const isActive = item.id === activeConversationId;
                    const isItemStreaming = item.id === streamingConversationId;
                    const snippet = normalizedQuery
                      ? findMatchingSnippet(item, normalizedQuery)
                      : null;

                    return (
                      <li
                        key={item.id}
                        className={cn(
                          "group flex items-center rounded-lg transition-colors",
                          isActive
                            ? "bg-slate-200/80 text-slate-900 dark:bg-slate-800/90 dark:text-white"
                            : "text-slate-700 hover:bg-slate-200/50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-900 dark:hover:text-white"
                        )}
                      >
                        {editingChatId === item.id ? (
                          <form
                            onSubmit={(event) => {
                              event.preventDefault();
                              const trimmed = editingTitle.trim();
                              setEditingChatId(null);
                              if (trimmed && trimmed !== item.title) {
                                onRenameChat(item.id, trimmed);
                              }
                            }}
                            className="flex min-w-0 flex-1 items-center gap-1 px-2 py-1.5"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={editingTitle}
                              onChange={(event) =>
                                setEditingTitle(event.target.value)
                              }
                              onKeyDown={(event) => {
                                if (event.key === "Escape") {
                                  setEditingChatId(null);
                                }
                              }}
                              aria-label="Conversation title"
                              className="h-8 min-w-0 flex-1 rounded-md border border-blue-500 bg-white px-2 text-xs text-slate-900 focus:outline-none md:h-7 dark:bg-slate-950 dark:text-white"
                            />
                            <button
                              type="submit"
                              aria-label="Save conversation title"
                              className="flex size-8 shrink-0 items-center justify-center rounded-md text-emerald-600 hover:bg-slate-200 md:size-6 dark:text-emerald-400 dark:hover:bg-slate-800"
                            >
                              <Check className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingChatId(null)}
                              aria-label="Cancel rename"
                              className="flex size-8 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 hover:text-slate-900 md:size-6 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                            >
                              <X className="size-3.5" />
                            </button>
                          </form>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => onSelectChat(item.id)}
                              aria-current={isActive ? "page" : undefined}
                              className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none md:min-h-0 dark:focus-visible:ring-blue-400"
                            >
                              <MessageSquare
                                className={cn(
                                  "size-4 shrink-0 transition-colors",
                                  isItemStreaming
                                    ? "animate-pulse text-blue-600 dark:text-blue-400"
                                    : isActive
                                      ? "text-blue-600 dark:text-blue-400"
                                      : "text-slate-500 group-hover:text-slate-700 dark:text-slate-400 dark:group-hover:text-slate-200"
                                )}
                              />
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium">
                                  {item.title}
                                </p>
                                {snippet && (
                                  <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                                    {snippet}
                                  </p>
                                )}
                              </div>
                            </button>

                            <div className="mr-1 flex shrink-0 items-center gap-0.5 md:mr-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingChatId(item.id);
                                  setEditingTitle(item.title);
                                }}
                                aria-label={`Rename conversation ${item.title}`}
                                title="Rename conversation"
                                className="flex size-9 shrink-0 items-center justify-center rounded-md text-slate-500 opacity-100 transition-all hover:bg-slate-200 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:opacity-100 focus-visible:outline-none md:size-7 md:opacity-0 md:group-hover:opacity-100 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 dark:focus-visible:ring-blue-400"
                              >
                                <Pencil className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteChat(item.id)}
                                aria-label={`Delete conversation ${item.title}`}
                                title="Delete conversation"
                                className="flex size-9 shrink-0 items-center justify-center rounded-md text-slate-500 opacity-100 transition-all hover:bg-slate-200 hover:text-red-600 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:opacity-100 focus-visible:outline-none md:size-7 md:opacity-0 md:group-hover:opacity-100 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-red-300 dark:focus-visible:ring-blue-400"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })
        )}
      </nav>

      {/* Authenticated user session footer */}
      <div className="shrink-0 p-3 pt-0">
        <Separator className="mb-3 bg-slate-200 dark:bg-slate-800/80" />
        {conversations.length > 0 && (
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Synced to your account
            </span>
            {confirmClearAll ? (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClearAll(false);
                    onClearAllChats();
                  }}
                  className="min-h-8 rounded-md bg-red-600/90 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-500 focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:outline-none md:min-h-0"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="min-h-8 rounded-md px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none md:min-h-0 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white dark:focus-visible:ring-blue-400"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                aria-label="Clear all saved chats"
                className="min-h-8 shrink-0 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none md:min-h-0 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white dark:focus-visible:ring-blue-400"
              >
                Clear all
              </button>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-1.5 rounded-lg py-1">
          <button
            type="button"
            onClick={onOpenAccountSettings}
            aria-label="Open account settings"
            title="Account settings"
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1 py-1 text-left transition-colors hover:bg-slate-200/70 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none dark:hover:bg-slate-900 dark:focus-visible:ring-blue-400"
          >
            <Avatar className="size-8 shrink-0 rounded-lg after:rounded-lg">
              {safeAvatarUrl && (
                <AvatarImage
                  src={safeAvatarUrl}
                  alt={user.name}
                  className="rounded-lg"
                />
              )}
              <AvatarFallback className="rounded-lg bg-blue-50 text-xs font-semibold text-blue-700 ring-1 ring-blue-200 dark:bg-blue-600/20 dark:text-blue-300 dark:ring-blue-500/30">
                {getUserInitials(user.name, user.email)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                {user.name}
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {user.email}
              </p>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={onOpenAccountSettings}
              aria-label="Account settings"
              title="Account settings"
              className="flex size-9 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none md:size-7 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white dark:focus-visible:ring-blue-400"
            >
              <Settings className="size-3.5" />
            </button>

            <button
              type="button"
              disabled={isSigningOut}
              onClick={onSignOut}
              aria-label="Sign out"
              title="Sign out"
              className="flex size-9 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none disabled:opacity-50 md:size-7 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white dark:focus-visible:ring-blue-400"
            >
              <LogOut className="size-3.5" />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
