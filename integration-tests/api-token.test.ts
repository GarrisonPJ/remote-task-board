import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { AppError, NotFoundError, UnauthorizedError } from "@/lib/errors";
import {
  authenticateApiToken,
  createApiToken,
  listApiTokens,
  revokeApiToken,
} from "@/services/api-token.service";
import { createUser, expectRejection } from "./helpers/factories";

const DAY = 86_400_000;
const T0 = new Date("2026-06-01T12:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const input = (over: Partial<{ name: string; access: "READ_ONLY" | "READ_WRITE"; expiresInDays: 7 | 30 | 90 | 365 }> = {}) => ({
  name: "laptop",
  access: "READ_ONLY" as const,
  expiresInDays: 30 as const,
  ...over,
});
const bearer = (t: string) => `Bearer ${t}`;

async function expect401(p: Promise<unknown>) {
  const e = await expectRejection(p);
  expect(e).toBeInstanceOf(UnauthorizedError);
  expect((e as UnauthorizedError).statusCode).toBe(401);
}

describe("API tokens", () => {
  let userId: string;
  beforeEach(async () => {
    userId = (await createUser()).id;
  });

  it("returns the plaintext once and stores only hash + prefix", async () => {
    const { token, record } = await createApiToken(userId, input(), T0);
    expect(token).toMatch(/^rtb_[A-Za-z0-9_-]{43}$/);
    expect(record.prefix).toBe(token.slice(0, 12));
    expect(record.status).toBe("ACTIVE");
    expect(record.expiresAt).toBe(at(30 * DAY).toISOString());

    const row = await prisma.apiToken.findUniqueOrThrow({ where: { id: record.id } });
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    for (const value of Object.values(row)) {
      expect(String(value)).not.toBe(token);
      if (typeof value === "string") expect(value).not.toContain(token);
    }
  });

  it("authenticates a valid token and returns userId/tokenId/access", async () => {
    const { token, record } = await createApiToken(userId, input({ access: "READ_WRITE" }), T0);
    await expect(authenticateApiToken(bearer(token), at(1000))).resolves.toEqual({
      userId,
      tokenId: record.id,
      access: "READ_WRITE",
    });
    await expect(authenticateApiToken(`bEaReR ${token}`, at(1000))).resolves.toMatchObject({ userId });
  });

  it("rejects malformed headers and wrong tokens with 401", async () => {
    const { token } = await createApiToken(userId, input(), T0);
    const bad: Array<string | null> = [
      null,
      "",
      token,
      `Basic ${token}`,
      "Bearer",
      "Bearer ",
      `Bearer ${token} extra`,
      `Bearer ${token.slice(4)}`,
      "Bearer rtb_doesnotexist",
      `Bearer ${token.slice(0, -1)}x`,
    ];
    for (const header of bad) await expect401(authenticateApiToken(header, at(1000)));
  });

  it("rejects revoked, expired and deleted-user tokens with the same generic error", async () => {
    const a = await createApiToken(userId, input(), T0);
    const b = await createApiToken(userId, input({ expiresInDays: 7 }), T0);
    const other = await createUser();
    const c = await createApiToken(other.id, input(), T0);

    await revokeApiToken(userId, a.record.id, at(1000));
    const errors = [
      await expectRejection(authenticateApiToken(bearer(a.token), at(2000))),
      await expectRejection(authenticateApiToken(bearer(b.token), at(7 * DAY))),
    ];
    await prisma.user.delete({ where: { id: other.id } });
    errors.push(await expectRejection(authenticateApiToken(bearer(c.token), at(2000))));

    for (const e of errors) expect(e).toBeInstanceOf(UnauthorizedError);
    expect(new Set(errors.map((e) => (e as AppError).message)).size).toBe(1);
    // still valid just before expiry
    await expect(authenticateApiToken(bearer(b.token), at(7 * DAY - 1))).resolves.toMatchObject({ userId });
  });

  it("caps active tokens at 10; expired and revoked tokens do not count", async () => {
    const created = [];
    for (let i = 0; i < 10; i++) created.push(await createApiToken(userId, input({ name: `t${i}` }), T0));

    const e = await expectRejection(createApiToken(userId, input(), T0));
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).code).toBe("TOKEN_LIMIT");
    expect((e as AppError).statusCode).toBe(409);

    await revokeApiToken(userId, created[0].record.id, T0);
    await expect(createApiToken(userId, input(), T0)).resolves.toBeDefined();
    await expectRejection(createApiToken(userId, input(), T0));

    // 7-day tokens expire; creating later frees nothing for the 30-day ones but a user with all-expired is fine
    const u2 = (await createUser()).id;
    for (let i = 0; i < 10; i++) await createApiToken(u2, input({ expiresInDays: 7 }), T0);
    await expect(createApiToken(u2, input(), at(8 * DAY))).resolves.toBeDefined();

    // another user's tokens never count
    const u3 = (await createUser()).id;
    await expect(createApiToken(u3, input(), T0)).resolves.toBeDefined();
  });

  it("revoke: other user's/unknown id is NotFound; own is idempotent", async () => {
    const other = await createUser();
    const { record } = await createApiToken(userId, input(), T0);

    expect(await expectRejection(revokeApiToken(other.id, record.id))).toBeInstanceOf(NotFoundError);
    expect(await expectRejection(revokeApiToken(userId, "nope"))).toBeInstanceOf(NotFoundError);
    expect((await listApiTokens(userId, T0))[0].status).toBe("ACTIVE");

    await revokeApiToken(userId, record.id, at(1000));
    const first = await prisma.apiToken.findUniqueOrThrow({ where: { id: record.id } });
    await revokeApiToken(userId, record.id, at(5000));
    const second = await prisma.apiToken.findUniqueOrThrow({ where: { id: record.id } });
    expect(second.revokedAt).toEqual(first.revokedAt);
    expect((await listApiTokens(userId, T0))[0].status).toBe("REVOKED");
  });

  it("list is per-user, newest first, with computed status and no hash or plaintext", async () => {
    const other = await createUser();
    await createApiToken(other.id, input({ name: "theirs" }), T0);
    const a = await createApiToken(userId, input({ name: "a", expiresInDays: 7 }), T0);
    const b = await createApiToken(userId, input({ name: "b" }), at(1000));
    await revokeApiToken(userId, b.record.id, at(2000));

    const list = await listApiTokens(userId, at(8 * DAY));
    expect(list.map((t) => [t.name, t.status])).toEqual([
      ["b", "REVOKED"],
      ["a", "EXPIRED"],
    ]);
    const json = JSON.stringify(list);
    expect(json).not.toContain(a.token);
    expect(json).not.toContain(b.token);
    for (const t of list) expect(Object.keys(t)).not.toContain("tokenHash");
    expect(json).not.toMatch(/[0-9a-f]{64}/);
  });

  it("throttles lastUsedAt to one write per minute", async () => {
    const { token, record } = await createApiToken(userId, input(), T0);
    const lastUsed = async () =>
      (await prisma.apiToken.findUniqueOrThrow({ where: { id: record.id } })).lastUsedAt;

    expect(await lastUsed()).toBeNull();
    await authenticateApiToken(bearer(token), at(1000));
    expect(await lastUsed()).toEqual(at(1000));
    await authenticateApiToken(bearer(token), at(30_000));
    expect(await lastUsed()).toEqual(at(1000));
    await authenticateApiToken(bearer(token), at(62_000));
    expect(await lastUsed()).toEqual(at(62_000));
  });
});
