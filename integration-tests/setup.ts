import { afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { assertTestDatabase } from "./helpers/db-url";

// Second line of defence: the Prisma client used by services must point at a _test DB.
assertTestDatabase(process.env.DATABASE_URL ?? "postgresql://x/unset");

afterAll(async () => {
  await prisma.$disconnect();
});
