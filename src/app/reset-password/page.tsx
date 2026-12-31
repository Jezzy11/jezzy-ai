import { Suspense } from "react";
import type { Metadata } from "next";
import { AuthLoadingFallback } from "@/components/auth/auth-shell";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";

export const metadata: Metadata = {
  title: "Reset password | Jezzy AI",
  description: "Choose a new password for your Jezzy AI account.",
};

interface ResetPasswordPageProps {
  searchParams: Promise<{
    token?: string | string[];
    error?: string | string[];
  }>;
}

async function ResetPasswordContent({ searchParams }: ResetPasswordPageProps) {
  const params = await searchParams;
  const rawToken = Array.isArray(params.token) ? params.token[0] : params.token;
  const rawError = Array.isArray(params.error) ? params.error[0] : params.error;

  const token = rawToken?.trim() || null;
  const tokenError = rawError?.trim() || null;

  return <ResetPasswordForm token={token} tokenError={tokenError} />;
}

export default function ResetPasswordPage({
  searchParams,
}: ResetPasswordPageProps) {
  return (
    <Suspense fallback={<AuthLoadingFallback />}>
      <ResetPasswordContent searchParams={searchParams} />
    </Suspense>
  );
}
