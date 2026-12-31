"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  BookOpen,
  Brain,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { authClient } from "@/lib/auth-client";
import type { AuthenticatedUser } from "@/lib/auth-session";
import { cn } from "@/lib/utils";

interface AccountSettingsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: AuthenticatedUser;
  isSigningOut: boolean;
  onSignOut: () => void;
  onOpenMemory?: () => void;
  memoryCount?: number;
  onOpenKnowledge?: () => void;
  knowledgeCount?: number;
}

function getUserInitials(name: string, email: string): string {
  const source = name.trim() || email.trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase() || "JA";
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

export function AccountSettingsSheet({
  open,
  onOpenChange,
  user,
  isSigningOut,
  onSignOut,
  onOpenMemory,
  memoryCount = 0,
  onOpenKnowledge,
  knowledgeCount = 0,
}: AccountSettingsSheetProps) {
  const router = useRouter();
  const [nameInput, setNameInput] = useState(user.name);
  const [isSaving, setIsSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const safeAvatarUrl = getSafeAvatarUrl(user.image);
  const initials = getUserInitials(user.name, user.email);

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setNameInput(user.name);
      setStatusMsg(null);
      setErrorMsg(null);
    }
    onOpenChange(nextOpen);
  }

  async function handleUpdateName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);

    const trimmed = nameInput.trim();
    if (trimmed.length < 2) {
      setErrorMsg("Display name must be at least 2 characters.");
      return;
    }
    if (trimmed === user.name) {
      setStatusMsg("Your profile name is already up to date.");
      return;
    }

    setIsSaving(true);
    try {
      const result = await authClient.updateUser({ name: trimmed });
      if (result.error) {
        setErrorMsg(
          result.error.message || "Could not update your profile name."
        );
        return;
      }
      setStatusMsg("Profile name updated.");
      router.refresh();
    } catch {
      setErrorMsg("Unable to update profile right now. Please try again.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="right"
        className="w-full max-w-md border-l border-slate-200 bg-white p-6 text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        <SheetTitle className="text-lg font-semibold tracking-tight">
          Account settings
        </SheetTitle>
        <SheetDescription className="text-sm text-slate-500 dark:text-slate-400">
          Manage your Jezzy AI profile and session security.
        </SheetDescription>

        <div className="mt-6 space-y-6">
          {/* Profile header */}
          <div className="flex items-center gap-3.5 rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-950/60">
            <Avatar size="lg" className="size-12">
              {safeAvatarUrl && (
                <AvatarImage src={safeAvatarUrl} alt={user.name} />
              )}
              <AvatarFallback className="bg-blue-600 text-sm font-semibold text-white">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                {user.name}
              </p>
              <p className="truncate text-xs text-slate-600 dark:text-slate-400">
                {user.email}
              </p>
              <span className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                <ShieldCheck className="size-3" />
                <span className="capitalize">{user.role}</span>
              </span>
            </div>
          </div>

          {/* Update display name */}
          <form onSubmit={handleUpdateName} className="space-y-3">
            <label
              htmlFor="account-display-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Display name
            </label>
            <div className="flex gap-2">
              <input
                id="account-display-name"
                type="text"
                value={nameInput}
                onChange={(event) => setNameInput(event.target.value)}
                disabled={isSaving}
                className="min-h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:ring-3 focus:ring-blue-500/15 focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={isSaving}
                className={cn(
                  "inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none",
                  isSaving
                    ? "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                    : "bg-blue-600 text-white hover:bg-blue-700"
                )}
              >
                {isSaving && <Loader2 className="size-3.5 animate-spin" />}
                <span>Save</span>
              </button>
            </div>

            {statusMsg && (
              <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="size-3.5" />
                <span>{statusMsg}</span>
              </p>
            )}
            {errorMsg && (
              <p className="flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400">
                <AlertCircle className="size-3.5" />
                <span>{errorMsg}</span>
              </p>
            )}
          </form>

          {/* Account & data info */}
          <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:text-slate-400">
            <p className="font-medium text-slate-800 dark:text-slate-200">
              Data, memory &amp; privacy
            </p>
            <p>
              Your conversations, saved memories, and learned documents are
              stored privately in Neon PostgreSQL for your account. You can
              review, edit, delete, or pause Memory and Knowledge anytime.
            </p>
            <div className="flex flex-wrap gap-2">
              {onOpenMemory && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenMemory();
                  }}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  <Brain className="size-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Manage memories ({memoryCount})</span>
                </button>
              )}
              {onOpenKnowledge && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenKnowledge();
                  }}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  <BookOpen className="size-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Manage knowledge ({knowledgeCount})</span>
                </button>
              )}
            </div>
          </div>

          {/* Security actions */}
          <div className="flex flex-col gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <Link
              href="/forgot-password"
              onClick={() => onOpenChange(false)}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <KeyRound className="size-3.5" />
              <span>Reset password</span>
            </Link>

            <button
              type="button"
              disabled={isSigningOut}
              onClick={onSignOut}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 text-xs font-medium text-red-700 transition-colors hover:bg-red-100 focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:outline-none disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950/70"
            >
              {isSigningOut ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <LogOut className="size-3.5" />
              )}
              <span>{isSigningOut ? "Signing out..." : "Sign out"}</span>
            </button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
