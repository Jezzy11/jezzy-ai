export const ACTIVE_CONVERSATION_KEY_PREFIX = "jezzy-ai:active-conv:";
const AUTH_SYNC_CHANNEL = "jezzy-ai:auth-sync";

export type AuthSyncEvent = "sign-in" | "sign-out";

export function getActiveSessionConversationKey(userId: string): string {
  return `${ACTIVE_CONVERSATION_KEY_PREFIX}${userId}`;
}

/**
 * Removes every per-user active conversation pointer from sessionStorage
 * so signing out or switching accounts never restores another session's selection.
 */
export function clearAllActiveSessionConversationIds(): void {
  if (typeof window === "undefined") return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (key && key.startsWith(ACTIVE_CONVERSATION_KEY_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors gracefully.
  }
}

/**
 * Removes active-conversation session pointers belonging to any other userId.
 */
export function clearOtherUsersActiveSessionConversationIds(
  currentUserId: string
): void {
  if (typeof window === "undefined") return;
  const currentKey = getActiveSessionConversationKey(currentUserId);
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (
        key &&
        key.startsWith(ACTIVE_CONVERSATION_KEY_PREFIX) &&
        key !== currentKey
      ) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors gracefully.
  }
}

export function notifyAuthStateChanged(type: AuthSyncEvent): void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return;
  }
  try {
    const channel = new BroadcastChannel(AUTH_SYNC_CHANNEL);
    channel.postMessage({ type });
    channel.close();
  } catch {
    // Ignore BroadcastChannel errors gracefully.
  }
}

export function subscribeToAuthStateChanges(
  onEvent: (type: AuthSyncEvent) => void
): () => void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return () => {};
  }

  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(AUTH_SYNC_CHANNEL);
    channel.onmessage = (event: MessageEvent<{ type?: unknown }>) => {
      if (event.data?.type === "sign-in" || event.data?.type === "sign-out") {
        onEvent(event.data.type);
      }
    };
  } catch {
    return () => {};
  }

  return () => {
    try {
      channel?.close();
    } catch {
      // Ignore close errors gracefully.
    }
  };
}
