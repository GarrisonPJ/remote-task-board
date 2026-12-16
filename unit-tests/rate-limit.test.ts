import { describe, it, expect } from "vitest";
import { windowOf } from "@/services/rate-limit.service";

const MINUTE = 60_000;

describe("windowOf", () => {
  it("floors to the start of the fixed window", () => {
    const now = Date.UTC(2026, 11, 16, 10, 7, 30);
    expect(windowOf(now, 15 * MINUTE).start.toISOString()).toBe("2026-12-16T10:00:00.000Z");
    expect(windowOf(now, MINUTE).start.toISOString()).toBe("2026-12-16T10:07:00.000Z");
  });

  it("reports the whole seconds left in the window", () => {
    const now = Date.UTC(2026, 11, 16, 10, 7, 30);
    expect(windowOf(now, 15 * MINUTE).retryAfterSeconds).toBe(7 * 60 + 30);
    expect(windowOf(now + 400, MINUTE).retryAfterSeconds).toBe(30); // 29.6s rounds up
  });

  it("starts a new window exactly on the boundary and never reports less than 1s", () => {
    const boundary = Date.UTC(2026, 11, 16, 10, 15, 0);
    expect(windowOf(boundary, 15 * MINUTE).start.getTime()).toBe(boundary);
    expect(windowOf(boundary, 15 * MINUTE).retryAfterSeconds).toBe(15 * 60);
    expect(windowOf(boundary - 1, 15 * MINUTE).retryAfterSeconds).toBe(1);
  });
});
