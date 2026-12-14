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

export { env };
