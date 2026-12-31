import { AuthenticationRequiredError } from "@/lib/ai/chat-client";
import type { MemoryCategory, UserMemoryItem } from "@/types/chat";

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  if (response.status === 401) {
    throw new AuthenticationRequiredError();
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const errMsg =
      data &&
      typeof data === "object" &&
      "error" in data &&
      typeof (data as { error: unknown }).error === "string"
        ? (data as { error: string }).error
        : `Memory request failed (${response.status}).`;
    throw new Error(errMsg);
  }

  return data as T;
}

export async function fetchUserMemoriesApi(): Promise<{
  memoryEnabled: boolean;
  memories: UserMemoryItem[];
}> {
  const res = await fetch("/api/memories", { cache: "no-store" });
  return parseJsonOrThrow(res);
}

export async function setUserMemoryEnabledApi(
  memoryEnabled: boolean
): Promise<boolean> {
  const res = await fetch("/api/memories", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ memoryEnabled }),
  });
  const data = await parseJsonOrThrow<{ memoryEnabled: boolean }>(res);
  return data.memoryEnabled;
}

export async function createUserMemoryApi(
  content: string,
  category: MemoryCategory = "general"
): Promise<{ memory: UserMemoryItem; created: boolean }> {
  const res = await fetch("/api/memories", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, category }),
  });
  return parseJsonOrThrow(res);
}

export async function updateUserMemoryApi(
  memoryId: string,
  updates: { content?: string; category?: MemoryCategory }
): Promise<UserMemoryItem> {
  const res = await fetch(`/api/memories/${encodeURIComponent(memoryId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  const data = await parseJsonOrThrow<{ memory: UserMemoryItem }>(res);
  return data.memory;
}

export async function deleteUserMemoryApi(memoryId: string): Promise<void> {
  const res = await fetch(`/api/memories/${encodeURIComponent(memoryId)}`, {
    method: "DELETE",
  });
  await parseJsonOrThrow<{ deleted: boolean }>(res);
}

export async function clearAllUserMemoriesApi(): Promise<void> {
  const res = await fetch("/api/memories", {
    method: "DELETE",
  });
  await parseJsonOrThrow<{ cleared: boolean }>(res);
}
