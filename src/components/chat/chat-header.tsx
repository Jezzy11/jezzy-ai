"use client";

import { Menu, Plus } from "lucide-react";
import { ExportMenu } from "@/components/chat/export-menu";
import { ProviderSelector } from "@/components/chat/provider-selector";
import { ThemeToggle } from "@/components/chat/theme-toggle";
import { Button } from "@/components/ui/button";
import type {
  AIProviderId,
  AIProviderStatusInfo,
  AutoModelRoutingInfo,
  Conversation,
  ModelSelectionMode,
} from "@/types/chat";

interface ChatHeaderProps {
  onOpenSidebar: () => void;
  onNewChat: () => void;
  activeConversation: Conversation | null;
  onExportError: (message: string) => void;
  selectedProvider: AIProviderId;
  selectedModel: string;
  selectionMode?: ModelSelectionMode;
  lastAutoRouting?: AutoModelRoutingInfo | null;
  providerStatuses: AIProviderStatusInfo[];
  hasLoadedProviders: boolean;
  onSelectProvider: (providerId: AIProviderId) => void;
  onSelectModel: (modelId: string) => void;
  onSelectAutoMode?: () => void;
  isLoading: boolean;
}

export function ChatHeader({
  onOpenSidebar,
  onNewChat,
  activeConversation,
  onExportError,
  selectedProvider,
  selectedModel,
  selectionMode = "manual",
  lastAutoRouting = null,
  providerStatuses,
  hasLoadedProviders,
  onSelectProvider,
  onSelectModel,
  onSelectAutoMode,
  isLoading,
}: ChatHeaderProps) {
  const headerTitle = activeConversation?.title || "New chat";

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200/90 bg-white px-3 dark:border-slate-800 dark:bg-slate-900 sm:px-6">
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onOpenSidebar}
          aria-label="Open sidebar"
          className="size-11 shrink-0 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100 md:hidden"
        >
          <Menu className="size-5" />
        </Button>

        <span className="truncate text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 md:hidden">
          Jezzy AI
        </span>
        <span className="hidden truncate text-sm font-medium text-slate-700 dark:text-slate-200 md:block">
          {headerTitle}
        </span>
      </div>

      <div className="flex items-center gap-1 sm:gap-1.5">
        <ProviderSelector
          selectedProvider={selectedProvider}
          selectedModel={selectedModel}
          selectionMode={selectionMode}
          lastAutoRouting={lastAutoRouting}
          providers={providerStatuses}
          hasLoadedProviders={hasLoadedProviders}
          onSelectProvider={onSelectProvider}
          onSelectModel={onSelectModel}
          onSelectAutoMode={onSelectAutoMode}
          disabled={isLoading}
        />

        <ExportMenu
          conversation={activeConversation}
          onExportError={onExportError}
          disabled={isLoading}
        />

        <ThemeToggle />

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onNewChat}
          aria-label="New Chat"
          className="size-11 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100 md:hidden"
        >
          <Plus className="size-5" />
        </Button>
      </div>
    </header>
  );
}
