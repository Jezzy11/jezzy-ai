"use client";

import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  Brain,
  Check,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { MemoryCategory, UserMemoryItem } from "@/types/chat";

interface MemorySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  memoryEnabled: boolean;
  memories: UserMemoryItem[];
  isLoading: boolean;
  onToggleMemoryEnabled: (enabled: boolean) => Promise<void>;
  onAddMemory: (content: string, category: MemoryCategory) => Promise<void>;
  onEditMemory: (
    memoryId: string,
    updates: { content: string; category: MemoryCategory }
  ) => Promise<void>;
  onDeleteMemory: (memoryId: string) => Promise<void>;
  onClearAllMemories: () => Promise<void>;
}

const CATEGORY_OPTIONS: Array<{ value: MemoryCategory; label: string }> = [
  { value: "preference", label: "Preference" },
  { value: "project", label: "Project" },
  { value: "profile", label: "Profile" },
  { value: "constraint", label: "Instruction" },
  { value: "general", label: "General" },
];

const CATEGORY_LABEL_MAP: Record<MemoryCategory, string> = {
  profile: "Profile",
  preference: "Preference",
  project: "Project",
  constraint: "Instruction",
  general: "General",
};

export function MemorySheet({
  open,
  onOpenChange,
  memoryEnabled,
  memories,
  isLoading,
  onToggleMemoryEnabled,
  onAddMemory,
  onEditMemory,
  onDeleteMemory,
  onClearAllMemories,
}: MemorySheetProps) {
  const [newContent, setNewContent] = useState("");
  const [newCategory, setNewCategory] = useState<MemoryCategory>("preference");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [editCategory, setEditCategory] = useState<MemoryCategory>("general");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleToggle() {
    setErrorMsg(null);
    setBusyKey("toggle");
    try {
      await onToggleMemoryEnabled(!memoryEnabled);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Could not update memory setting."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newContent.trim();
    if (!trimmed) return;
    setErrorMsg(null);
    setBusyKey("add");
    try {
      await onAddMemory(trimmed, newCategory);
      setNewContent("");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not save memory."
      );
    } finally {
      setBusyKey(null);
    }
  }

  function startEdit(item: UserMemoryItem) {
    setErrorMsg(null);
    setEditingId(item.id);
    setEditContent(item.content);
    setEditCategory(item.category);
  }

  async function handleSaveEdit(memoryId: string) {
    const trimmed = editContent.trim();
    if (!trimmed) {
      setErrorMsg("Memory cannot be empty.");
      return;
    }
    setErrorMsg(null);
    setBusyKey(`edit:${memoryId}`);
    try {
      await onEditMemory(memoryId, {
        content: trimmed,
        category: editCategory,
      });
      setEditingId(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not update memory."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDelete(memoryId: string) {
    setErrorMsg(null);
    setBusyKey(`del:${memoryId}`);
    try {
      await onDeleteMemory(memoryId);
      if (editingId === memoryId) setEditingId(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not delete memory."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleClearAll() {
    setErrorMsg(null);
    setBusyKey("clear-all");
    try {
      await onClearAllMemories();
      setConfirmClearAll(false);
      setEditingId(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not clear memories."
      );
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full max-w-md flex-col border-l border-slate-200 bg-white p-0 text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        <div className="border-b border-slate-200 px-6 py-5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Brain className="size-4 text-blue-600 dark:text-blue-400" />
            <SheetTitle className="text-base font-semibold tracking-tight">
              Memory &amp; Recall
            </SheetTitle>
          </div>
          <SheetDescription className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Manage what Jezzy AI remembers across your conversations. Memories
            stay private to your account.
          </SheetDescription>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Enable / Disable switch & explanation */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Cross-conversation memory
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                  {memoryEnabled
                    ? "Enabled. Jezzy saves helpful preferences and projects and can reference your earlier conversations and files when relevant."
                    : "Paused. Jezzy will not save new memories, recall saved memories, or search past conversations until re-enabled."}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={memoryEnabled}
                aria-label="Toggle memory"
                disabled={busyKey === "toggle"}
                onClick={() => void handleToggle()}
                className={cn(
                  "relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none disabled:opacity-50",
                  memoryEnabled
                    ? "bg-blue-600"
                    : "bg-slate-300 dark:bg-slate-700"
                )}
              >
                <span
                  className={cn(
                    "inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform",
                    memoryEnabled ? "translate-x-5.5" : "translate-x-0.5"
                  )}
                />
              </button>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Add memory manually */}
          <form onSubmit={handleAddSubmit} className="space-y-2.5">
            <label
              htmlFor="new-memory-input"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Add a memory
            </label>
            <textarea
              id="new-memory-input"
              rows={2}
              value={newContent}
              onChange={(event) => setNewContent(event.target.value)}
              disabled={busyKey === "add"}
              placeholder="Example: Always give TypeScript examples with concise explanations."
              className="w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:ring-3 focus:ring-blue-500/15 focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
            <div className="flex items-center justify-between gap-2">
              <select
                aria-label="Memory category"
                value={newCategory}
                onChange={(event) =>
                  setNewCategory(event.target.value as MemoryCategory)
                }
                disabled={busyKey === "add"}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-200"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <Button
                type="submit"
                size="sm"
                disabled={!newContent.trim() || busyKey === "add"}
                className="h-9 gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700"
              >
                {busyKey === "add" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Plus className="size-3.5" />
                )}
                <span>Save memory</span>
              </Button>
            </div>
          </form>

          {/* Saved memories list */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Saved memories ({memories.length})
              </h3>
              {memories.length > 0 &&
                (confirmClearAll ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyKey === "clear-all"}
                      onClick={() => void handleClearAll()}
                      className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700"
                    >
                      Confirm clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="rounded-md px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
                  >
                    Clear all
                  </button>
                ))}
            </div>

            {isLoading ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 py-8 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <Loader2 className="size-4 animate-spin" />
                <span>Loading memories...</span>
              </div>
            ) : memories.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs leading-relaxed text-slate-500 dark:border-slate-800 dark:text-slate-400">
                No saved memories yet. Tell Jezzy something like{" "}
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  &ldquo;Remember that I prefer concise Python code&rdquo;
                </span>{" "}
                or add one above.
              </div>
            ) : (
              <ul className="space-y-2">
                {memories.map((item) => {
                  const isEditing = editingId === item.id;
                  const isBusy =
                    busyKey === `edit:${item.id}` ||
                    busyKey === `del:${item.id}`;

                  return (
                    <li
                      key={item.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/50"
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <textarea
                            rows={2}
                            value={editContent}
                            onChange={(event) =>
                              setEditContent(event.target.value)
                            }
                            aria-label="Edit memory content"
                            className="w-full resize-none rounded-lg border border-blue-400 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none dark:border-blue-500/60 dark:bg-slate-900 dark:text-slate-100"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <select
                              aria-label="Edit memory category"
                              value={editCategory}
                              onChange={(event) =>
                                setEditCategory(
                                  event.target.value as MemoryCategory
                                )
                              }
                              className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                            >
                              {CATEGORY_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleSaveEdit(item.id)}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-blue-600 px-2.5 text-[11px] font-medium text-white hover:bg-blue-700"
                              >
                                <Check className="size-3" />
                                <span>Save</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                              >
                                <X className="size-3" />
                                <span>Cancel</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-1">
                            <span className="inline-flex rounded-md bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                              {CATEGORY_LABEL_MAP[item.category]}
                            </span>
                            <p className="leading-relaxed break-words text-slate-800 dark:text-slate-200">
                              {item.content}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => startEdit(item)}
                              aria-label="Edit memory"
                              title="Edit memory"
                              className="flex size-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/80 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                            >
                              <Pencil className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDelete(item.id)}
                              aria-label="Delete memory"
                              title="Delete memory"
                              className="flex size-7 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
