import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  assertTestDatabase,
  databaseName,
  resolveTestDatabaseUrl,
  withDatabase,
} from "./helpers/db-url";

function client(url: string) {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

async function ensureDatabase(url: string) {
  const name = databaseName(url);
  const admin = client(withDatabase(url, "postgres"));
  try {
    const rows = await admin.$queryRaw<{ n: number }[]>`
      SELECT 1 AS n FROM pg_database WHERE datname = ${name}`;
    if (rows.length === 0) {
      // name is validated by assertTestDatabase; still quote defensively.
      await admin.$executeRawUnsafe(`CREATE DATABASE "${name.replace(/"/g, '""')}"`);
    }
  } finally {
    await admin.$disconnect();
  }
}

function migrate(url: string) {
  // DATABASE_URL is overridden explicitly: prisma.config.ts loads .env, but
  // process.loadEnvFile never overwrites variables that are already set.
  const res = spawnSync("node_modules/.bin/prisma", ["migrate", "deploy"], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: url },
    encoding: "utf8",
  });
  if (res.status !== 0) {
    throw new Error(`prisma migrate deploy failed:\n${res.stdout}\n${res.stderr}`);
  }
  if (!res.stdout.includes(`"${databaseName(url)}"`)) {
    throw new Error(`prisma migrate did not target "${databaseName(url)}":\n${res.stdout}`);
  }
}

async function truncateAll(url: string) {
  const db = client(url);
  try {
    const tables = await db.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    if (tables.length > 0) {
      const list = tables.map((t) => `"${t.tablename}"`).join(", ");
      await db.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
    }
  } finally {
    await db.$disconnect();
  }
}

export default async function setup() {
  const url = resolveTestDatabaseUrl();
  assertTestDatabase(url); // before anything touches a database
  await ensureDatabase(url);
  migrate(url);
  await truncateAll(url);
}
