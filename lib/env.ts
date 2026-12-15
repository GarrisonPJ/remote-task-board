import { z } from "zod";

/** Lazily read so importing this module never fails; AI-only code (evals) needs no DATABASE_URL. */
const env = {
  get DATABASE_URL(): string {
    return process.env.DATABASE_URL ?? "";
  },
  get DEEPSEEK_API_KEY(): string {
    return process.env.DEEPSEEK_API_KEY ?? "";
  },
  get NODE_ENV(): "development" | "production" | "test" {
    return (process.env.NODE_ENV ?? "development") as "development" | "production" | "test";
  },
};

/** Fail-fast check for the database path. Called by lib/prisma.ts at import time. */
export function requireDatabaseUrl(): string {
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required but not set.");
  }
  return env.DATABASE_URL;
}

const positiveInt = (fallback: number) =>
  z.coerce.number().int().positive().catch(fallback);

/** Per-user AI request quotas (hour/day windows). Invalid or missing values fall back to defaults. */
export function aiLimits(): { perHour: number; perDay: number } {
  return {
    perHour: positiveInt(20).parse(process.env.AI_REQUESTS_PER_HOUR ?? 20),
    perDay: positiveInt(100).parse(process.env.AI_REQUESTS_PER_DAY ?? 100),
  };
}

const REASONING_EFFORTS = ["none", "low", "medium", "xhigh"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/** AI_REASONING_EFFORT for openai-compatible models; undefined when unset. Throws on invalid values ("high" 500s on the target llama.cpp build). */
export function aiReasoningEffort(): ReasoningEffort | undefined {
  const raw = process.env.AI_REASONING_EFFORT?.trim();
  if (!raw) return undefined;
  if ((REASONING_EFFORTS as readonly string[]).includes(raw)) return raw as ReasoningEffort;
  const hint = raw === "high" ? ' "high" is not supported (llama.cpp returns HTTP 500); use "xhigh" instead.' : "";
  throw new Error(`AI_REASONING_EFFORT must be one of ${REASONING_EFFORTS.join(", ")}.${hint}`);
}

/** Total AI call timeout: AI_TIMEOUT_MS, default 30000, clamped to 5000..180000. */
export function aiTimeoutMs(): number {
  const n = Number(process.env.AI_TIMEOUT_MS);
  if (!process.env.AI_TIMEOUT_MS?.trim() || !Number.isFinite(n)) return 30_000;
  return Math.min(180_000, Math.max(5_000, Math.round(n)));
}

export { env };
