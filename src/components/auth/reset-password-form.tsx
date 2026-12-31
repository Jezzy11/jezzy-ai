"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import {
  AuthRecoveryLayout,
  PasswordInput,
} from "@/components/auth/auth-shell";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

interface ResetPasswordFormProps {
  token: string | null;
  tokenError: string | null;
}

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

export function ResetPasswordForm({
  token,
  tokenError,
}: ResetPasswordFormProps) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const hasInvalidToken = !token || Boolean(tokenError);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (!token) {
      setErrorMessage("A valid password reset token is required.");
      return;
    }

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage(
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`
      );
      return;
    }

    if (newPassword.length > MAX_PASSWORD_LENGTH) {
      setErrorMessage(
        `Password must be ${MAX_PASSWORD_LENGTH} characters or fewer.`
      );
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage("Passwords do not match.");
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await authClient.resetPassword({
        newPassword,
        token,
      });

      if (result.error) {
        setErrorMessage(
          result.error.message ||
            "This password reset link is invalid or has expired."
        );
        return;
      }

      setIsSuccess(true);
      setNewPassword("");
      setConfirmPassword("");
    } catch {
      setErrorMessage(
        "Unable to reset your password right now. Please try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthRecoveryLayout
      title="Set a new password"
      subtitle="Choose a strong password for your Jezzy AI account."
      footer={
        <p>
          <Link
            href="/login"
            className="font-medium text-blue-600 hover:text-blue-700 hover:underline dark:text-blue-400 dark:hover:text-blue-300"
          >
            Back to sign in
          </Link>
        </p>
      }
    >
      {hasInvalidToken ? (
        <div className="space-y-4">
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400" />
            <span>
              {tokenError
                ? "This password reset link is invalid or has expired. Please request a new reset link."
                : "Missing password reset token. Open the link from your reset request or request a new one."}
            </span>
          </div>

          <Link
            href="/forgot-password"
            className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white shadow-xs transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none md:min-h-10"
          >
            Request new reset link
          </Link>
        </div>
      ) : isSuccess ? (
        <div className="space-y-4">
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
          >
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>
              Your password has been updated. You can now sign in with your new
              password.
            </span>
          </div>

          <Link
            href="/login"
            className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white shadow-xs transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none md:min-h-10"
          >
            Continue to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="reset-password"
              className="mb-1.5 block text-sm font-medium text-slate-800 dark:text-slate-200"
            >
              New password
            </label>
            <PasswordInput
              id="reset-password"
              autoComplete="new-password"
              required
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder="At least 8 characters"
              disabled={isSubmitting}
            />
          </div>

          <div>
            <label
              htmlFor="reset-confirm-password"
              className="mb-1.5 block text-sm font-medium text-slate-800 dark:text-slate-200"
            >
              Confirm new password
            </label>
            <PasswordInput
              id="reset-confirm-password"
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="Re-enter your new password"
              disabled={isSubmitting}
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className={cn(
              "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium shadow-xs transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 focus-visible:outline-none md:min-h-10 dark:focus-visible:ring-offset-slate-900",
              isSubmitting
                ? "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                : "bg-blue-600 text-white hover:bg-blue-700"
            )}
          >
            {isSubmitting && <Loader2 className="size-4 animate-spin" />}
            <span>{isSubmitting ? "Updating password..." : "Update password"}</span>
          </button>
        </form>
      )}
    </AuthRecoveryLayout>
  );
}
