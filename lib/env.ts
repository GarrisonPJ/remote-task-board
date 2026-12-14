import { z } from "zod";

const env = {
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY ?? "",
  NODE_ENV: (process.env.NODE_ENV ?? "development") as
    | "development"
    | "production"
    | "test",
} as const;

function validateEnv(): void {
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required but not set.");
  }
}

validateEnv();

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
