import { describe, it, expect, vi, beforeEach } from "vitest";
import { UnauthorizedError } from "@/lib/errors";

const requireUser = vi.fn();
const createApiToken = vi.fn();
const revokeApiToken = vi.fn();
const revalidateApp = vi.fn();

vi.mock("@/lib/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/revalidate-app", () => ({ revalidateApp: () => revalidateApp() }));
vi.mock("@/services/api-token.service", () => ({
  createApiToken: (...a: unknown[]) => createApiToken(...a),
  revokeApiToken: (...a: unknown[]) => revokeApiToken(...a),
}));

import { createApiTokenAction, revokeApiTokenAction } from "@/actions/api-token.actions";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ id: "u1", name: "A", email: "a@test.com" });
});

describe("api token actions", () => {
  it("rejects unauthenticated callers before touching the service", async () => {
    requireUser.mockRejectedValue(new UnauthorizedError());
    const results = await Promise.all([
      createApiTokenAction({ name: "x", access: "READ_ONLY", expiresInDays: 30 }),
      revokeApiTokenAction("t1"),
    ]);
    for (const r of results) expect(r).toMatchObject({ ok: false, error: { code: "UNAUTHORIZED" } });
    expect(createApiToken).not.toHaveBeenCalled();
    expect(revokeApiToken).not.toHaveBeenCalled();
  });

  it.each([
    ["empty name", { name: "   ", access: "READ_ONLY", expiresInDays: 30 }],
    ["too-long name", { name: "x".repeat(61), access: "READ_ONLY", expiresInDays: 30 }],
    ["bad access", { name: "x", access: "ADMIN", expiresInDays: 30 }],
    ["bad expiry", { name: "x", access: "READ_ONLY", expiresInDays: 5 }],
    ["string expiry", { name: "x", access: "READ_ONLY", expiresInDays: "30" }],
  ])("create rejects %s", async (_label, input) => {
    const r = await createApiTokenAction(input as never);
    expect(r).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(createApiToken).not.toHaveBeenCalled();
  });

  it("create trims the name, defaults expiry to 30 and uses the session user", async () => {
    createApiToken.mockResolvedValue({ token: "rtb_x", record: { id: "t" } });
    const r = await createApiTokenAction({ name: "  laptop ", access: "READ_WRITE" } as never);
    expect(r).toEqual({ ok: true, data: { token: "rtb_x", record: { id: "t" } } });
    expect(createApiToken).toHaveBeenCalledWith("u1", {
      name: "laptop",
      access: "READ_WRITE",
      expiresInDays: 30,
    });
    expect(revalidateApp).toHaveBeenCalled();
  });

  it("revoke rejects an empty id and passes the session user otherwise", async () => {
    expect(await revokeApiTokenAction("")).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(revokeApiToken).not.toHaveBeenCalled();
    expect(await revokeApiTokenAction("t1")).toEqual({ ok: true, data: null });
    expect(revokeApiToken).toHaveBeenCalledWith("u1", "t1");
  });
});
