import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { RATE_LIMITS } from "@/lib/constants";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { POST as mcpRoute } from "@/app/api/mcp/route";
import { register } from "@/services/auth.service";
import { createApiToken } from "@/services/api-token.service";
import { hitRateLimit } from "@/services/rate-limit.service";
import { addWorkspaceMemberSchema } from "@/schemas/workspace.schema";
import { addMember } from "@/services/workspace.service";
import { addMembership, createUser, createWorkspace } from "./helpers/factories";

const PASSWORD = "password123";
const uniqueIp = () => `ip-${randomUUID()}`;
const uniqueEmail = () => `hardening-${randomUUID().slice(0, 8)}@example.test`;

function post(path: string, body: unknown, ip: string, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "x-forwarded-for": ip, ...headers },
  });
}
const login = (email: string, password: string, ip: string) =>
  loginRoute(post("/api/auth/login", { email, password }, ip));

/** Uses up a whole window for `key` without going through the (slow) bcrypt path. */
async function exhaust(key: string, { limit, windowMs }: { limit: number; windowMs: number }) {
  for (let i = 0; i < limit; i++) await hitRateLimit(key, limit, windowMs);
}

describe("login rate limits", () => {
  it("blocks the 6th attempt for one email+IP even with the right password; other IPs are unaffected", async () => {
    const email = uniqueEmail();
    const ip = uniqueIp();
    await register({ name: "Victim", email, password: PASSWORD }, uniqueIp());

    for (let i = 0; i < RATE_LIMITS.loginFailure.limit; i++) {
      expect((await login(email, "wrong-password", ip)).status).toBe(401);
    }
    const blocked = await login(email, PASSWORD, ip);
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);

    expect((await login(email, PASSWORD, uniqueIp())).status).toBe(200);
  });

  it("successful logins do not count towards the failure limit", async () => {
    const email = uniqueEmail();
    const ip = uniqueIp();
    await register({ name: "Shared", email, password: PASSWORD }, uniqueIp());

    for (let i = 0; i < RATE_LIMITS.loginFailure.limit + 1; i++) {
      expect((await login(email, PASSWORD, ip)).status).toBe(200);
    }
    expect((await login(email, "wrong-password", ip)).status).toBe(401);
    expect((await login(email, PASSWORD, ip)).status).toBe(200);
  });

  it("limits login requests per IP", async () => {
    const ip = uniqueIp();
    await exhaust(`login-ip:${ip}`, RATE_LIMITS.loginIp);
    const res = await login(uniqueEmail(), PASSWORD, ip);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).not.toBeNull();
  });
});

describe("register rate limit", () => {
  it("limits registrations per IP", async () => {
    const ip = uniqueIp();
    await exhaust(`register-ip:${ip}`, RATE_LIMITS.registerIp);
    const res = await registerRoute(
      post("/api/auth/register", { name: "N", email: uniqueEmail(), password: PASSWORD }, ip)
    );
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe("RATE_LIMITED");
  });
});

describe("MCP rate limit", () => {
  it("limits requests per API token", async () => {
    const user = await createUser();
    const { token, record } = await createApiToken(user.id, { name: "t", access: "READ_ONLY", expiresInDays: 7 });
    await exhaust(`mcp-token:${record.id}`, RATE_LIMITS.mcpToken);
    const res = await mcpRoute(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        body: "{}",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      })
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).not.toBeNull();
  });
});

describe("rate limit cleanup", () => {
  it("expired-session cleanup also deletes counters older than a day", async () => {
    const day = 24 * 60 * 60 * 1000;
    const key = `cleanup-${randomUUID()}`;
    await prisma.rateLimit.createMany({
      data: [
        { key, windowStart: new Date(Date.now() - 2 * day), count: 1 },
        { key, windowStart: new Date(Date.now() - 60_000), count: 1 },
      ],
    });
    vi.resetModules(); // fresh hourly throttle
    const { cleanupExpiredSessions } = await import("@/services/auth.service");
    await cleanupExpiredSessions();
    expect(await prisma.rateLimit.count({ where: { key } })).toBe(1);
  });
});

describe("login timing", () => {
  it("an unknown email still costs a bcrypt comparison against a cost-12 hash", async () => {
    const compare = vi.spyOn(bcrypt, "compare");
    try {
      const res = await login(uniqueEmail(), PASSWORD, uniqueIp());
      expect(res.status).toBe(401);
      expect(compare).toHaveBeenCalledTimes(1);
      expect(compare.mock.calls[0][1]).toMatch(/^\$2[aby]\$12\$/);
    } finally {
      compare.mockRestore();
    }
  });
});

describe("email normalization", () => {
  it("a mixed-case email registers and logs in as lowercase; addMember finds it with any case", async () => {
    const lower = uniqueEmail();
    const mixed = `  ${lower.toUpperCase()} `;

    const registered = await registerRoute(
      post("/api/auth/register", { name: "Mixed", email: mixed, password: PASSWORD }, uniqueIp())
    );
    expect(registered.status).toBe(201);
    expect((await registered.json()).data.email).toBe(lower);
    expect((await prisma.user.findUnique({ where: { email: lower } }))?.email).toBe(lower);

    expect((await login(lower.toUpperCase(), PASSWORD, uniqueIp())).status).toBe(200);

    const owner = await createUser();
    const workspace = await createWorkspace();
    await addMembership(workspace.id, owner.id, "OWNER");
    const input = addWorkspaceMemberSchema.parse({ email: ` ${lower.toUpperCase()}`, role: "VIEWER" });
    await addMember(workspace.id, input, owner.id);
    expect(await prisma.workspaceMember.count({ where: { workspaceId: workspace.id } })).toBe(2);
  });
});

describe("request size and password length", () => {
  const big = "x".repeat(64 * 1024 + 1);

  it("413 when a JSON body is over 64 KB, whether or not Content-Length is declared", async () => {
    const noHeader = await registerRoute(post("/api/auth/register", { name: big }, uniqueIp()));
    expect(noHeader.status).toBe(413);
    expect((await noHeader.json()).error.code).toBe("PAYLOAD_TOO_LARGE");

    const declared = await registerRoute(
      post("/api/auth/register", {}, uniqueIp(), { "content-length": String(big.length) })
    );
    expect(declared.status).toBe(413);
  });

  it("413 when the MCP request declares more than 256 KB", async () => {
    const res = await mcpRoute(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        body: "{}",
        headers: { "content-length": String(256 * 1024 + 1) },
      })
    );
    expect(res.status).toBe(413);
  });

  it("rejects a password longer than 72 bytes, which bcrypt would silently truncate", async () => {
    const res = await registerRoute(
      post(
        "/api/auth/register",
        { name: "Long", email: uniqueEmail(), password: "é".repeat(37) }, // 37 chars, 74 bytes
        uniqueIp()
      )
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
  });
});
