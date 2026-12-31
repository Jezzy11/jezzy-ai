"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, Info } from "lucide-react";
import {
  AssistantLoadingBubble,
  MessageBubble,
} from "@/components/chat/message-bubble";
import { WelcomeScreen } from "@/components/chat/welcome-screen";
import type { ChatMessage } from "@/types/chat";

interface ChatMessagesProps {
  messages: ChatMessage[];
  isLoading: boolean;
  isAnyStreaming: boolean;
  statusAnnouncement: string;
  excludedAttachmentNotice: string | null;
  onSelectPrompt: (prompt: string) => void;
  onEditMessage: (messageId: string, newContent: string) => void;
  onRegenerateMessage: (assistantMessageId: string) => void;
}

const BOTTOM_THRESHOLD_PX = 80;

export function ChatMessages({
  messages,
  isLoading,
  isAnyStreaming,
  statusAnnouncement,
  excludedAttachmentNotice,
  onSelectPrompt,
  onEditMessage,
  onRegenerateMessage,
}: ChatMessagesProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);

  const lastMessage = messages[messages.length - 1];
  const lastMessageLength = lastMessage?.content.length ?? 0;

  function handleScroll() {
    const container = scrollContainerRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    const nearBottom = distanceFromBottom <= BOTTOM_THRESHOLD_PX;
    isNearBottomRef.current = nearBottom;
    setShowJumpToBottom(!nearBottom && messages.length > 0);
  }

  // Only auto-scroll if the reader has not scrolled up away from the bottom.
  useEffect(() => {
    if (!isNearBottomRef.current) return;
    bottomRef.current?.scrollIntoView({
      behavior: isLoading ? "auto" : "smooth",
    });
  }, [messages.length, lastMessageLength, isLoading]);

  function scrollToBottom() {
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }

  const isEmpty = messages.length === 0 && !isLoading;
  const showThinkingIndicator =
    isLoading && lastMessage?.role !== "assistant";

  return (
    <div className="relative flex-1 overflow-hidden bg-white dark:bg-slate-900">
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        role="log"
        aria-live="off"
        aria-label="Conversation messages"
        className="h-full overflow-y-auto bg-white dark:bg-slate-900"
      >
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {statusAnnouncement}
        </div>

        {excludedAttachmentNotice && !isEmpty && (
          <div className="mx-auto mt-4 w-full max-w-3xl px-4 sm:px-6">
            <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300">
              <Info className="mt-0.5 size-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
              <span>{excludedAttachmentNotice}</span>
            </div>
          </div>
        )}

        {isEmpty ? (
          <WelcomeScreen onSelectPrompt={onSelectPrompt} />
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6 sm:py-8">
            <h1 className="sr-only">Jezzy AI Conversation</h1>
            {messages.map((message) => (
              <MessageBubble
                key={message.id}
                message={message}
                isAnyStreaming={isAnyStreaming}
                onEditMessage={onEditMessage}
                onRegenerateMessage={onRegenerateMessage}
              />
            ))}
            {showThinkingIndicator && <AssistantLoadingBubble />}
            <div ref={bottomRef} aria-hidden="true" />
          </div>
        )}
      </div>

      {showJumpToBottom && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <button
            type="button"
            onClick={scrollToBottom}
            aria-label="Jump to latest message"
            className="pointer-events-auto inline-flex min-h-11 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 shadow-md transition-colors hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none md:min-h-8 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <ArrowDown className="size-3.5 text-blue-600 dark:text-blue-400" />
            <span>Jump to latest</span>
          </button>
        </div>
      )}
    </div>
  );
}
