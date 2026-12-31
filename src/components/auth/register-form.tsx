"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import {
  AuthOnboardingLayout,
  PasswordInput,
} from "@/components/auth/auth-shell";
import { GoogleAuthButton } from "@/components/auth/google-auth-button";
import { signUp } from "@/lib/auth-client";
import {
  clearAllActiveSessionConversationIds,
  notifyAuthStateChanged,
} from "@/lib/auth-sync";
import { cn } from "@/lib/utils";

interface RegisterFormProps {
  redirectTo: string;
  isGoogleConfigured: boolean;
  initialError?: string | null;
}

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

export function RegisterForm({
  redirectTo,
  isGoogleConfigured,
  initialError = null,
}: RegisterFormProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(initialError);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loginHref =
    redirectTo && redirectTo !== "/"
      ? `/login?redirectTo=${encodeURIComponent(redirectTo)}`
      : "/login";

  const meetsPasswordLength =
    password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_PASSWORD_LENGTH;
  const passwordsMatch =
    confirmPassword.length > 0 && password === confirmPassword;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedName = name.trim();
    const trimmedEmail = email.trim().toLowerCase();

    if (trimmedName.length < 2) {
      setErrorMessage("Please enter your full name (at least 2 characters).");
      return;
    }

    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMessage("Please enter a valid email address.");
      return;
    }

    if (password.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage(
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`
      );
      return;
    }

    if (password.length > MAX_PASSWORD_LENGTH) {
      setErrorMessage(
        `Password must be ${MAX_PASSWORD_LENGTH} characters or fewer.`
      );
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage("Passwords do not match.");
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await signUp.email({
        name: trimmedName,
        email: trimmedEmail,
        password,
      });

      if (result.error) {
        setErrorMessage(
          result.error.message ||
            "Could not create your account. Please try again."
        );
        return;
      }

      clearAllActiveSessionConversationIds();
      notifyAuthStateChanged("sign-in");
      window.location.replace(redirectTo || "/");
    } catch {
      setErrorMessage(
        "Unable to create your account right now. Please try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthOnboardingLayout
      title="Create your account"
      subtitle="Set up your personal Jezzy AI workspace with private conversation history."
      headerAction={
        <p className="text-xs text-slate-600 dark:text-slate-400">
          <span className="hidden sm:inline">Already registered? </span>
          <Link
            href={loginHref}
            className="font-medium text-blue-600 hover:text-blue-700 hover:underline dark:text-blue-400 dark:hover:text-blue-300"
          >
            Sign in
          </Link>
        </p>
      }
    >
      <div className="space-y-4">
        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400" />
            <span>{errorMessage}</span>
          </div>
        )}

        <GoogleAuthButton
          redirectTo={redirectTo}
          errorRedirectPath="/register"
          isConfigured={isGoogleConfigured}
          disabled={isSubmitting}
          onError={(msg) => setErrorMessage(msg || null)}
        />

        <div className="relative flex items-center py-0.5">
          <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
          <span className="px-3 text-xs font-medium text-slate-500 uppercase dark:text-slate-400">
            or
          </span>
          <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label
              htmlFor="register-name"
              className="mb-1.5 block text-sm font-medium text-slate-800 dark:text-slate-200"
            >
              Full name
            </label>
            <input
              id="register-name"
              type="text"
              autoComplete="name"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Alex Rivera"
              disabled={isSubmitting}
              className="min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3.5 text-sm text-slate-900 transition-colors placeholder:text-slate-400 focus:border-blue-500 focus:ring-3 focus:ring-blue-500/15 focus:outline-none md:min-h-10 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor="register-email"
              className="mb-1.5 block text-sm font-medium text-slate-800 dark:text-slate-200"
            >
              Email address
            </label>
            <input
              id="register-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              disabled={isSubmitting}
              className="min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3.5 text-sm text-slate-900 transition-colors placeholder:text-slate-400 focus:border-blue-500 focus:ring-3 focus:ring-blue-500/15 focus:outline-none md:min-h-10 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor="register-password"
              className="mb-1.5 block text-sm font-medium text-slate-800 dark:text-slate-200"
            >
              Password
            </label>
            <PasswordInput
              id="register-password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Minimum 8 characters"
              disabled={isSubmitting}
            />
          </div>

          <div>
            <label
              htmlFor="register-confirm-password"
              className="mb-1.5 block text-sm font-medium text-slate-800 dark:text-slate-200"
            >
              Confirm password
            </label>
            <PasswordInput
              id="register-confirm-password"
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="Re-enter your password"
              disabled={isSubmitting}
            />
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span
              className={cn(
                "inline-flex items-center gap-1",
                meetsPasswordLength &&
                  "text-emerald-700 dark:text-emerald-400"
              )}
            >
              <Check className="size-3" />
              8–128 characters
            </span>
            {confirmPassword.length > 0 && (
              <span
                className={cn(
                  "inline-flex items-center gap-1",
                  passwordsMatch
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-slate-500 dark:text-slate-400"
                )}
              >
                <Check className="size-3" />
                Passwords match
              </span>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className={cn(
              "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium shadow-xs transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 focus-visible:outline-none md:min-h-10 dark:focus-visible:ring-offset-slate-950",
              isSubmitting
                ? "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                : "bg-blue-600 text-white hover:bg-blue-700"
            )}
          >
            {isSubmitting && <Loader2 className="size-4 animate-spin" />}
            <span>{isSubmitting ? "Creating account..." : "Create account"}</span>
          </button>
        </form>
      </div>
    </AuthOnboardingLayout>
  );
}
