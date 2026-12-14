import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/prisma";
import { ConflictError } from "@/lib/errors";
import { mapError } from "@/lib/error-mapping";
import * as taskService from "@/services/task.service";
import { createTask, createWorld, expectRejection } from "./helpers/factories";

const logsFor = (taskId: string) =>
  prisma.activityLog.findMany({ where: { taskId, action: "STATUS_CHANGED" } });

/** Number of backends currently blocked waiting on a row/transaction lock. */
async function blockedBackends() {
  const rows = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock'`;
  return Number(rows[0].n);
}

async function waitFor(pred: () => Promise<boolean>, ms = 10_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await pred()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out waiting for condition");
}

describe("optimistic concurrency for task status (ADR 0003)", () => {
  it("two concurrent updates from the same prior status: exactly one wins, loser is ConflictError, one log row", async () => {
    const w = await createWorld();
    const t = await createTask(w.project.id, w.owner.id);

    // Hold a row lock so both requests read TODO and then queue on their conditional UPDATE.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const lockAcquired = new Promise<void>((r) => (locked = r));
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${t.id} FOR UPDATE`;
        locked();
        await gate;
      },
      { timeout: 30_000 }
    );
    await lockAcquired;

    const a = taskService.updateTaskStatus(t.id, { status: "IN_PROGRESS" }, w.owner.id);
    const b = taskService.updateTaskStatus(t.id, { status: "CANCELED" }, w.owner.id);
    const settledP = Promise.allSettled([a, b]);

    await waitFor(async () => (await blockedBackends()) >= 2);
    release();
    await holder;
    const results = await settledP;

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictError);
    expect(mapError(rejected[0].reason)).toMatchObject({ status: 409, code: "CONFLICT" });

    const final = await prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    const logs = await logsFor(t.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ fromStatus: "TODO", toStatus: final.status, actorId: w.owner.id });
  });

  it("unsynchronised race with the same target: exactly one succeeds and exactly one log exists", async () => {
    const w = await createWorld();
    const t = await createTask(w.project.id, w.owner.id);
    const results = await Promise.allSettled([
      taskService.updateTaskStatus(t.id, { status: "IN_PROGRESS" }, w.owner.id),
      taskService.updateTaskStatus(t.id, { status: "IN_PROGRESS" }, w.owner.id),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const loser = results.find((r): r is PromiseRejectedResult => r.status === "rejected")!;
    // Depending on timing the loser either lost the conditional write (409) or
    // re-read the new status and found IN_PROGRESS -> IN_PROGRESS invalid (400).
    expect(["CONFLICT", "INVALID_TRANSITION"]).toContain(mapError(loser.reason).code);
    expect(await logsFor(t.id)).toHaveLength(1);
  });

  it("stale update: status changed after the request read it -> ConflictError, no log row", async () => {
    const w = await createWorld();
    const t = await createTask(w.project.id, w.owner.id);

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const lockAcquired = new Promise<void>((r) => (locked = r));
    // The blocker itself changes the status (like a concurrent request that won).
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${t.id} FOR UPDATE`;
        locked();
        await gate;
        await tx.task.update({ where: { id: t.id }, data: { status: "CANCELED" } });
      },
      { timeout: 30_000 }
    );
    await lockAcquired;

    const stale = taskService.updateTaskStatus(t.id, { status: "IN_PROGRESS" }, w.owner.id);
    const assertion = expectRejection(stale);
    await waitFor(async () => (await blockedBackends()) >= 1);
    release();
    await holder;

    const err = await assertion;
    expect(err).toBeInstanceOf(ConflictError);
    expect(mapError(err)).toMatchObject({ status: 409, code: "CONFLICT" });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("CANCELED");
    expect(await logsFor(t.id)).toHaveLength(0);
  });

  it("sequential valid transitions each write one log with the right from/to", async () => {
    const w = await createWorld();
    const t = await createTask(w.project.id, w.owner.id);
    for (const s of ["IN_PROGRESS", "IN_REVIEW", "DONE"] as const) {
      await taskService.updateTaskStatus(t.id, { status: s }, w.owner.id);
    }
    const logs = (await logsFor(t.id)).sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime());
    expect(logs.map((l) => [l.fromStatus, l.toStatus])).toEqual([
      ["TODO", "IN_PROGRESS"],
      ["IN_PROGRESS", "IN_REVIEW"],
      ["IN_REVIEW", "DONE"],
    ]);
  });
});
