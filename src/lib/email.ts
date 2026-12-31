export interface PasswordResetEmailPayload {
  toEmail: string;
  userName: string;
  resetUrl: string;
  token: string;
}

const RESEND_API_ENDPOINT = "https://api.resend.com/emails";
const EMAIL_SEND_TIMEOUT_MS = 10_000;

export class EmailDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeResetUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new EmailDeliveryError("Invalid password reset URL protocol.");
  }
  return parsed.toString();
}

export function buildPasswordResetEmailContent(input: {
  userName: string;
  resetUrl: string;
}): { subject: string; text: string; html: string } {
  const safeName = input.userName.trim() || "there";
  const safeUrl = sanitizeResetUrl(input.resetUrl);

  const subject = "Reset your Jezzy AI password";
  const text = [
    `Hi ${safeName},`,
    "",
    "We received a request to reset your Jezzy AI password.",
    "Open the link below within 60 minutes to choose a new password:",
    "",
    safeUrl,
    "",
    "If you did not request a password reset, you can safely ignore this email.",
  ].join("\n");

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:32px;">
      <tr>
        <td>
          <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;color:#0f172a;">Reset your Jezzy AI password</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">Hi ${escapeHtml(safeName)},</p>
          <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#334155;">
            We received a request to reset your password. Click the button below within 60 minutes to set a new password.
          </p>
          <p style="margin:0 0 24px;">
            <a href="${escapeHtml(safeUrl)}" style="display:inline-block;padding:12px 20px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">
              Reset Password
            </a>
          </p>
          <p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:#64748b;">
            If the button does not work, copy and paste this link into your browser:
          </p>
          <p style="margin:0 0 20px;font-size:12px;line-height:1.5;word-break:break-all;color:#475569;">
            ${escapeHtml(safeUrl)}
          </p>
          <p style="margin:0;font-size:13px;line-height:1.5;color:#64748b;">
            If you did not request this change, you can safely ignore this email.
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

/**
 * Checks whether a transactional email provider (Resend) is configured on the server.
 */
export function isPasswordResetEmailConfigured(): boolean {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromAddress = process.env.EMAIL_FROM?.trim();
  return Boolean(apiKey && fromAddress);
}

/**
 * Sends a transactional password-reset email through Resend using server-side
 * credentials. Never logs tokens, reset URLs, or API keys.
 */
export async function sendPasswordResetEmail(
  payload: PasswordResetEmailPayload,
  fetchImpl: typeof fetch = fetch
): Promise<{ delivered: boolean }> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromAddress = process.env.EMAIL_FROM?.trim();

  if (!apiKey || !fromAddress) {
    console.warn(
      "[auth/email] Password reset requested, but RESEND_API_KEY / EMAIL_FROM are not configured on the server."
    );
    return { delivered: false };
  }

  if (
    process.env.VERCEL_ENV === "production" &&
    fromAddress.toLowerCase().includes("@resend.dev")
  ) {
    console.warn(
      "[auth/email] EMAIL_FROM is still using @resend.dev in production. Verify a custom sending domain in Resend to deliver emails to all users."
    );
  }

  // Never log payload.token or payload.resetUrl.
  void payload.token;
  const { subject, text, html } = buildPasswordResetEmailContent({
    userName: payload.userName,
    resetUrl: payload.resetUrl,
  });

  const res = await fetchImpl(RESEND_API_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromAddress,
      to: [payload.toEmail],
      subject,
      html,
      text,
    }),
    signal: AbortSignal.timeout(EMAIL_SEND_TIMEOUT_MS),
  }).catch((error) => {
    console.error(
      "[auth/email] Network error while sending password reset email:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return null;
  });

  if (!res) {
    return { delivered: false };
  }

  if (!res.ok) {
    console.error(
      `[auth/email] Resend email delivery failed with status ${res.status}.`
    );
    return { delivered: false };
  }

  return { delivered: true };
}
