"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { signIn } from "@/lib/auth-client";
import {
  clearAllActiveSessionConversationIds,
  notifyAuthStateChanged,
} from "@/lib/auth-sync";
import { cn } from "@/lib/utils";

interface GoogleAuthButtonProps {
  redirectTo: string;
  errorRedirectPath: "/login" | "/register";
  isConfigured: boolean;
  disabled?: boolean;
  onError: (message: string) => void;
}

function GoogleLogo() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-4 shrink-0"
    >
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function GoogleAuthButton({
  redirectTo,
  errorRedirectPath,
  isConfigured,
  disabled = false,
  onError,
}: GoogleAuthButtonProps) {
  const [isPending, setIsPending] = useState(false);

  async function handleGoogleSignIn() {
    if (disabled || isPending) return;
    if (!isConfigured) {
      onError("Google sign-in is not configured on this server yet.");
      return;
    }

    onError("");
    setIsPending(true);
    try {
      const errorCallbackURL =
        redirectTo && redirectTo !== "/"
          ? `${errorRedirectPath}?redirectTo=${encodeURIComponent(redirectTo)}`
          : errorRedirectPath;

      clearAllActiveSessionConversationIds();
      notifyAuthStateChanged("sign-in");

      const result = await signIn.social({
        provider: "google",
        callbackURL: redirectTo || "/",
        errorCallbackURL,
      });

      if (result?.error) {
        onError(
          result.error.message ||
            "Google sign-in could not be started. Please try again."
        );
        setIsPending(false);
      }
    } catch {
      onError(
        "Unable to connect to Google sign-in right now. Please try again."
      );
      setIsPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={!isConfigured || disabled || isPending}
        onClick={handleGoogleSignIn}
        title={
          isConfigured
            ? "Continue with Google"
            : "Google OAuth credentials are not configured yet"
        }
        className={cn(
          "inline-flex min-h-11 w-full items-center justify-center gap-2.5 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 focus-visible:outline-none md:min-h-10 dark:focus-visible:ring-offset-slate-950",
          !isConfigured || disabled || isPending
            ? "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400"
            : "border-slate-200 bg-white text-slate-800 shadow-xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
        )}
      >
        {isPending ? (
          <Loader2 className="size-4 animate-spin text-slate-500 dark:text-slate-300" />
        ) : (
          <GoogleLogo />
        )}
        <span>
          {isPending ? "Redirecting to Google..." : "Continue with Google"}
        </span>
      </button>

      {!isConfigured && (
        <p className="text-center text-xs text-slate-500 dark:text-slate-400">
          Google sign-in requires OAuth credentials on the server.
        </p>
      )}
    </div>
  );
}
