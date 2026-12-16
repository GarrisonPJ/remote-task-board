import { describe, it, expect, vi, beforeEach } from "vitest";
import { AppError, UnauthorizedError } from "@/lib/errors";

const requireUser = vi.fn();
const leaveWorkspace = vi.fn();
const redirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});
const revalidateApp = vi.fn();

vi.mock("@/lib/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/revalidate-app", () => ({ revalidateApp: () => revalidateApp() }));
vi.mock("@/services/workspace.service", () => ({
  leaveWorkspace: (...a: unknown[]) => leaveWorkspace(...a),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => redirect(u) }));

import { leaveWorkspaceAction } from "@/actions/workspace.actions";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ id: "u1", name: "A", email: "a@test.com" });
});

describe("leaveWorkspaceAction", () => {
  it("rejects unauthenticated callers before touching the service", async () => {
    requireUser.mockRejectedValue(new UnauthorizedError());
    expect(await leaveWorkspaceAction("w1")).toMatchObject({ ok: false, error: { code: "UNAUTHORIZED" } });
    expect(leaveWorkspace).not.toHaveBeenCalled();
  });

  it("rejects an empty workspace id", async () => {
    expect(await leaveWorkspaceAction("")).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(leaveWorkspace).not.toHaveBeenCalled();
  });

  it("returns the service error (e.g. last owner) without redirecting", async () => {
    leaveWorkspace.mockRejectedValue(new AppError("LAST_OWNER", "Cannot remove the last owner of a workspace.", 400));
    expect(await leaveWorkspaceAction("w1")).toMatchObject({ ok: false, error: { code: "LAST_OWNER" } });
    expect(redirect).not.toHaveBeenCalled();
    expect(revalidateApp).not.toHaveBeenCalled();
  });

  it("leaves as the session user, revalidates and redirects to the dashboard", async () => {
    leaveWorkspace.mockResolvedValue(undefined);
    await expect(leaveWorkspaceAction("w1")).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(leaveWorkspace).toHaveBeenCalledWith("w1", "u1");
    expect(revalidateApp).toHaveBeenCalled();
  });
});
