"use client";

import { Check, ChevronDown, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type {
  AIProviderId,
  AIProviderStatusInfo,
  AutoModelRoutingInfo,
  ModelSelectionMode,
} from "@/types/chat";

interface ProviderSelectorProps {
  selectedProvider: AIProviderId;
  selectedModel: string;
  selectionMode?: ModelSelectionMode;
  lastAutoRouting?: AutoModelRoutingInfo | null;
  providers: AIProviderStatusInfo[];
  hasLoadedProviders?: boolean;
  onSelectProvider: (providerId: AIProviderId) => void;
  onSelectModel: (modelId: string) => void;
  onSelectAutoMode?: () => void;
  disabled?: boolean;
}

const PROVIDER_SHORT_LABEL: Record<AIProviderId, string> = {
  google: "Gemini",
  openai: "OpenAI",
  anthropic: "Claude",
};

export function ProviderSelector({
  selectedProvider,
  selectedModel,
  selectionMode = "manual",
  lastAutoRouting = null,
  providers,
  hasLoadedProviders = true,
  onSelectProvider,
  onSelectModel,
  onSelectAutoMode,
  disabled = false,
}: ProviderSelectorProps) {
  const isAutoMode = selectionMode === "auto";
  const hasAnyConfiguredProvider = providers.some((p) => p.isConfigured);
  const currentProvider =
    providers.find((provider) => provider.id === selectedProvider) ??
    providers[0];
  const currentModel =
    currentProvider?.models.find((model) => model.id === selectedModel) ??
    currentProvider?.models[0];

  const activeLabel = isAutoMode
    ? lastAutoRouting?.modelLabel ?? "Smart selection"
    : currentModel?.label ?? currentProvider?.label ?? "Gemini";
  const providerShort = isAutoMode
    ? "Auto"
    : PROVIDER_SHORT_LABEL[currentProvider?.id ?? "google"] ?? "AI";
  const indicatorReady = isAutoMode
    ? hasAnyConfiguredProvider
    : Boolean(currentProvider?.isConfigured);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={
              isAutoMode
                ? `AI model selection: Auto (${activeLabel})`
                : `AI provider and model: ${currentProvider?.label ?? "Google Gemini"}, ${activeLabel}`
            }
            title={
              isAutoMode
                ? `Auto — ${lastAutoRouting ? `${lastAutoRouting.modelLabel} (${lastAutoRouting.reason})` : "Chooses the best configured model for each prompt"}`
                : `${currentProvider?.label ?? "Google Gemini"} — ${activeLabel}`
            }
            className="h-11 max-w-[230px] gap-2 rounded-lg border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 shadow-none hover:bg-slate-50 hover:text-slate-900 sm:max-w-[300px] sm:text-sm md:h-8 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700/80 dark:hover:text-slate-100"
          />
        }
      >
        <span
          aria-hidden="true"
          className={cn(
            "size-2 shrink-0 rounded-full",
            !hasLoadedProviders
              ? "bg-slate-300 dark:bg-slate-600"
              : indicatorReady
                ? "bg-emerald-500"
                : "bg-amber-500"
          )}
        />
        <span className="hidden shrink-0 text-[11px] font-medium text-slate-500 sm:inline dark:text-slate-400">
          {providerShort}
        </span>
        <span className="hidden text-slate-300 sm:inline dark:text-slate-600">
          /
        </span>
        <span className="truncate">{isAutoMode && !lastAutoRouting ? "Auto" : activeLabel}</span>
        <ChevronDown className="size-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        className="max-h-[80dvh] w-80 overflow-y-auto p-1.5"
      >
        {onSelectAutoMode && (
          <>
            <DropdownMenuGroup>
              <DropdownMenuLabel className="px-2 py-1 text-[11px] font-medium tracking-wider text-slate-500 uppercase dark:text-slate-400">
                Selection Mode
              </DropdownMenuLabel>
              <DropdownMenuItem
                disabled={hasLoadedProviders && !hasAnyConfiguredProvider}
                onClick={() => onSelectAutoMode()}
                className="flex items-start justify-between gap-2 rounded-md px-2 py-2 text-sm"
              >
                <div className="flex min-w-0 items-start gap-2">
                  <Check
                    className={cn(
                      "mt-0.5 size-3.5 shrink-0 text-blue-600 dark:text-blue-400",
                      isAutoMode ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-100">
                      <Sparkles className="size-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                      <span>Auto (Smart selection)</span>
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {lastAutoRouting && isAutoMode
                        ? `Last used: ${lastAutoRouting.modelLabel}`
                        : "Matches configured model to task & files"}
                    </p>
                  </div>
                </div>
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator className="my-1.5" />
          </>
        )}

        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 py-1 text-[11px] font-medium tracking-wider text-slate-500 uppercase dark:text-slate-400">
            AI Provider
          </DropdownMenuLabel>
          <DropdownMenuSeparator className="my-1" />
          {providers.map((provider) => {
            const isSelected = !isAutoMode && provider.id === selectedProvider;
            // Gemini stays selectable as the primary provider; OpenAI/Claude require backend config.
            const isSelectable =
              provider.id === "google" || provider.isConfigured;

            return (
              <DropdownMenuItem
                key={provider.id}
                disabled={!isSelectable}
                onClick={() => {
                  if (isSelectable) {
                    onSelectProvider(provider.id);
                  }
                }}
                className="flex items-center justify-between gap-2 rounded-md px-2 py-2 text-sm"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Check
                    className={cn(
                      "size-3.5 shrink-0 text-blue-600 dark:text-blue-400",
                      isSelected ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-800 dark:text-slate-100">
                      {provider.label}
                    </p>
                    {!provider.isConfigured && hasLoadedProviders && (
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        Add API key in .env.local
                      </p>
                    )}
                  </div>
                </div>

                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                    provider.isConfigured
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                      : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  )}
                >
                  {provider.isConfigured ? "Ready" : "Not configured"}
                </span>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>

        {currentProvider && currentProvider.models.length > 0 && (
          <>
            <DropdownMenuSeparator className="my-1.5" />
            <DropdownMenuGroup>
              <DropdownMenuLabel className="px-2 py-1 text-[11px] font-medium tracking-wider text-slate-500 uppercase dark:text-slate-400">
                {currentProvider.label} Models
              </DropdownMenuLabel>
              {currentProvider.models.map((model) => {
                const isSelectedModel = !isAutoMode && model.id === selectedModel;
                const isModelSelectable =
                  currentProvider.id === "google" || currentProvider.isConfigured;

                return (
                  <DropdownMenuItem
                    key={model.id}
                    disabled={!isModelSelectable}
                    onClick={() => {
                      if (isModelSelectable) {
                        onSelectModel(model.id);
                      }
                    }}
                    className="flex items-start justify-between gap-2 rounded-md px-2 py-2 text-sm"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <Check
                        className={cn(
                          "mt-0.5 size-3.5 shrink-0 text-blue-600 dark:text-blue-400",
                          isSelectedModel ? "opacity-100" : "opacity-0"
                        )}
                      />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-800 dark:text-slate-100">
                          {model.label}
                        </p>
                        <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {model.description}
                        </p>
                      </div>
                    </div>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
