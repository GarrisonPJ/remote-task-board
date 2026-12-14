import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { runAction } from "@/lib/action-result";
import { ConflictError, UnauthorizedError } from "@/lib/errors";

describe("runAction", () => {
  it("wraps a resolved value", async () => {
    expect(await runAction(async () => 42)).toEqual({ ok: true, data: 42 });
  });

  it("maps AppError to the shared error contract", async () => {
    const result = await runAction(async () => {
      throw new ConflictError("changed by someone else");
    });
    expect(result).toEqual({
      ok: false,
      error: { code: "CONFLICT", message: "changed by someone else", details: undefined },
    });
  });

  it("maps ZodError to VALIDATION_ERROR with field details", async () => {
    const result = await runAction(async () => z.object({ a: z.string() }).parse({}));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("VALIDATION_ERROR");
      expect(result.error.details).toEqual([{ field: "a", message: expect.any(String) }]);
    }
  });

  it("hides unexpected errors behind a generic message", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runAction(async () => {
      throw new Error("secret stack detail");
    });
    spy.mockRestore();
    expect(result).toEqual({
      ok: false,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Unexpected server error.",
        details: undefined,
      },
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("maps UnauthorizedError", async () => {
    const result = await runAction(async () => {
      throw new UnauthorizedError();
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("UNAUTHORIZED");
  });
});
