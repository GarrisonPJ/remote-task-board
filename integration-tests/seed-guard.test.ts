import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { prisma } from "@/lib/prisma";
import { createUser } from "./helpers/factories";

describe("prisma/seed.ts guard", () => {
  it("refuses to wipe a database that already has users", async () => {
    const user = await createUser();

    const run = spawnSync("pnpm", ["exec", "tsx", "prisma/seed.ts"], {
      env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
      encoding: "utf8",
    });

    expect(run.status).not.toBe(0);
    expect(run.stderr + run.stdout).toContain("--force");
    expect(await prisma.user.findUnique({ where: { id: user.id } })).not.toBeNull();
  }, 30_000);
});
