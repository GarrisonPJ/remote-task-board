/**
 * RateLimitService — fixed-window counters in Postgres (ADR 0010).
 * The app runs on several serverless instances and has no Redis, so counters live in the database.
 */

import { prisma } from "@/lib/prisma";
import { RateLimitError } from "@/lib/errors";

/** Start of the fixed window containing `nowMs`, and the whole seconds left in it (at least 1). */
export function windowOf(nowMs: number, windowMs: number) {
  const startMs = Math.floor(nowMs / windowMs) * windowMs;
  return {
    start: new Date(startMs),
    retryAfterSeconds: Math.max(1, Math.ceil((startMs + windowMs - nowMs) / 1000)),
  };
}

const disabled = () => process.env.RATE_LIMIT_DISABLED === "1"; // e2e suite logs in many times from one IP

/** Counts one hit atomically and throws RATE_LIMITED (429) once the window's count exceeds `limit`. */
export async function hitRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: Date = new Date()
): Promise<void> {
  if (disabled()) return;
  const { start, retryAfterSeconds } = windowOf(now.getTime(), windowMs);
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" ("key", "windowStart", "count")
    VALUES (${key}, ${start}, 1)
    ON CONFLICT ("key", "windowStart") DO UPDATE SET "count" = "RateLimit"."count" + 1
    RETURNING "count"`;
  if (rows[0].count > limit) throw new RateLimitError(retryAfterSeconds);
}

/** Throws RATE_LIMITED when the current window is already full, without counting. */
export async function peekRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: Date = new Date()
): Promise<void> {
  if (disabled()) return;
  const { start, retryAfterSeconds } = windowOf(now.getTime(), windowMs);
  const row = await prisma.rateLimit.findUnique({
    where: { key_windowStart: { key, windowStart: start } },
    select: { count: true },
  });
  if (row && row.count >= limit) throw new RateLimitError(retryAfterSeconds);
}
