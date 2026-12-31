import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { admin } from "better-auth/plugins/admin";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { sendPasswordResetEmail } from "@/lib/email";

function getRequiredAuthSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error(
      "BETTER_AUTH_SECRET must be configured with at least 32 characters."
    );
  }
  return secret;
}

function isLocalhostUrl(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

function getBaseUrl(): string {
  const vercelEnv = process.env.VERCEL_ENV?.trim();
  const isVercelDeployment = process.env.VERCEL === "1" || Boolean(vercelEnv);
  const configured = process.env.BETTER_AUTH_URL?.trim();

  if (vercelEnv === "preview" && process.env.VERCEL_URL?.trim()) {
    return `https://${process.env.VERCEL_URL.trim()}`;
  }

  if (configured) {
    if (isVercelDeployment && isLocalhostUrl(configured)) {
      console.warn(
        "[auth] BETTER_AUTH_URL points to localhost in a Vercel deployment; falling back to Vercel production URL."
      );
    } else {
      return new URL(configured).origin;
    }
  }

  if (process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`;
  }
  if (process.env.VERCEL_URL?.trim()) {
    return `https://${process.env.VERCEL_URL.trim()}`;
  }
  return "http://localhost:3000";
}

function getTrustedOrigins(): string[] {
  const origins = new Set<string>([getBaseUrl()]);
  if (process.env.NODE_ENV !== "production" && !process.env.VERCEL) {
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
  }
  if (process.env.BETTER_AUTH_URL?.trim() && !process.env.VERCEL) {
    try {
      origins.add(new URL(process.env.BETTER_AUTH_URL.trim()).origin);
    } catch {
      // Ignore malformed env value caught elsewhere.
    }
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()) {
    origins.add(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`);
  }
  if (process.env.VERCEL_URL?.trim()) {
    origins.add(`https://${process.env.VERCEL_URL.trim()}`);
  }
  return Array.from(origins);
}

export function getGoogleOAuthRedirectUri(): string {
  return `${getBaseUrl()}/api/auth/callback/google`;
}

export function isGoogleOAuthConfigured(): boolean {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return Boolean(clientId && clientSecret);
}

function getGoogleProviderConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return undefined;
  }
  return {
    clientId,
    clientSecret,
    prompt: "select_account" as const,
  };
}

const googleProvider = getGoogleProviderConfig();

export const auth = betterAuth({
  appName: "Jezzy AI",
  secret: getRequiredAuthSecret(),
  baseURL: getBaseUrl(),
  trustedOrigins: getTrustedOrigins,
  onAPIError: {
    errorURL: "/login",
  },
  database: drizzleAdapter(getDb(), {
    provider: "pg",
    schema,
    transaction: true,
  }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    resetPasswordTokenExpiresIn: 3600,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url, token }) => {
      await sendPasswordResetEmail({
        toEmail: user.email,
        userName: user.name,
        resetUrl: url,
        token,
      });
    },
  },
  ...(googleProvider
    ? {
        socialProviders: {
          google: googleProvider,
        },
      }
    : {}),
  account: {
    accountLinking: {
      enabled: true,
      trustedProviders: ["google"],
      // Require verified local emails before linking OAuth identities automatically.
      requireLocalEmailVerified: true,
      allowDifferentEmails: false,
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // refresh every 24 hours when active
    cookieCache: {
      enabled: false,
    },
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 60,
    storage: "database",
  },
  advanced: {
    cookiePrefix: "jezzy-ai",
    useSecureCookies: getBaseUrl().startsWith("https://"),
  },
  plugins: [
    admin({
      defaultRole: "user",
      adminRoles: ["admin"],
    }),
    // nextCookies must remain the last plugin in this array.
    nextCookies(),
  ],
});
