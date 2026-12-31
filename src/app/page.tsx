import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AuthLoadingFallback } from "@/components/auth/auth-shell";
import { ChatLayout } from "@/components/layout/chat-layout";
import { getServerSession } from "@/lib/auth-session";

async function ProtectedChatPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  return (
    <ChatLayout
      key={session.user.id}
      user={{
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
        image: session.user.image ?? null,
        role: session.user.role ?? "user",
      }}
    />
  );
}

export default function Home() {
  return (
    <Suspense fallback={<AuthLoadingFallback />}>
      <ProtectedChatPage />
    </Suspense>
  );
}
