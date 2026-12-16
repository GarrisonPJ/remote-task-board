/**
 * Session helpers — authentication via httpOnly cookies.
 * Reads session_id from cookies → queries Session table → returns user or throws.
 * Called explicitly from route handlers and pages (there is no middleware layer).
 */

import { cache } from "react";
import { cookies } from "next/headers";
import type { UserDTO } from "@/types/domain";
import { UnauthorizedError } from "./errors";
import { getCurrentUser } from "@/services/auth.service";

/**
 * Reads session_id from cookie and returns the authenticated user.
 * Returns null (not throw) when there is no cookie or no valid session, so callers can decide how to
 * handle unauthenticated state. Unexpected errors are not swallowed.
 * Wrapped in React `cache()` so the layout and page of one request share a single lookup.
 */
export const getUserFromSession = cache(async (): Promise<UserDTO | null> => {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get("session_id");
  if (!sessionCookie?.value) return null;

  // Delegates DB logic to auth service (single code path with login/register/logout).
  // Errors (database outage, Next.js internals) propagate; only "no valid session" is null.
  return await getCurrentUser(sessionCookie.value);
});

export async function requireUser() {
  const user = await getUserFromSession();
  if (!user) throw new UnauthorizedError();
  return user;
}
