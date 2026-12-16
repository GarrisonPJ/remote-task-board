import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["unit-tests/**/*.test.{ts,tsx}"],
    exclude: ["integration-tests/**", "node_modules/**"],
    env: {
      DATABASE_URL: "postgresql://localhost:5432/test",
    },
    coverage: {
      provider: "v8",
      include: ["lib/**/*.{ts,tsx}", "services/**/*.ts", "schemas/**/*.ts", "actions/**/*.ts"],
      exclude: ["**/*.d.ts", "**/generated/**", "types/**"],
      thresholds: { statements: 46, branches: 45, functions: 43, lines: 48 },
      reporter: ["text", "text-summary", "lcov"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname),
    },
  },
});
