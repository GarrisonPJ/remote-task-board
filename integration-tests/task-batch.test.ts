import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { assertCanCreateTask, createTasks } from "@/services/task.service";
import { createWorld, expectRejection } from "./helpers/factories";

type World = Awaited<ReturnType<typeof createWorld>>;

describe("batch task creation", () => {
  let w: World;
  beforeEach(async () => {
    w = await createWorld();
  });
  const DUE = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const drafts = [
    { title: "One", priority: "HIGH" as const, dueDate: DUE },
    { title: "Two", description: "d", priority: "MEDIUM" as const },
    { title: "Three", priority: "LOW" as const, dueDate: null },
  ];
  const counts = async () => ({
    tasks: await prisma.task.count({ where: { projectId: w.project.id } }),
    logs: await prisma.activityLog.count({ where: { projectId: w.project.id } }),
  });

  it.each(["owner", "member"] as const)("%s creates tasks with one ActivityLog each", async (who) => {
    const user = w[who];
    const result = await createTasks(user.id, w.project.id, drafts);
    expect(result.map((t) => t.title)).toEqual(["One", "Two", "Three"]);
    const rows = await prisma.task.findMany({ where: { projectId: w.project.id }, orderBy: { createdAt: "asc" } });
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.creatorId === user.id && r.status === "TODO")).toBe(true);
    expect(rows.find((r) => r.title === "One")?.dueDate?.toISOString()).toBe(`${DUE}T00:00:00.000Z`);
    const logs = await prisma.activityLog.findMany({ where: { projectId: w.project.id } });
    expect(logs).toHaveLength(3);
    expect(logs.every((l) => l.action === "CREATED" && l.actorId === user.id && l.toStatus === "TODO")).toBe(true);
    expect(new Set(logs.map((l) => l.taskId))).toEqual(new Set(rows.map((r) => r.id)));
  });

  it("assigns workspace members on creation", async () => {
    const result = await createTasks(w.owner.id, w.project.id, [
      { title: "Assigned", priority: "LOW", assigneeId: w.member.id },
      { title: "Nobody", priority: "LOW", assigneeId: null },
    ]);
    expect(result[0].assignee?.id).toBe(w.member.id);
    expect(result[1].assignee ?? null).toBeNull();
    const row = await prisma.task.findFirstOrThrow({ where: { projectId: w.project.id, title: "Assigned" } });
    expect(row.assigneeId).toBe(w.member.id);
  });

  it("rejects a non-member assignee with INVALID_ASSIGNEE and writes nothing", async () => {
    await expect(
      createTasks(w.owner.id, w.project.id, [
        { title: "ok", priority: "LOW", assigneeId: w.member.id },
        { title: "bad", priority: "LOW", assigneeId: w.outsider.id },
      ])
    ).rejects.toMatchObject({ code: "INVALID_ASSIGNEE", statusCode: 400 });
    expect(await counts()).toEqual({ tasks: 0, logs: 0 });
  });

  it("VIEWER is forbidden and nothing is written", async () => {
    expect(await expectRejection(createTasks(w.viewer.id, w.project.id, drafts))).toBeInstanceOf(ForbiddenError);
    expect(await counts()).toEqual({ tasks: 0, logs: 0 });
  });

  it("non-member gets 404 and nothing is written", async () => {
    expect(await expectRejection(createTasks(w.outsider.id, w.project.id, drafts))).toBeInstanceOf(NotFoundError);
    expect(await counts()).toEqual({ tasks: 0, logs: 0 });
  });

  it("is atomic: a failing draft rolls back the whole batch", async () => {
    const bad = [{ title: "ok", priority: "LOW" as const }, { title: "bad", priority: "NOPE" as never }];
    await expect(createTasks(w.owner.id, w.project.id, bad)).rejects.toBeDefined();
    expect(await counts()).toEqual({ tasks: 0, logs: 0 });
  });

  it("rejects batch sizes outside 1..8", async () => {
    await expect(createTasks(w.owner.id, w.project.id, [])).rejects.toMatchObject({ statusCode: 400 });
    const nine = Array.from({ length: 9 }, (_, i) => ({ title: `t${i}`, priority: "LOW" as const }));
    await expect(createTasks(w.owner.id, w.project.id, nine)).rejects.toMatchObject({ statusCode: 400 });
    expect(await counts()).toEqual({ tasks: 0, logs: 0 });
  });

  describe("assertCanCreateTask", () => {
    it("allows OWNER and MEMBER", async () => {
      await expect(assertCanCreateTask(w.owner.id, w.project.id)).resolves.toBeUndefined();
      await expect(assertCanCreateTask(w.member.id, w.project.id)).resolves.toBeUndefined();
    });
    it("403 for VIEWER, 404 for non-member and unknown project", async () => {
      expect(await expectRejection(assertCanCreateTask(w.viewer.id, w.project.id))).toBeInstanceOf(ForbiddenError);
      expect(await expectRejection(assertCanCreateTask(w.outsider.id, w.project.id))).toBeInstanceOf(NotFoundError);
      expect(await expectRejection(assertCanCreateTask(w.owner.id, "missing"))).toBeInstanceOf(NotFoundError);
    });
  });
});
