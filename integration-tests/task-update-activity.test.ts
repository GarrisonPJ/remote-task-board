import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/prisma";
import { updateTask } from "@/services/task.service";
import { createTask, createWorld } from "./helpers/factories";

describe("updateTask activity log", () => {
  const updates = (taskId: string) =>
    prisma.activityLog.findMany({ where: { taskId, action: "UPDATED" } });

  it("writes no UPDATED row when nothing changed", async () => {
    const w = await createWorld();
    const task = await createTask(w.project.id, w.owner.id, { title: "Same" });

    await updateTask(task.id, { title: "Same" }, w.owner.id);

    expect(await updates(task.id)).toHaveLength(0);
  });

  it("records dueDate changes", async () => {
    const w = await createWorld();
    const task = await createTask(w.project.id, w.owner.id, { title: "Dated" });

    await updateTask(task.id, { dueDate: "2027-03-01" }, w.owner.id);
    await updateTask(task.id, { dueDate: "2027-03-01" }, w.owner.id); // unchanged

    const rows = await updates(task.id);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0].details!)).toEqual({ dueDate: "2027-03-01" });
  });
});
