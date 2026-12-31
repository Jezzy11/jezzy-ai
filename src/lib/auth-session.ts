import { headers } from "next/headers";
import { auth } from "@/lib/auth";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
}

/**
 * Verifies the active session against PostgreSQL inside Server Components.
 */
export async function getServerSession() {
  return auth.api.getSession({
    headers: await headers(),
  });
}

/**
 * Verifies the active session against PostgreSQL inside Route Handlers.
 */
export async function getRequestSession(req: Request) {
  return auth.api.getSession({
    headers: req.headers,
  });
}
