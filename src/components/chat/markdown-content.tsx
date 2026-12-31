"use client";

import {
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertCircle, Check, Copy } from "lucide-react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";

interface MarkdownContentProps {
  content: string;
}

function isSafeHref(href: string | undefined): href is string {
  if (!href) return false;
  const trimmed = href.trim();
  if ((trimmed.startsWith("/") && !trimmed.startsWith("//")) || trimmed.startsWith("#")) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

function isSafeExternalImageUrl(src: unknown): src is string {
  if (typeof src !== "string") return false;
  try {
    const parsed = new URL(src.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function extractTextFromNode(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractTextFromNode).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractTextFromNode(node.props.children);
  }
  return "";
}

function extractLanguageLabel(children: ReactNode): string {
  if (isValidElement<{ className?: string }>(children)) {
    const className = children.props.className ?? "";
    const match = /language-([\w-]+)/.exec(className);
    if (match?.[1]) {
      return match[1];
    }
  }
  return "code";
}

function CodeBlock({ children }: { children: ReactNode }) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "error">(
    "idle"
  );
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const language = extractLanguageLabel(children);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    const text = extractTextFromNode(children).replace(/\n$/, "");
    if (!text) return;

    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
    }

    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(text);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("error");
    }

    resetTimerRef.current = setTimeout(() => {
      setCopyStatus("idle");
      resetTimerRef.current = null;
    }, 2200);
  }

  const buttonLabel =
    copyStatus === "copied"
      ? "Copied code"
      : copyStatus === "error"
        ? "Could not copy code"
        : "Copy code";

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-slate-800 bg-slate-950 text-slate-100">
      <div className="flex items-center justify-between border-b border-slate-800/90 bg-slate-900/90 px-3.5 py-1.5 text-xs text-slate-300">
        <span className="font-mono lowercase">{language}</span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={buttonLabel}
          className="inline-flex min-h-9 items-center gap-1 rounded px-2 py-1 text-xs text-slate-300 transition-colors hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none md:min-h-0 md:py-0.5 md:text-[11px]"
        >
          {copyStatus === "copied" ? (
            <>
              <Check className="size-3.5 text-emerald-400 md:size-3" />
              <span>Copied</span>
            </>
          ) : copyStatus === "error" ? (
            <>
              <AlertCircle className="size-3.5 text-amber-400 md:size-3" />
              <span>Copy failed</span>
            </>
          ) : (
            <>
              <Copy className="size-3.5 md:size-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <span className="sr-only" aria-live="polite">
        {copyStatus === "copied"
          ? "Code copied to clipboard."
          : copyStatus === "error"
            ? "Could not copy code to clipboard."
            : ""}
      </span>
      <pre
        tabIndex={0}
        className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-transparent [&_code]:rounded-none [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-[inherit] [&_code]:text-slate-100"
      >
        {children}
      </pre>
    </div>
  );
}

const markdownComponents: Components = {
  p: ({ children }) => (
    <p className="leading-relaxed [&:not(:last-child)]:mb-3">{children}</p>
  ),
  h1: ({ children }) => (
    <h2 className="mt-4 mb-2 text-base font-semibold tracking-tight text-slate-900 first:mt-0 dark:text-slate-50">
      {children}
    </h2>
  ),
  h2: ({ children }) => (
    <h3 className="mt-4 mb-1.5 text-[15px] font-semibold tracking-tight text-slate-900 first:mt-0 dark:text-slate-50">
      {children}
    </h3>
  ),
  h3: ({ children }) => (
    <h4 className="mt-3 mb-1 text-sm font-semibold text-slate-900 first:mt-0 dark:text-slate-100">
      {children}
    </h4>
  ),
  ul: ({ children }) => (
    <ul className="my-2.5 list-disc space-y-1.5 pl-5 first:mt-0 last:mb-0">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2.5 list-decimal space-y-1.5 pl-5 first:mt-0 last:mb-0">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => (
    <strong className="font-semibold text-slate-900 dark:text-white">
      {children}
    </strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  blockquote: ({ children }) => (
    <blockquote className="my-2.5 border-l-2 border-blue-400 pl-3 text-slate-600 italic first:mt-0 last:mb-0 dark:text-slate-300">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-3 border-slate-200 dark:border-slate-700" />,
  a: ({ href, children }) => {
    if (!isSafeHref(href)) {
      return (
        <span className="text-slate-700 underline dark:text-slate-200">
          {children}
        </span>
      );
    }
    const isExternal = href.startsWith("http://") || href.startsWith("https://");
    return (
      <a
        href={href}
        target={isExternal ? "_blank" : undefined}
        rel={isExternal ? "noopener noreferrer" : undefined}
        className="font-medium text-blue-600 underline decoration-blue-600/40 underline-offset-2 transition-colors hover:text-blue-700 hover:decoration-blue-700 dark:text-blue-400 dark:decoration-blue-400/40 dark:hover:text-blue-300"
      >
        {children}
      </a>
    );
  },
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  code: ({ className, children, ...props }) => {
    const isBlockCode =
      typeof className === "string" &&
      (className.includes("language-") || className.includes("hljs"));

    if (isBlockCode) {
      return (
        <code className={className} {...props}>
          {children}
        </code>
      );
    }

    return (
      <code
        className="rounded-md bg-slate-200/80 px-1.5 py-0.5 font-mono text-[13px] text-slate-800 dark:bg-slate-700/80 dark:text-slate-100"
        {...props}
      >
        {children}
      </code>
    );
  },
  img: ({ src, alt }) => {
    if (!isSafeExternalImageUrl(src)) return null;
    const label = alt?.trim() ? `Image: ${alt.trim()}` : "External image link";
    return (
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-blue-600 underline decoration-blue-600/40 underline-offset-2 transition-colors hover:text-blue-700 dark:text-blue-400 dark:decoration-blue-400/40 dark:hover:text-blue-300"
      >
        [{label}]
      </a>
    );
  },
  table: ({ children }) => (
    <div
      tabIndex={0}
      className="my-3 overflow-x-auto rounded-lg border border-slate-200 bg-white first:mt-0 last:mb-0 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-transparent dark:border-slate-700 dark:bg-slate-900"
    >
      <table className="w-full border-collapse text-left text-xs sm:text-sm">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="border-b border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
      {children}
    </thead>
  ),
  th: ({ children }) => (
    <th className="px-3 py-2 font-semibold whitespace-nowrap">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border-t border-slate-100 px-3 py-2 align-top text-slate-700 dark:border-slate-800 dark:text-slate-200">
      {children}
    </td>
  ),
};

export function MarkdownContent({ content }: MarkdownContentProps) {
  return (
    <div className="markdown-body text-sm leading-relaxed text-slate-800 dark:text-slate-100">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={markdownComponents}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
