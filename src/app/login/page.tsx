import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthLoadingFallback } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";
import { isGoogleOAuthConfigured } from "@/lib/auth";
import { mapOAuthErrorParam, sanitizeRedirectPath } from "@/lib/auth-redirect";
import { getServerSession } from "@/lib/auth-session";

export const metadata: Metadata = {
  title: "Sign in | Jezzy AI",
  description: "Sign in to access your Jezzy AI workspace.",
};

interface LoginPageProps {
  searchParams: Promise<{
    redirectTo?: string | string[];
    error?: string | string[];
  }>;
}

async function LoginContent({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const rawRedirect = Array.isArray(params.redirectTo)
    ? params.redirectTo[0]
    : params.redirectTo;
  const redirectTo = sanitizeRedirectPath(rawRedirect);
  const initialError = mapOAuthErrorParam(params.error);

  const session = await getServerSession();
  if (session) {
    redirect(redirectTo);
  }

  return (
    <LoginForm
      redirectTo={redirectTo}
      isGoogleConfigured={isGoogleOAuthConfigured()}
      initialError={initialError}
    />
  );
}

export default function LoginPage({ searchParams }: LoginPageProps) {
  return (
    <Suspense fallback={<AuthLoadingFallback />}>
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}
