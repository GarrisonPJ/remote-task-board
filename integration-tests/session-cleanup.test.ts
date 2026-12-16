import { randomUUID } from "node:crypto";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { sha256Hex } from "@/lib/hash";
import { createSession, createUser } from "./helpers/factories";

// Each call gets its own IP so these tests never share rate-limit counters.
const ip = () => `test-${randomUUID()}`;
const HOUR = 60 * 60 * 1000;
const past = () => new Date(Date.now() - HOUR);
const future = () => new Date(Date.now() + 24 * HOUR);
const exists = async (id: string) => (await prisma.session.count({ where: { id } })) === 1;

// ADR 0004: register() and login() fire cleanupExpiredSessions() without awaiting it.
// The hourly throttle lives in module state, so each test imports a fresh copy of the service.
async function freshAuth() {
  vi.resetModules();
  return import("@/services/auth.service");
}

describe("expired-session cleanup (ADR 0004)", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("login() deletes expired sessions and keeps valid ones", async () => {
    const seed = await freshAuth();
    const email = `login-${Date.now()}@example.test`;
    await seed.register({ name: "L", email, password: "password123" }, ip());

    // New module instance = fresh throttle (as in a new process).
    const auth = await freshAuth();
    const bystander = await createUser();
    const expired = await createSession(bystander.id, past());
    const valid = await createSession(bystander.id, future());
    const result = await auth.login({ email, password: "password123" }, ip());

    await vi.waitFor(async () => expect(await exists(expired.id)).toBe(false));
    expect(await exists(valid.id)).toBe(true);
    expect(await exists(sha256Hex(result.sessionToken))).toBe(true);
  });

  it("register() deletes expired sessions and keeps valid ones", async () => {
    const auth = await freshAuth();
    const u = await createUser();
    const expired = await createSession(u.id, past());
    const valid = await createSession(u.id, future());

    const { sessionToken } = await auth.register(
      { name: "R", email: `reg-${Date.now()}@example.test`, password: "password123" },
      ip()
    );

    await vi.waitFor(async () => expect(await exists(expired.id)).toBe(false));
    expect(await exists(valid.id)).toBe(true);
    expect(await exists(sha256Hex(sessionToken))).toBe(true);
  });

  it("failed login attempts still trigger cleanup (it runs first)", async () => {
    const auth = await freshAuth();
    const u = await createUser();
    const expired = await createSession(u.id, past());
    await expect(auth.login({ email: "nobody@example.test", password: "x" }, ip())).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
      statusCode: 401,
    });
    await vi.waitFor(async () => expect(await exists(expired.id)).toBe(false));
  });

  it("the hourly in-process throttle skips a second cleanup", async () => {
    const auth = await freshAuth();
    const u = await createUser();
    const first = await createSession(u.id, past());
    await auth.cleanupExpiredSessions();
    expect(await exists(first.id)).toBe(false);

    const second = await createSession(u.id, past());
    await auth.cleanupExpiredSessions(); // within the hour: no-op
    expect(await exists(second.id)).toBe(true);

    // a fresh process/module (e.g. another serverless instance) cleans it
    const other = await freshAuth();
    await other.cleanupExpiredSessions();
    expect(await exists(second.id)).toBe(false);
  });

  it("getCurrentUser does no cleanup and rejects expired sessions at read time", async () => {
    const auth = await freshAuth();
    const u = await createUser();
    const expired = await createSession(u.id, past());
    const valid = await createSession(u.id, future());

    expect(await auth.getCurrentUser(expired.token)).toBeNull();
    expect(await auth.getCurrentUser(valid.token)).toMatchObject({ id: u.id, email: u.email });
    expect(await auth.getCurrentUser("does-not-exist")).toBeNull();
    // Reading never deletes: the expired row is still there.
    expect(await exists(expired.id)).toBe(true);
  });

  it("logout deletes only the given session", async () => {
    const auth = await freshAuth();
    const u = await createUser();
    const a = await createSession(u.id, future());
    const b = await createSession(u.id, future());
    await auth.logout(a.token);
    expect(await exists(a.id)).toBe(false);
    expect(await exists(b.id)).toBe(true);
  });

  it("login with a wrong password is INVALID_CREDENTIALS and creates no session", async () => {
    const auth = await freshAuth();
    const email = `pw-${Date.now()}@example.test`;
    const { user } = await auth.register({ name: "P", email, password: "password123" }, ip());
    const before = await prisma.session.count({ where: { userId: user.id } });
    await expect(auth.login({ email, password: "wrong-password" }, ip())).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
    });
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(before);
  });
});
