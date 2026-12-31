"use client";

import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import { Eye, EyeOff, FileText, Layers, Shield, Sparkles } from "lucide-react";
import { ThemeToggle } from "@/components/chat/theme-toggle";
import { cn } from "@/lib/utils";

interface AuthBrandLinkProps {
  darkSurface?: boolean;
}

function AuthBrandLink({ darkSurface = false }: AuthBrandLinkProps) {
  return (
    <Link
      href="/login"
      className="inline-flex items-center gap-2.5 rounded-lg py-1 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none"
    >
      <span className="flex size-7 items-center justify-center rounded-md bg-blue-600 text-white">
        <Sparkles className="size-3.5" />
      </span>
      <span
        className={cn(
          "text-sm font-semibold tracking-tight",
          darkSurface
            ? "text-white"
            : "text-slate-900 dark:text-slate-100"
        )}
      >
        Jezzy AI
      </span>
    </Link>
  );
}

interface AuthSplitLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}

/**
 * Dedicated split-screen layout for signing in: grounded dark product column
 * paired with an open, borderless form canvas.
 */
export function AuthSplitLayout({
  title,
  subtitle,
  children,
  footer,
}: AuthSplitLayoutProps) {
  return (
    <div className="grid min-h-dvh bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100 lg:grid-cols-[1.05fr_1fr]">
      {/* Left workspace context panel (desktop) */}
      <aside className="hidden flex-col justify-between border-r border-slate-200/90 bg-slate-50 p-10 text-slate-900 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 lg:flex">
        <AuthBrandLink />

        <div className="max-w-md space-y-8">
          <div>
            <h2 className="text-2xl leading-snug font-semibold tracking-tight text-slate-900 dark:text-white">
              Clear answers, code review, and document analysis in one calm workspace.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Sign in to pick up your synced conversations, switch between
              configured AI providers, and ask questions over uploaded files.
            </p>
          </div>

          <ul className="divide-y divide-slate-200/90 border-y border-slate-200/90 text-sm dark:divide-slate-800/90 dark:border-slate-800/90">
            <li className="flex items-start gap-3 py-3.5">
              <Layers
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-blue-600 dark:text-blue-400"
              />
              <div>
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  Multi-provider ready
                </p>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Switch cleanly between Google Gemini, OpenAI, and Anthropic Claude.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-3 py-3.5">
              <FileText
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-blue-600 dark:text-blue-400"
              />
              <div>
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  Documents &amp; images
                </p>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Analyze PDFs, plain text files, and screenshots right inside chat.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-3 py-3.5">
              <Shield
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-blue-600 dark:text-blue-400"
              />
              <div>
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  Private per account
                </p>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Conversations stay scoped to your account and export cleanly anytime.
                </p>
              </div>
            </li>
          </ul>
        </div>

        <p className="text-xs text-slate-500">Jezzy AI Assistant</p>
      </aside>

      {/* Right open sign-in column */}
      <div className="flex flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between px-4 sm:px-8">
          <div className="lg:invisible">
            <AuthBrandLink />
          </div>
          <ThemeToggle />
        </header>

        <main
          id="main-content"
          className="flex flex-1 items-center justify-center px-5 py-8 sm:px-10"
        >
          <div className="w-full max-w-[380px]">
            <div className="mb-7">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                {title}
              </h1>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                {subtitle}
              </p>
            </div>

            {children}

            {footer && (
              <div className="mt-6 border-t border-slate-200/80 pt-5 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
                {footer}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

interface AuthOnboardingLayoutProps {
  title: string;
  subtitle: string;
  headerAction?: ReactNode;
  children: ReactNode;
}

/**
 * Distinct single-column open canvas for new account onboarding (/register).
 */
export function AuthOnboardingLayout({
  title,
  subtitle,
  headerAction,
  children,
}: AuthOnboardingLayoutProps) {
  return (
    <div className="flex min-h-dvh flex-col bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200/80 px-4 sm:px-8 dark:border-slate-800">
        <AuthBrandLink />

        <div className="flex items-center gap-3">
          {headerAction}
          <ThemeToggle />
        </div>
      </header>

      <main
        id="main-content"
        className="flex flex-1 items-start justify-center px-5 py-10 sm:items-center sm:px-8 sm:py-14"
      >
        <div className="w-full max-w-[400px]">
          <div className="mb-7">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              {title}
            </h1>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              {subtitle}
            </p>
          </div>

          {children}
        </div>
      </main>
    </div>
  );
}

interface AuthRecoveryLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}

/**
 * Focused compact utility surface for account recovery (/forgot-password, /reset-password).
 */
export function AuthRecoveryLayout({
  title,
  subtitle,
  children,
  footer,
}: AuthRecoveryLayoutProps) {
  return (
    <div className="flex min-h-dvh flex-col bg-slate-50/70 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="flex h-14 shrink-0 items-center justify-between px-4 sm:px-8">
        <AuthBrandLink />
        <ThemeToggle />
      </header>

      <main
        id="main-content"
        className="flex flex-1 items-center justify-center px-4 py-8 sm:px-6"
      >
        <div className="w-full max-w-[400px]">
          <div className="rounded-xl border border-slate-200/90 bg-white p-6 shadow-xs sm:p-7 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-6">
              <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                {title}
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                {subtitle}
              </p>
            </div>

            {children}
          </div>

          {footer && (
            <div className="mt-5 text-center text-sm text-slate-600 dark:text-slate-400">
              {footer}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

interface PasswordInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  id: string;
  hasError?: boolean;
}

export function PasswordInput({
  id,
  hasError = false,
  className,
  ...props
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        id={id}
        type={visible ? "text" : "password"}
        className={cn(
          "min-h-11 w-full rounded-lg border bg-white px-3.5 pr-11 text-sm text-slate-900 transition-colors placeholder:text-slate-400 focus:ring-3 focus:outline-none md:min-h-10 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500",
          hasError
            ? "border-red-400 focus:border-red-500 focus:ring-red-500/15 dark:border-red-500/70"
            : "border-slate-200 focus:border-blue-500 focus:ring-blue-500/15 dark:border-slate-700 dark:focus:border-blue-500",
          className
        )}
        {...props}
      />
      <button
        type="button"
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        className="absolute top-1/2 right-1.5 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

export function AuthLoadingFallback() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-white px-4 dark:bg-slate-950">
      <div className="w-full max-w-[380px] space-y-5">
        <div className="h-6 w-36 animate-pulse rounded-md bg-slate-200 dark:bg-slate-800" />
        <div className="h-4 w-56 animate-pulse rounded-md bg-slate-100 dark:bg-slate-800/70" />
        <div className="space-y-3 pt-2">
          <div className="h-10 w-full animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/70" />
          <div className="h-10 w-full animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/70" />
          <div className="h-10 w-full animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
        </div>
      </div>
    </div>
  );
}
