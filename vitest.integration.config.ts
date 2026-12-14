import { defineConfig } from "vitest/config";
import path from "path";
import { resolveTestDatabaseUrl } from "./integration-tests/helpers/db-url";

// Services read DATABASE_URL via lib/env.ts, so workers get the test DB URL here.
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["integration-tests/**/*.test.ts"],
    globalSetup: ["./integration-tests/global-setup.ts"],
    setupFiles: ["./integration-tests/setup.ts"],
    env: { DATABASE_URL: resolveTestDatabaseUrl() },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      provider: "v8",
      include: ["services/**/*.ts"],
      exclude: ["**/*.d.ts"],
      reportsDirectory: "coverage/integration",
      reporter: ["text", "text-summary"],
      thresholds: { statements: 91, branches: 88, functions: 90, lines: 93 },
    },
  },
  resolve: { alias: { "@": path.resolve(__dirname) } },
});
