import { describe, it, expect, beforeAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { NotFoundError } from "@/lib/errors";
import { mapError } from "@/lib/error-mapping";
import * as taskService from "@/services/task.service";
import * as projectService from "@/services/project.service";
import * as workspaceService from "@/services/workspace.service";
import * as commentService from "@/services/comment.service";
import { listRecentActivity } from "@/services/activity.service";
import { createTask, createWorld, expectRejection, listQuery } from "./helpers/factories";

// ADR 0002: non-members get NotFoundError (404), never ForbiddenError (403).
type World = Awaited<ReturnType<typeof createWorld>>;

describe("tenant isolation (ADR 0002)", () => {
  let w: World;
  let taskId: string;
  let commentId: string;

  beforeAll(async () => {
    w = await createWorld();
    const task = await createTask(w.project.id, w.owner.id, { assigneeId: w.member.id });
    taskId = task.id;
    const c = await commentService.createComment(taskId, "secret", w.owner.id);
    commentId = c.id;
  });

  async function expect404(p: Promise<unknown>) {
    const err = await expectRejection(p);
    expect(err).toBeInstanceOf(NotFoundError);
    expect(mapError(err)).toMatchObject({ status: 404, code: "NOT_FOUND" });
  }

  describe("tasks", () => {
    it("getTaskById is 404 for a non-member", () => expect404(taskService.getTaskById(taskId, w.outsider.id)));

    it("updateTask is 404 and changes nothing", async () => {
      await expect404(taskService.updateTask(taskId, { title: "hacked" }, w.outsider.id));
      expect((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).title).not.toBe("hacked");
    });

    it("updateTaskStatus is 404 and changes nothing", async () => {
      await expect404(taskService.updateTaskStatus(taskId, { status: "IN_PROGRESS" }, w.outsider.id));
      expect((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).status).toBe("TODO");
    });

    it("deleteTask is 404 and the task survives", async () => {
      await expect404(taskService.deleteTask(taskId, w.outsider.id));
      expect(await prisma.task.count({ where: { id: taskId } })).toBe(1);
    });

    it("createTask in a foreign project is 404", () =>
      expect404(taskService.createTask({ projectId: w.project.id, title: "x", priority: "LOW" }, w.outsider.id)));

    it("a non-existent task is indistinguishable from a foreign one", async () => {
      const a = await expectRejection(taskService.getTaskById("nope", w.outsider.id));
      const b = await expectRejection(taskService.getTaskById(taskId, w.outsider.id));
      expect(mapError(a)).toEqual(mapError(b));
    });

    it("cannot assign a task to a user outside the workspace", async () => {
      const err = await expectRejection(
        taskService.updateTask(taskId, { assigneeId: w.outsider.id }, w.owner.id)
      );
      expect(mapError(err)).toMatchObject({ status: 400, code: "INVALID_ASSIGNEE" });
      await expect(
        taskService.createTask(
          { projectId: w.project.id, title: "x", priority: "LOW", assigneeId: w.outsider.id },
          w.owner.id
        )
      ).rejects.toMatchObject({ code: "INVALID_ASSIGNEE" });
    });

    it("listTasks never returns another workspace's tasks, even when asked by id", async () => {
      const byProject = await taskService.listTasks(listQuery({ projectId: w.project.id }), w.outsider.id);
      expect(byProject.items).toHaveLength(0);
      const byWorkspace = await taskService.listTasks(listQuery({ workspaceId: w.workspace.id }), w.outsider.id);
      expect(byWorkspace.meta.total).toBe(0);
    });

    it("getTaskStats counts only the actor's workspaces", async () => {
      const outsiderStats = await taskService.getTaskStats(w.outsider.id);
      expect(outsiderStats).toEqual({ total: 0, openTasks: 0, inReview: 0 });
      const ownerStats = await taskService.getTaskStats(w.owner.id);
      expect(ownerStats.total).toBeGreaterThanOrEqual(1);
    });
  });

  describe("projects", () => {
    it("getProjectById is 404", () => expect404(projectService.getProjectById(w.project.id, w.outsider.id)));
    it("listProjects is 404", () => expect404(projectService.listProjects(w.workspace.id, w.outsider.id)));
    it("createProject is 404", () =>
      expect404(projectService.createProject({ workspaceId: w.workspace.id, name: "x" }, w.outsider.id)));
    it("updateProject is 404", () =>
      expect404(projectService.updateProject(w.project.id, { name: "hacked" }, w.outsider.id)));
    it("deleteProject is 404 and the project survives", async () => {
      await expect404(projectService.deleteProject(w.project.id, w.outsider.id));
      expect(await prisma.project.count({ where: { id: w.project.id } })).toBe(1);
    });
  });

  describe("workspaces and members", () => {
    it("getWorkspaceById is 404", () => expect404(workspaceService.getWorkspaceById(w.workspace.id, w.outsider.id)));
    it("listMembers is 404", () => expect404(workspaceService.listMembers(w.workspace.id, w.outsider.id)));
    it("updateWorkspace is 404", () =>
      expect404(workspaceService.updateWorkspace(w.workspace.id, { name: "x" }, w.outsider.id)));
    it("deleteWorkspace is 404", async () => {
      await expect404(workspaceService.deleteWorkspace(w.workspace.id, w.outsider.id));
      expect(await prisma.workspace.count({ where: { id: w.workspace.id } })).toBe(1);
    });
    it("addMember is 404", () =>
      expect404(workspaceService.addMember(w.workspace.id, { email: w.outsider.email, role: "MEMBER" }, w.outsider.id)));
    it("removeMember is 404", async () => {
      const m = await prisma.workspaceMember.findFirstOrThrow({ where: { userId: w.member.id } });
      await expect404(workspaceService.removeMember(w.workspace.id, m.id, w.outsider.id));
      expect(await prisma.workspaceMember.count({ where: { id: m.id } })).toBe(1);
    });
    it("updateMemberRole is 404", async () => {
      const m = await prisma.workspaceMember.findFirstOrThrow({ where: { userId: w.member.id } });
      await expect404(workspaceService.updateMemberRole(w.workspace.id, m.id, "OWNER", w.outsider.id));
      expect((await prisma.workspaceMember.findUniqueOrThrow({ where: { id: m.id } })).role).toBe("MEMBER");
    });
    it("an OWNER of workspace B cannot touch a member id belonging to workspace A via B's workspace id", async () => {
      const m = await prisma.workspaceMember.findFirstOrThrow({ where: { userId: w.member.id } });
      await expect404(workspaceService.removeMember(w.otherWorkspace.id, m.id, w.outsider.id));
      await expect404(workspaceService.updateMemberRole(w.otherWorkspace.id, m.id, "VIEWER", w.outsider.id));
      expect(await prisma.workspaceMember.count({ where: { id: m.id } })).toBe(1);
    });
    it("listMyWorkspaces returns only the actor's workspaces", async () => {
      const list = await workspaceService.listMyWorkspaces(w.outsider.id);
      expect(list.map((x) => x.id)).toEqual([w.otherWorkspace.id]);
    });
  });

  describe("comments and activity", () => {
    it("listComments is 404", () => expect404(commentService.listComments(taskId, w.outsider.id)));
    it("createComment is 404 and writes nothing", async () => {
      await expect404(commentService.createComment(taskId, "spam", w.outsider.id));
      expect(await prisma.comment.count({ where: { taskId, content: "spam" } })).toBe(0);
      expect(await prisma.comment.count({ where: { id: commentId } })).toBe(1);
    });
    it("listRecentActivity shows nothing from other workspaces", async () => {
      expect(await listRecentActivity(w.outsider.id)).toEqual([]);
    });
  });
});
