import { existsSync } from "node:fs";

/** Name of the database in a postgres connection URL. */
export function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
}

/** Same URL, different database name. */
export function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${encodeURIComponent(name)}`;
  return u.toString();
}

/**
 * SAFETY GUARD: integration tests migrate and TRUNCATE, so the target
 * database must be explicitly a throwaway `*_test` database.
 */
export function assertTestDatabase(url: string): void {
  const name = databaseName(url);
  if (!name.endsWith("_test")) {
    throw new Error(
      `Refusing to run integration tests: database "${name}" does not end in "_test". ` +
        "Set TEST_DATABASE_URL to a dedicated test database (name must end in _test)."
    );
  }
}

/**
 * TEST_DATABASE_URL if set, otherwise DATABASE_URL (from env or .env)
 * with the database name replaced by `<name>_test`.
 */
export function resolveTestDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  if (!process.env.DATABASE_URL && existsSync(".env")) process.loadEnvFile(".env");
  const dev = process.env.DATABASE_URL;
  if (!dev) {
    throw new Error("Set TEST_DATABASE_URL (or DATABASE_URL) to run integration tests.");
  }
  return withDatabase(dev, `${databaseName(dev)}_test`);
}
