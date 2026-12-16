import { describe, it, expect, vi, afterEach } from "vitest";
import { ROUTE_TIMEOUT_CAP_MS, streamTimeoutMs } from "@/lib/ai/draft-tasks";

afterEach(() => vi.unstubAllEnvs());

describe("streamTimeoutMs", () => {
  it("is AI_TIMEOUT_MS below the cap", () => {
    vi.stubEnv("AI_TIMEOUT_MS", "20000");
    expect(streamTimeoutMs()).toBe(20_000);
  });

  it("clamps AI_TIMEOUT_MS to the route's maxDuration (60 s) minus 5 s", () => {
    vi.stubEnv("AI_TIMEOUT_MS", "180000");
    expect(streamTimeoutMs()).toBe(55_000);
    expect(ROUTE_TIMEOUT_CAP_MS).toBe(55_000);
  });
});
