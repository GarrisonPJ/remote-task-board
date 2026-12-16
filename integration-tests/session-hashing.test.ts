import { createHash, randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, login, logout, register } from "@/services/auth.service";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

async function loginFresh() {
  const ip = () => `test-${randomUUID()}`;
  const input = { name: "H", email: `hash-${randomUUID()}@example.test`, password: "password123" };
  const { user } = await register(input, ip());
  await prisma.session.deleteMany({ where: { userId: user.id } }); // keep only the login session
  const { sessionToken } = await login(input, ip());
  return { user, token: sessionToken };
}

describe("session tokens are hashed at rest (ADR 0001 amendment)", () => {
  it("the cookie token authenticates after login", async () => {
    const { user, token } = await loginFresh();
    expect((await getCurrentUser(token))?.id).toBe(user.id);
  });

  it("stores sha256(token) as the row id, never the token", async () => {
    const { user, token } = await loginFresh();
    const rows = await prisma.session.findMany({ where: { userId: user.id } });
    expect(rows.map((r) => r.id)).toEqual([sha256(token)]);
    expect(rows[0].id).not.toBe(token);
  });

  it("the stored id is not a usable cookie value", async () => {
    const { user, token } = await loginFresh();
    expect(await getCurrentUser(sha256(token))).toBeNull();
    expect(user).toBeTruthy();
  });

  it("logout with the token deletes the row", async () => {
    const { user, token } = await loginFresh();
    await logout(token);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    expect(await getCurrentUser(token)).toBeNull();
  });
});
