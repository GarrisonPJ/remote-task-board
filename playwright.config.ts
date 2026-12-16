import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Load .env like prisma.config.ts. loadEnvFile never overrides variables already set in the environment.
if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  // In CI the "github" reporter annotates retried (flaky) tests.
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }], ["github"]] : "html",
  use: {
    baseURL: "http://localhost:3000",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "pnpm start",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    env: {
      DATABASE_URL: process.env.DATABASE_URL ?? "",
      AI_PROVIDER: "mock",
      RATE_LIMIT_DISABLED: "1", // the suite logs in many times from one IP
    },
  },
});
