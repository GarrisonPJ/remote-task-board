import { describe, it, expect } from "vitest";
import { fail } from "@/lib/api-response";
import { RateLimitError, ForbiddenError } from "@/lib/errors";

describe("fail()", () => {
  it("applies Retry-After for RateLimitError", async () => {
    const details = { limit: 3, window: "day" as const, resetAt: "2026-01-01T00:00:00.000Z" };
    const res = fail(new RateLimitError(90, details));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("90");
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: "RATE_LIMITED", details },
    });
  });

  it("adds no extra headers for other errors", () => {
    const res = fail(new ForbiddenError());
    expect(res.status).toBe(403);
    expect(res.headers.get("Retry-After")).toBeNull();
  });
});
