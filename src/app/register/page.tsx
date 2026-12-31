import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthLoadingFallback } from "@/components/auth/auth-shell";
import { RegisterForm } from "@/components/auth/register-form";
import { isGoogleOAuthConfigured } from "@/lib/auth";
import { mapOAuthErrorParam, sanitizeRedirectPath } from "@/lib/auth-redirect";
import { getServerSession } from "@/lib/auth-session";

export const metadata: Metadata = {
  title: "Create account | Jezzy AI",
  description: "Create a Jezzy AI account to start chatting.",
};

interface RegisterPageProps {
  searchParams: Promise<{
    redirectTo?: string | string[];
    error?: string | string[];
  }>;
}

async function RegisterContent({ searchParams }: RegisterPageProps) {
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
    <RegisterForm
      redirectTo={redirectTo}
      isGoogleConfigured={isGoogleOAuthConfigured()}
      initialError={initialError}
    />
  );
}

export default function RegisterPage({ searchParams }: RegisterPageProps) {
  return (
    <Suspense fallback={<AuthLoadingFallback />}>
      <RegisterContent searchParams={searchParams} />
    </Suspense>
  );
}
