/**
 * POST /api/auth/register — User registration.
 * Parses request body, validates via zod, delegates to auth service,
 * and sets httpOnly session cookie.
 */

import { readJson } from "@/lib/read-json";
import { getClientIp } from "@/lib/client-ip";
import { NextRequest, NextResponse } from "next/server";
import { fail } from "@/lib/api-response";
import { registerSchema } from "@/schemas/auth.schema";
import { register } from "@/services/auth.service";
import { SESSION_COOKIE_OPTIONS } from "@/lib/cookie-options";

export async function POST(req: NextRequest) {
  try {
    const body = await readJson(req);
    const input = registerSchema.parse(body);
    const { user, sessionToken } = await register(input, getClientIp(req.headers));

    const response = NextResponse.json(
      { success: true, data: user },
      { status: 201 }
    );
    response.cookies.set("session_id", sessionToken, SESSION_COOKIE_OPTIONS);

    return response;
  } catch (error) {
    return fail(error);
  }
}
