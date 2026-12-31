"use client";

import {
  ArrowUpRight,
  BookOpen,
  Code2,
  Lightbulb,
  PenLine,
  type LucideIcon,
} from "lucide-react";

interface SuggestedPrompt {
  id: string;
  title: string;
  description: string;
  prompt: string;
  icon: LucideIcon;
}

const SUGGESTED_PROMPTS: SuggestedPrompt[] = [
  {
    id: "explain",
    title: "Explain a complex topic",
    description: "Break down how large language models work in simple terms.",
    prompt:
      "Explain how large language models work in simple, everyday language with a clear analogy.",
    icon: BookOpen,
  },
  {
    id: "draft",
    title: "Draft a clear message",
    description: "Write a polite, concise follow-up email after a meeting.",
    prompt:
      "Draft a friendly and professional follow-up email summarizing next steps after a project kickoff meeting.",
    icon: PenLine,
  },
  {
    id: "code",
    title: "Review or debug code",
    description: "Spot edge cases and improve TypeScript code structure.",
    prompt:
      "Review a TypeScript function for edge cases, readability, and type safety improvements.",
    icon: Code2,
  },
  {
    id: "brainstorm",
    title: "Brainstorm a plan",
    description: "Create a structured roadmap for a new learning goal.",
    prompt:
      "Help me build a practical 4-week study plan for mastering modern React and Next.js App Router.",
    icon: Lightbulb,
  },
];

interface WelcomeScreenProps {
  onSelectPrompt: (prompt: string) => void;
}

export function WelcomeScreen({ onSelectPrompt }: WelcomeScreenProps) {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col justify-start px-4 py-8 sm:justify-center sm:px-6 sm:py-12">
      <div className="mb-7">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 sm:text-2xl">
          How can I help today?
        </h1>
        <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-slate-600 dark:text-slate-400">
          Ask a question, paste code, or attach a document below—or start from
          one of these prompts.
        </p>
      </div>

      <div className="divide-y divide-slate-200/80 border-y border-slate-200/80 dark:divide-slate-800 dark:border-slate-800">
        {SUGGESTED_PROMPTS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectPrompt(item.prompt)}
              className="group flex w-full items-center justify-between gap-4 py-3.5 text-left transition-colors hover:bg-slate-50/80 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-transparent dark:hover:bg-slate-800/40 sm:px-2"
            >
              <div className="flex min-w-0 items-start gap-3">
                <Icon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-slate-400 transition-colors group-hover:text-blue-600 dark:text-slate-500 dark:group-hover:text-blue-400"
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {item.description}
                  </p>
                </div>
              </div>

              <ArrowUpRight
                aria-hidden="true"
                className="size-4 shrink-0 text-slate-400 opacity-60 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-blue-600 group-hover:opacity-100 dark:text-slate-500 dark:group-hover:text-blue-400"
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
