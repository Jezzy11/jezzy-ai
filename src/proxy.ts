import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { sanitizeRedirectPath } from "@/lib/auth-redirect";

const PROTECTED_PATHS = new Set(["/"]);
const GUEST_ONLY_PATHS = new Set(["/login", "/register"]);

function applyNoStorePageHeaders(response: NextResponse): NextResponse {
  response.headers.set(
    "Cache-Control",
    "private, no-store, max-age=0, must-revalidate"
  );
  response.headers.set("Pragma", "no-cache");
  response.headers.append("Vary", "Cookie");
  return response;
}

export async function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;

  const sessionCookie = getSessionCookie(request, {
    cookiePrefix: "jezzy-ai",
  });

  if (PROTECTED_PATHS.has(pathname)) {
    if (!sessionCookie) {
      const loginUrl = new URL("/login", request.url);
      if (pathname !== "/" || search) {
        loginUrl.searchParams.set("redirectTo", `${pathname}${search}`);
      }
      return applyNoStorePageHeaders(NextResponse.redirect(loginUrl));
    }

    const session = await auth.api.getSession({
      headers: request.headers,
    });

    if (!session) {
      const loginUrl = new URL("/login", request.url);
      if (pathname !== "/" || search) {
        loginUrl.searchParams.set("redirectTo", `${pathname}${search}`);
      }
      return applyNoStorePageHeaders(NextResponse.redirect(loginUrl));
    }
  }

  if (GUEST_ONLY_PATHS.has(pathname) && sessionCookie) {
    const session = await auth.api.getSession({
      headers: request.headers,
    });
    if (session) {
      const target = sanitizeRedirectPath(searchParams.get("redirectTo"));
      return applyNoStorePageHeaders(
        NextResponse.redirect(new URL(target, request.url))
      );
    }
  }

  return applyNoStorePageHeaders(NextResponse.next());
}

export const config = {
  matcher: ["/", "/login", "/register"],
};
