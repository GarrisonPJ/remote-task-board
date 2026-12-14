import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { RateLimitError } from "@/lib/errors";
import { mapError } from "@/lib/error-mapping";
import { admitAiRequest, completeAiRequest } from "@/services/ai-usage.service";
import { createUser, expectRejection } from "./helpers/factories";

const HOUR = 3600_000;
const T0 = new Date("2026-06-01T12:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

describe("AI usage quota", () => {
  let userId: string;
  beforeEach(async () => {
    userId = (await createUser()).id;
  });
  const admit = (over: Partial<Parameters<typeof admitAiRequest>[0]> = {}) =>
    admitAiRequest({
      userId,
      projectId: null,
      feature: "draft-tasks",
      model: "m",
      now: T0,
      limits: { perHour: 3, perDay: 100 },
      ...over,
    });

  it("admits up to the hourly limit then rejects with 429 details", async () => {
    const r1 = await admit();
    expect(r1.remaining).toEqual({ hour: 2, day: 99 });
    await admit({ now: at(60_000) });
    await admit({ now: at(120_000) });

    const err = await expectRejection(admit({ now: at(180_000) }));
    expect(err).toBeInstanceOf(RateLimitError);
    const e = err as RateLimitError;
    // Oldest row at T0 expires at T0+1h; now is T0+3min.
    expect(e.retryAfterSeconds).toBe(3600 - 180);
    expect(e.details).toEqual({
      limit: 3,
      window: "hour",
      resetAt: at(HOUR).toISOString(),
    });
    const mapped = mapError(err);
    expect(mapped).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(mapped.headers).toEqual({ "Retry-After": String(3600 - 180) });
    expect(await prisma.aiUsage.count({ where: { userId } })).toBe(3);
  });

  it("daily limit is independent of the hourly limit", async () => {
    const limits = { perHour: 10, perDay: 2 };
    await admit({ limits, now: T0 });
    await admit({ limits, now: at(2 * HOUR) });
    const err = (await expectRejection(admit({ limits, now: at(3 * HOUR) }))) as RateLimitError;
    expect(err).toBeInstanceOf(RateLimitError);
    expect((err.details as { window: string }).window).toBe("day");
    expect(err.retryAfterSeconds).toBe(21 * 3600);
    // After the oldest row leaves the 24h window, admission works again.
    await admit({ limits, now: at(24 * HOUR + 1000) });
  });

  it("window expiry via injected now", async () => {
    for (let i = 0; i < 3; i++) await admit();
    await expectRejection(admit({ now: at(HOUR - 1000) }));
    const ok = await admit({ now: at(HOUR + 1000) });
    expect(ok.remaining.hour).toBe(2);
  });

  it("retryAfterSeconds is at least 1", async () => {
    for (let i = 0; i < 3; i++) await admit();
    const err = (await expectRejection(admit({ now: at(HOUR - 1) }))) as RateLimitError;
    expect(err.retryAfterSeconds).toBe(1);
  });

  it("users are independent", async () => {
    const other = (await createUser()).id;
    for (let i = 0; i < 3; i++) await admit();
    await expectRejection(admit());
    await expect(admit({ userId: other })).resolves.toBeDefined();
  });

  it("uses env defaults when limits are omitted", async () => {
    const r = await admit({ limits: undefined });
    expect(r.remaining.hour).toBe(19);
    expect(r.remaining.day).toBe(99);
  });

  it("concurrent admissions never exceed the limit", async () => {
    const limit = 5;
    const results = await Promise.allSettled(
      Array.from({ length: limit + 5 }, () => admit({ limits: { perHour: limit, perDay: 100 } }))
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(limit);
    expect(rejected).toHaveLength(5);
    for (const r of rejected) {
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(RateLimitError);
    }
    expect(await prisma.aiUsage.count({ where: { userId } })).toBe(limit);
  });

  it("completeAiRequest records outcome once (idempotent)", async () => {
    const { usageId } = await admit();
    await completeAiRequest(usageId, {
      status: "SUCCEEDED",
      inputTokens: 10,
      outputTokens: 20,
      latencyMs: 345,
    });
    await completeAiRequest(usageId, { status: "FAILED", latencyMs: 1, errorCode: "X" });
    const row = await prisma.aiUsage.findUniqueOrThrow({ where: { id: usageId } });
    expect(row).toMatchObject({
      status: "SUCCEEDED",
      inputTokens: 10,
      outputTokens: 20,
      latencyMs: 345,
      errorCode: null,
    });
    expect(row.completedAt).not.toBeNull();
  });

  it("failed attempts still count toward the quota", async () => {
    for (let i = 0; i < 3; i++) {
      const { usageId } = await admit();
      await completeAiRequest(usageId, { status: "FAILED", latencyMs: 5, errorCode: "AI_UNAVAILABLE" });
    }
    const row = await prisma.aiUsage.findFirstOrThrow({ where: { userId } });
    expect(row.errorCode).toBe("AI_UNAVAILABLE");
    await expect(admit()).rejects.toBeInstanceOf(RateLimitError);
  });
});
