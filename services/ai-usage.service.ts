/**
 * AiUsageService — Postgres-backed per-user quota for AI requests.
 * Every admitted attempt counts (including failed ones); rejected attempts insert nothing.
 */

import { prisma } from "@/lib/prisma";
import { RateLimitError } from "@/lib/errors";
import { aiLimits } from "@/lib/env";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type AdmitAiRequestInput = {
  userId: string;
  projectId: string | null;
  feature: "draft-tasks";
  model: string;
  now?: Date;
  limits?: { perHour: number; perDay: number };
};

export type CompleteAiRequestInput = {
  status: "SUCCEEDED" | "FAILED" | "ABORTED";
  inputTokens?: number;
  outputTokens?: number;
  latencyMs: number;
  /** Executed read-only tool calls; omit when no tools were offered. */
  toolCalls?: number;
  errorCode?: string;
};

type Window = { name: "hour" | "day"; ms: number; limit: number };

/**
 * Atomically checks the user's hourly/daily quota and records a PENDING row.
 * A per-user advisory lock serialises concurrent admissions so the limit is exact.
 * Throws RateLimitError when a limit is reached.
 */
export async function admitAiRequest(
  input: AdmitAiRequestInput
): Promise<{ usageId: string; remaining: { hour: number; day: number } }> {
  const { userId, projectId, feature, model } = input;
  const now = input.now ?? new Date();
  const limits = input.limits ?? aiLimits();
  const windows: Window[] = [
    { name: "hour", ms: HOUR_MS, limit: limits.perHour },
    { name: "day", ms: DAY_MS, limit: limits.perDay },
  ];

  return prisma.$transaction(async (tx) => {
    const lockKey = `ai:${userId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

    const counts: number[] = [];
    let blocked: { window: Window; resetAt: Date } | null = null;

    for (const w of windows) {
      const since = new Date(now.getTime() - w.ms);
      const where = { userId, createdAt: { gt: since } };
      const count = await tx.aiUsage.count({ where });
      counts.push(count);
      if (count >= w.limit) {
        const oldest = await tx.aiUsage.findFirst({
          where,
          orderBy: { createdAt: "asc" },
          select: { createdAt: true },
        });
        const resetAt = new Date((oldest?.createdAt ?? now).getTime() + w.ms);
        // Report the window that clears last (the one the caller must actually wait for).
        if (!blocked || resetAt > blocked.resetAt) blocked = { window: w, resetAt };
      }
    }

    if (blocked) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((blocked.resetAt.getTime() - now.getTime()) / 1000)
      );
      throw new RateLimitError(retryAfterSeconds, {
        limit: blocked.window.limit,
        window: blocked.window.name,
        resetAt: blocked.resetAt.toISOString(),
      });
    }

    const row = await tx.aiUsage.create({
      data: { userId, projectId, feature, model, createdAt: now },
      select: { id: true },
    });

    return {
      usageId: row.id,
      remaining: {
        hour: limits.perHour - counts[0] - 1,
        day: limits.perDay - counts[1] - 1,
      },
    };
  });
}

/** Records the outcome of an admitted request. Idempotent: only PENDING rows are updated. */
export async function completeAiRequest(
  usageId: string,
  result: CompleteAiRequestInput
): Promise<void> {
  await prisma.aiUsage.updateMany({
    where: { id: usageId, status: "PENDING" },
    data: {
      status: result.status,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      latencyMs: result.latencyMs,
      toolCalls: result.toolCalls,
      errorCode: result.errorCode,
      completedAt: new Date(),
    },
  });
}
