import { describe, it, expect, beforeEach } from "vitest";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import * as taskService from "@/services/task.service";
import { listRecentActivity, listWorkspaceActivity } from "@/services/activity.service";
import { createWorld, expectRejection } from "./helpers/factories";

type World = Awaited<ReturnType<typeof createWorld>>;

describe("activity feeds keep the events of deleted tasks", () => {
  let w: World;
  let taskId: string;
  beforeEach(async () => {
    w = await createWorld();
    const task = await taskService.createTask({ projectId: w.project.id, title: "Doomed task", priority: "MEDIUM" }, w.owner.id);
    taskId = task.id;
    await taskService.updateTaskStatus(taskId, { status: "IN_PROGRESS" }, w.owner.id);
    await taskService.deleteTask(taskId, w.owner.id);
  });

  const actionsOf = (items: { action: string }[]) => items.map((i) => i.action).sort();

  it("OWNER sees CREATED, STATUS_CHANGED and DELETED in both feeds, with the deleted title", async () => {
    for (const items of [
      await listRecentActivity(w.owner.id),
      await listWorkspaceActivity(w.workspace.id, w.owner.id),
    ]) {
      expect(actionsOf(items)).toEqual(["CREATED", "DELETED", "STATUS_CHANGED"]);
      const deleted = items.find((i) => i.action === "DELETED");
      expect(deleted?.taskTitle).toBe("Doomed task");
      expect(deleted?.taskId).toBeNull();
    }
  });

  it("MEMBER and VIEWER are Forbidden, a non-member gets NotFound, others see nothing", async () => {
    for (const u of [w.member, w.viewer]) {
      expect(await expectRejection(listWorkspaceActivity(w.workspace.id, u.id))).toBeInstanceOf(ForbiddenError);
      expect(await listRecentActivity(u.id)).toEqual([]);
    }
    expect(await expectRejection(listWorkspaceActivity(w.workspace.id, w.outsider.id))).toBeInstanceOf(NotFoundError);
  });

  it("never shows rows of another workspace", async () => {
    const other = await taskService.createTask({ projectId: w.otherProject.id, title: "Other task", priority: "MEDIUM" }, w.outsider.id);
    await taskService.deleteTask(other.id, w.outsider.id);
    const mine = [
      ...(await listRecentActivity(w.owner.id)),
      ...(await listWorkspaceActivity(w.workspace.id, w.owner.id)),
    ];
    expect(mine.some((i) => i.taskTitle === "Other task")).toBe(false);
    const theirs = await listRecentActivity(w.outsider.id);
    expect(actionsOf(theirs)).toEqual(["CREATED", "DELETED"]);
    expect(theirs.find((i) => i.action === "DELETED")?.taskTitle).toBe("Other task");
    expect(theirs.some((i) => i.taskTitle === "Doomed task")).toBe(false);
  });
});
