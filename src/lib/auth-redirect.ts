const AUTH_PAGES = new Set([
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
]);

/**
 * Sanitizes redirect query targets to prevent open-redirect vulnerabilities
 * and login/register redirect loops.
 */
export function sanitizeRedirectPath(
  rawTarget: string | null | undefined,
  fallback = "/"
): string {
  if (!rawTarget) return fallback;
  const trimmed = rawTarget.trim();

  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    trimmed.includes("\r") ||
    trimmed.includes("\n")
  ) {
    return fallback;
  }

  const pathnameOnly = trimmed.split("?")[0]?.split("#")[0] ?? "";
  if (AUTH_PAGES.has(pathnameOnly)) {
    return fallback;
  }

  return trimmed;
}

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  access_denied: "Google sign-in was cancelled.",
  account_not_linked:
    "This Google account could not be linked automatically because an unverified account already uses that email address. Please sign in with your email and password.",
  unable_to_link_account:
    "This Google account could not be linked automatically because an unverified account already uses that email address. Please sign in with your email and password.",
  account_already_linked_to_different_user:
    "This Google account is already linked to a different Jezzy AI account.",
  email_does_not_match:
    "The Google account email address does not match the current account.",
  email_not_found:
    "Google did not provide an email address for this account.",
  email_not_verified:
    "Your Google account email address must be verified before signing in.",
  state_mismatch:
    "Your sign-in session expired or did not match. Please try signing in with Google again from the configured app URL.",
  state_not_found:
    "Your sign-in session expired before Google returned. Please try again.",
  please_restart_the_process:
    "Your sign-in session expired. Please start Google sign-in again.",
  no_code: "Google did not return an authorization code. Please try again.",
  invalid_code:
    "The Google authorization code was invalid or expired. Please try again.",
  oauth_provider_not_found:
    "Google sign-in is not configured on the server yet.",
  oauth_error: "Google sign-in could not be completed. Please try again.",
};

export function mapOAuthErrorParam(
  rawError: string | string[] | null | undefined
): string | null {
  const code = Array.isArray(rawError) ? rawError[0] : rawError;
  const normalized = code?.trim().toLowerCase();
  if (!normalized) return null;
  return (
    OAUTH_ERROR_MESSAGES[normalized] ??
    "Authentication could not be completed. Please try again."
  );
}
