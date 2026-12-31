import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { AuthLoadingFallback } from "@/components/auth/auth-shell";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { isPasswordResetEmailConfigured } from "@/lib/email";

export const metadata: Metadata = {
  title: "Forgot password | Jezzy AI",
  description: "Request a password reset for your Jezzy AI account.",
};

async function ForgotPasswordContent() {
  await connection();
  const isEmailDeliveryConfigured = isPasswordResetEmailConfigured();
  return (
    <ForgotPasswordForm
      isEmailDeliveryConfigured={isEmailDeliveryConfigured}
    />
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense fallback={<AuthLoadingFallback />}>
      <ForgotPasswordContent />
    </Suspense>
  );
}
