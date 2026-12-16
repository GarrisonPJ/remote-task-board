import { describe, it, expect, vi, beforeEach } from "vitest";

const { cookieGet, getCurrentUser } = vi.hoisted(() => ({
  cookieGet: vi.fn(),
  getCurrentUser: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: cookieGet }) }));
vi.mock("react", () => ({ cache: <T,>(fn: T) => fn }));
vi.mock("@/services/auth.service", () => ({ getCurrentUser }));

import { getUserFromSession } from "@/lib/auth";

describe("getUserFromSession", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns null without a cookie", async () => {
    cookieGet.mockReturnValue(undefined);
    expect(await getUserFromSession()).toBeNull();
  });

  it("returns null when the session is not valid", async () => {
    cookieGet.mockReturnValue({ value: "s1" });
    getCurrentUser.mockResolvedValue(null);
    expect(await getUserFromSession()).toBeNull();
  });

  it("propagates database errors instead of reporting 'not logged in'", async () => {
    cookieGet.mockReturnValue({ value: "s1" });
    const boom = new Error("db down");
    getCurrentUser.mockRejectedValue(boom);
    await expect(getUserFromSession()).rejects.toBe(boom);
  });
});
