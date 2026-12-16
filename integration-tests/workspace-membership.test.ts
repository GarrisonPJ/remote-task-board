import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/prisma";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import * as workspaceService from "@/services/workspace.service";
import {
  addMembership,
  createProject,
  createTask,
  createUser,
  createWorkspace,
  expectRejection,
} from "./helpers/factories";

/** Number of backends currently blocked waiting on a lock (row or advisory). */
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

/** A workspace with exactly two OWNERs. */
async function twoOwnerWorkspace() {
  const [a, b] = await Promise.all([createUser(), createUser()]);
  const workspace = await createWorkspace();
  const [rowA, rowB] = await Promise.all([
    addMembership(workspace.id, a.id, "OWNER"),
    addMembership(workspace.id, b.id, "OWNER"),
  ]);
  return { workspace, a, b, rowA, rowB };
}

/**
 * Runs both operations concurrently while a separate transaction holds row locks on the
 * given membership rows. Both operations are released only once two backends are waiting
 * (on the row lock, or on the workspace advisory lock), so they overlap deterministically.
 */
async function raceWithLockedRows(
  memberRowIds: string[],
  ops: [() => Promise<unknown>, () => Promise<unknown>]
) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let locked!: () => void;
  const lockAcquired = new Promise<void>((r) => (locked = r));
  const holder = prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "WorkspaceMember" WHERE id = ANY(${memberRowIds}) FOR UPDATE`;
      locked();
      await gate;
    },
    { timeout: 30_000 }
  );
  await lockAcquired;

  const settledP = Promise.allSettled([ops[0](), ops[1]()]);
  await waitFor(async () => (await blockedBackends()) >= 2);
  release();
  await holder;
  return settledP;
}

function expectOneWinnerOneRejected(results: PromiseSettledResult<unknown>[]) {
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  expect(rejected).toHaveLength(1);
  const reason = rejected[0].reason;
  const isLastOwner = reason instanceof AppError && reason.code === "LAST_OWNER";
  expect(isLastOwner || reason instanceof ForbiddenError || reason instanceof NotFoundError).toBe(
    true
  );
}

const ownerCount = (workspaceId: string) =>
  prisma.workspaceMember.count({ where: { workspaceId, role: "OWNER" } });

describe("last-owner protection under concurrency", () => {
  it("two owners demoting themselves concurrently: workspace keeps exactly one OWNER", async () => {
    const { workspace, a, b, rowA, rowB } = await twoOwnerWorkspace();
    const results = await raceWithLockedRows([rowA.id, rowB.id], [
      () => workspaceService.updateMemberRole(workspace.id, rowA.id, "MEMBER", a.id),
      () => workspaceService.updateMemberRole(workspace.id, rowB.id, "MEMBER", b.id),
    ]);
    expectOneWinnerOneRejected(results);
    expect(await ownerCount(workspace.id)).toBe(1);
  });

  it("two owners demoting each other concurrently: workspace keeps exactly one OWNER", async () => {
    const { workspace, a, b, rowA, rowB } = await twoOwnerWorkspace();
    const results = await raceWithLockedRows([rowA.id, rowB.id], [
      () => workspaceService.updateMemberRole(workspace.id, rowB.id, "MEMBER", a.id),
      () => workspaceService.updateMemberRole(workspace.id, rowA.id, "MEMBER", b.id),
    ]);
    expectOneWinnerOneRejected(results);
    expect(await ownerCount(workspace.id)).toBe(1);
  });

  it("two owners removing each other concurrently: workspace keeps exactly one OWNER", async () => {
    const { workspace, a, b, rowA, rowB } = await twoOwnerWorkspace();
    const results = await raceWithLockedRows([rowA.id, rowB.id], [
      () => workspaceService.removeMember(workspace.id, rowB.id, a.id),
      () => workspaceService.removeMember(workspace.id, rowA.id, b.id),
    ]);
    expectOneWinnerOneRejected(results);
    expect(await ownerCount(workspace.id)).toBe(1);
  });

  it("sequential: removing or demoting the last OWNER is rejected with LAST_OWNER", async () => {
    const owner = await createUser();
    const workspace = await createWorkspace();
    const row = await addMembership(workspace.id, owner.id, "OWNER");

    for (const attempt of [
      () => workspaceService.removeMember(workspace.id, row.id, owner.id),
      () => workspaceService.updateMemberRole(workspace.id, row.id, "MEMBER", owner.id),
    ]) {
      const err = await expectRejection(attempt());
      expect(err).toBeInstanceOf(AppError);
      expect(err).toMatchObject({ code: "LAST_OWNER", statusCode: 400 });
    }
    expect(await ownerCount(workspace.id)).toBe(1);
  });
});

describe("removeMember unassigns the removed member's tasks", () => {
  it("clears the assignee in this workspace only, without activity logs", async () => {
    const owner = await createUser();
    const member = await createUser();
    const bystander = await createUser();
    const workspace = await createWorkspace();
    await addMembership(workspace.id, owner.id, "OWNER");
    const memberRow = await addMembership(workspace.id, member.id, "MEMBER");
    await addMembership(workspace.id, bystander.id, "MEMBER");
    const project = await createProject(workspace.id);

    const other = await createWorkspace();
    await addMembership(other.id, owner.id, "OWNER");
    await addMembership(other.id, member.id, "MEMBER");
    const otherProject = await createProject(other.id);

    const mine = await createTask(project.id, owner.id, { assigneeId: member.id });
    const bystanders = await createTask(project.id, owner.id, { assigneeId: bystander.id });
    const elsewhere = await createTask(otherProject.id, owner.id, { assigneeId: member.id });

    await workspaceService.removeMember(workspace.id, memberRow.id, owner.id);

    const get = (id: string) => prisma.task.findUniqueOrThrow({ where: { id } });
    expect((await get(mine.id)).assigneeId).toBeNull();
    expect((await get(bystanders.id)).assigneeId).toBe(bystander.id);
    expect((await get(elsewhere.id)).assigneeId).toBe(member.id);
    expect(await prisma.activityLog.count({ where: { taskId: mine.id } })).toBe(0);
    expect(
      await prisma.workspaceMember.count({ where: { workspaceId: workspace.id, userId: member.id } })
    ).toBe(0);
  });
});
