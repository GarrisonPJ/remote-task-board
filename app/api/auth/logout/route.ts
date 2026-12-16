/**
 * POST /api/auth/logout
 *
 * Clears the session: deletes the session row (if any) and the cookie.
 * Works for expired or unknown sessions too, so a stale cookie can always be cleared.
 */

import { NextRequest, NextResponse } from "next/server";
import { fail } from "@/lib/api-response";
import { logout } from "@/services/auth.service";
import { SESSION_COOKIE_OPTIONS } from "@/lib/cookie-options";

export async function POST(req: NextRequest) {
  try {
    const sessionToken = req.cookies.get("session_id")?.value;
    if (sessionToken) await logout(sessionToken);

    const response = NextResponse.json(
      { success: true, data: null },
      { status: 200 }
    );

    response.cookies.set("session_id", "", { ...SESSION_COOKIE_OPTIONS, maxAge: 0 });

    return response;
  } catch (error) {
    return fail(error);
  }
}
