import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { POST } from "@/app/api/auth/logout/route";
import { createSession, createUser } from "./helpers/factories";

function logoutRequest(sessionId?: string) {
  return new NextRequest("http://localhost:3000/api/auth/logout", {
    method: "POST",
    headers: sessionId ? { cookie: `session_id=${sessionId}` } : {},
  });
}

describe("POST /api/auth/logout", () => {
  it("deletes a valid session and clears the cookie", async () => {
    const user = await createUser();
    const session = await createSession(user.id, new Date(Date.now() + 3_600_000));

    const res = await POST(logoutRequest(session.id));

    expect(res.status).toBe(200);
    expect(res.cookies.get("session_id")?.value).toBe("");
    expect(await prisma.session.findUnique({ where: { id: session.id } })).toBeNull();
  });

  it("clears the cookie and deletes the row for an expired session", async () => {
    const user = await createUser();
    const session = await createSession(user.id, new Date(Date.now() - 3_600_000));

    const res = await POST(logoutRequest(session.id));

    expect(res.status).toBe(200);
    expect(res.cookies.get("session_id")?.value).toBe("");
    expect(await prisma.session.findUnique({ where: { id: session.id } })).toBeNull();
  });

  it("returns 200 and clears the cookie for an unknown or missing session", async () => {
    for (const id of ["does-not-exist", undefined]) {
      const res = await POST(logoutRequest(id));
      expect(res.status).toBe(200);
      expect(res.cookies.get("session_id")?.value).toBe("");
    }
  });
});
