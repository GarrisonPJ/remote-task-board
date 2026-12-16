import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { ForbiddenError } from "@/lib/errors";
import { mapError } from "@/lib/error-mapping";
import * as taskService from "@/services/task.service";
import * as projectService from "@/services/project.service";
import * as workspaceService from "@/services/workspace.service";
import { listRecentActivity } from "@/services/activity.service";
import { addMembership, createTask, createUser, createWorld, expectRejection } from "./helpers/factories";

type World = Awaited<ReturnType<typeof createWorld>>;

async function expectForbidden(p: Promise<unknown>) {
  const err = await expectRejection(p);
  expect(err).toBeInstanceOf(ForbiddenError);
  expect(mapError(err)).toMatchObject({ status: 403, code: "FORBIDDEN" });
}

// Roles in this schema are OWNER / MEMBER / VIEWER (there is no ADMIN).
describe("RBAC by role (ADR 0002)", () => {
  let w: World;
  beforeEach(async () => {
    w = await createWorld();
  });
  const memberRow = (userId: string) => prisma.workspaceMember.findFirstOrThrow({ where: { userId, workspaceId: w.workspace.id } });

  describe("projects", () => {
    it("OWNER and MEMBER can create; VIEWER cannot", async () => {
      await projectService.createProject({ workspaceId: w.workspace.id, name: "a" }, w.owner.id);
      await projectService.createProject({ workspaceId: w.workspace.id, name: "b" }, w.member.id);
      await expectForbidden(projectService.createProject({ workspaceId: w.workspace.id, name: "c" }, w.viewer.id));
    });

    it("OWNER and MEMBER can update; VIEWER cannot", async () => {
      expect((await projectService.updateProject(w.project.id, { name: "o" }, w.owner.id)).name).toBe("o");
      expect((await projectService.updateProject(w.project.id, { name: "m" }, w.member.id)).name).toBe("m");
      await expectForbidden(projectService.updateProject(w.project.id, { name: "v" }, w.viewer.id));
      expect((await prisma.project.findUniqueOrThrow({ where: { id: w.project.id } })).name).toBe("m");
    });

    it("only OWNER can delete a project", async () => {
      await expectForbidden(projectService.deleteProject(w.project.id, w.member.id));
      await expectForbidden(projectService.deleteProject(w.project.id, w.viewer.id));
      expect(await prisma.project.count({ where: { id: w.project.id } })).toBe(1);
      await projectService.deleteProject(w.project.id, w.owner.id);
      expect(await prisma.project.count({ where: { id: w.project.id } })).toBe(0);
    });

    it("every role can read; role is reported", async () => {
      expect((await projectService.getProjectById(w.project.id, w.viewer.id)).userRole).toBe("VIEWER");
      expect((await projectService.listProjects(w.workspace.id, w.viewer.id)).map((p) => p.id)).toContain(w.project.id);
    });

    it("deleting a project cascades to tasks and their activity", async () => {
      const t = await createTask(w.project.id, w.owner.id);
      await taskService.updateTaskStatus(t.id, { status: "IN_PROGRESS" }, w.owner.id);
      await projectService.deleteProject(w.project.id, w.owner.id);
      expect(await prisma.task.count({ where: { id: t.id } })).toBe(0);
      expect(await prisma.activityLog.count({ where: { projectId: w.project.id } })).toBe(0);
    });
  });

  describe("workspace management is OWNER only", () => {
    it("updateWorkspace", async () => {
      await expectForbidden(workspaceService.updateWorkspace(w.workspace.id, { name: "m" }, w.member.id));
      await expectForbidden(workspaceService.updateWorkspace(w.workspace.id, { name: "v" }, w.viewer.id));
      expect((await workspaceService.updateWorkspace(w.workspace.id, { name: "renamed" }, w.owner.id)).name).toBe("renamed");
    });

    it("deleteWorkspace", async () => {
      await expectForbidden(workspaceService.deleteWorkspace(w.workspace.id, w.member.id));
      await expectForbidden(workspaceService.deleteWorkspace(w.workspace.id, w.viewer.id));
      await workspaceService.deleteWorkspace(w.workspace.id, w.owner.id);
      expect(await prisma.workspace.count({ where: { id: w.workspace.id } })).toBe(0);
    });

    it("addMember", async () => {
      const newcomer = await createUser();
      await expectForbidden(workspaceService.addMember(w.workspace.id, { email: newcomer.email, role: "MEMBER" }, w.member.id));
      await expectForbidden(workspaceService.addMember(w.workspace.id, { email: newcomer.email, role: "MEMBER" }, w.viewer.id));
      await workspaceService.addMember(w.workspace.id, { email: newcomer.email, role: "VIEWER" }, w.owner.id);
      expect((await workspaceService.getWorkspaceById(w.workspace.id, newcomer.id)).role).toBe("VIEWER");
    });

    it("addMember with an unknown email is USER_NOT_FOUND 404", async () => {
      const err = await expectRejection(workspaceService.addMember(w.workspace.id, { email: "ghost@example.test", role: "MEMBER" }, w.owner.id));
      expect(mapError(err)).toMatchObject({ status: 404, code: "USER_NOT_FOUND" });
    });

    it("updateMemberRole", async () => {
      const target = await memberRow(w.member.id);
      await expectForbidden(workspaceService.updateMemberRole(w.workspace.id, target.id, "OWNER", w.member.id));
      await expectForbidden(workspaceService.updateMemberRole(w.workspace.id, target.id, "OWNER", w.viewer.id));
      expect((await prisma.workspaceMember.findUniqueOrThrow({ where: { id: target.id } })).role).toBe("MEMBER");
      await workspaceService.updateMemberRole(w.workspace.id, target.id, "VIEWER", w.owner.id);
      expect((await prisma.workspaceMember.findUniqueOrThrow({ where: { id: target.id } })).role).toBe("VIEWER");
    });

    it("removeMember", async () => {
      const target = await memberRow(w.viewer.id);
      await expectForbidden(workspaceService.removeMember(w.workspace.id, target.id, w.member.id));
      await expectForbidden(workspaceService.removeMember(w.workspace.id, target.id, w.viewer.id));
      await workspaceService.removeMember(w.workspace.id, target.id, w.owner.id);
      expect(await prisma.workspaceMember.count({ where: { id: target.id } })).toBe(0);
    });

    it("unknown member id is 404 Member", async () => {
      const err = await expectRejection(workspaceService.removeMember(w.workspace.id, "nope", w.owner.id));
      expect(mapError(err)).toMatchObject({ status: 404, code: "NOT_FOUND" });
    });

    it("the last OWNER cannot be removed or demoted (LAST_OWNER, 400)", async () => {
      const ownerRow = await memberRow(w.owner.id);
      const remove = await expectRejection(workspaceService.removeMember(w.workspace.id, ownerRow.id, w.owner.id));
      expect(mapError(remove)).toMatchObject({ status: 400, code: "LAST_OWNER" });
      const demote = await expectRejection(workspaceService.updateMemberRole(w.workspace.id, ownerRow.id, "MEMBER", w.owner.id));
      expect(mapError(demote)).toMatchObject({ status: 400, code: "LAST_OWNER" });
      expect((await memberRow(w.owner.id)).role).toBe("OWNER");
    });

    it("with two OWNERs one can be demoted or removed", async () => {
      const second = await createUser();
      const secondRow = await addMembership(w.workspace.id, second.id, "OWNER");
      await workspaceService.updateMemberRole(w.workspace.id, secondRow.id, "MEMBER", w.owner.id);
      await workspaceService.updateMemberRole(w.workspace.id, secondRow.id, "OWNER", w.owner.id);
      await workspaceService.removeMember(w.workspace.id, secondRow.id, w.owner.id);
      expect(await prisma.workspaceMember.count({ where: { id: secondRow.id } })).toBe(0);
    });

    it("every member can list members", async () => {
      const list = await workspaceService.listMembers(w.workspace.id, w.viewer.id);
      expect(list).toHaveLength(3);
    });
  });

  describe("tasks", () => {
    it("create: OWNER and MEMBER yes, VIEWER no; creator comes from the actor", async () => {
      const t = await taskService.createTask({ projectId: w.project.id, title: "t", priority: "MEDIUM" }, w.member.id);
      expect((await prisma.task.findUniqueOrThrow({ where: { id: t.id } })).creatorId).toBe(w.member.id);
      await taskService.createTask({ projectId: w.project.id, title: "t", priority: "MEDIUM" }, w.owner.id);
      await expectForbidden(taskService.createTask({ projectId: w.project.id, title: "t", priority: "MEDIUM" }, w.viewer.id));
      const logs = await prisma.activityLog.findMany({ where: { taskId: t.id } });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({ action: "CREATED", toStatus: "TODO", actorId: w.member.id });
    });

    it("update: OWNER and MEMBER yes, VIEWER no", async () => {
      const t = await createTask(w.project.id, w.owner.id);
      await taskService.updateTask(t.id, { title: "by member" }, w.member.id);
      await taskService.updateTask(t.id, { title: "by owner" }, w.owner.id);
      await expectForbidden(taskService.updateTask(t.id, { title: "by viewer" }, w.viewer.id));
      expect((await prisma.task.findUniqueOrThrow({ where: { id: t.id } })).title).toBe("by owner");
    });

    it("priority change is OWNER only; a forbidden change rolls the whole update back", async () => {
      const t = await createTask(w.project.id, w.owner.id, { priority: "LOW" });
      const logsBefore = await prisma.activityLog.count({ where: { taskId: t.id } });
      await expectForbidden(taskService.updateTask(t.id, { title: "new title", priority: "URGENT" }, w.member.id));
      const after = await prisma.task.findUniqueOrThrow({ where: { id: t.id } });
      expect(after.priority).toBe("LOW");
      expect(after.title).toBe(t.title); // title write rolled back with the transaction
      expect(await prisma.activityLog.count({ where: { taskId: t.id } })).toBe(logsBefore);
      await taskService.updateTask(t.id, { priority: "URGENT" }, w.owner.id);
      expect((await prisma.task.findUniqueOrThrow({ where: { id: t.id } })).priority).toBe("URGENT");
    });

    it("a MEMBER re-sending the same priority is allowed", async () => {
      const t = await createTask(w.project.id, w.owner.id, { priority: "HIGH" });
      await taskService.updateTask(t.id, { priority: "HIGH" }, w.member.id);
    });

    it("delete: OWNER any task; MEMBER only own; VIEWER none", async () => {
      const ownersTask = await createTask(w.project.id, w.owner.id);
      const membersTask = await createTask(w.project.id, w.member.id);
      await expectForbidden(taskService.deleteTask(ownersTask.id, w.member.id));
      await expectForbidden(taskService.deleteTask(membersTask.id, w.viewer.id));
      await taskService.deleteTask(membersTask.id, w.member.id);
      await taskService.deleteTask(ownersTask.id, w.owner.id);
      expect(await prisma.task.count({ where: { id: { in: [ownersTask.id, membersTask.id] } } })).toBe(0);
    });

    it("delete keeps an audit row with taskId null and the title in details (ADR 0003)", async () => {
      const t = await createTask(w.project.id, w.owner.id, { title: "doomed" });
      await taskService.deleteTask(t.id, w.owner.id);
      const log = await prisma.activityLog.findFirstOrThrow({ where: { projectId: w.project.id, action: "DELETED" } });
      expect(log.taskId).toBeNull();
      expect(JSON.parse(log.details!)).toEqual({ title: "doomed" });
      // visible in the feed, which filters through the project relation
      const deleted = (await listRecentActivity(w.owner.id)).find((i) => i.action === "DELETED");
      expect(deleted?.taskTitle).toBe("doomed");
    });

    it("status: OWNER any; MEMBER only when assignee; VIEWER never", async () => {
      const t = await createTask(w.project.id, w.owner.id);
      await expectForbidden(taskService.updateTaskStatus(t.id, { status: "IN_PROGRESS" }, w.member.id));
      await expectForbidden(taskService.updateTaskStatus(t.id, { status: "IN_PROGRESS" }, w.viewer.id));
      await taskService.updateTask(t.id, { assigneeId: w.member.id }, w.owner.id);
      await taskService.updateTaskStatus(t.id, { status: "IN_PROGRESS" }, w.member.id);
      await expectForbidden(taskService.updateTaskStatus(t.id, { status: "IN_REVIEW" }, w.viewer.id));
      await taskService.updateTaskStatus(t.id, { status: "IN_REVIEW" }, w.owner.id);
    });

    it("an invalid transition is rejected with INVALID_TRANSITION 400 (checked before permission)", async () => {
      const t = await createTask(w.project.id, w.owner.id);
      const err = await expectRejection(taskService.updateTaskStatus(t.id, { status: "DONE" }, w.owner.id));
      expect(mapError(err)).toMatchObject({ status: 400, code: "INVALID_TRANSITION" });
      const viewerErr = await expectRejection(taskService.updateTaskStatus(t.id, { status: "DONE" }, w.viewer.id));
      expect(mapError(viewerErr).code).toBe("INVALID_TRANSITION");
    });

    it("getTaskById returns the caller's role", async () => {
      const t = await createTask(w.project.id, w.owner.id);
      expect((await taskService.getTaskById(t.id, w.viewer.id)).userRole).toBe("VIEWER");
      expect((await taskService.getTaskById(t.id, w.member.id)).userRole).toBe("MEMBER");
    });

    it("removed members lose access immediately", async () => {
      const t = await createTask(w.project.id, w.owner.id);
      await workspaceService.removeMember(w.workspace.id, (await memberRow(w.member.id)).id, w.owner.id);
      await expect(taskService.getTaskById(t.id, w.member.id)).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("OWNER-only activity feed lists task activity for owners, not members", async () => {
    const t = await createTask(w.project.id, w.owner.id);
    await taskService.updateTaskStatus(t.id, { status: "IN_PROGRESS" }, w.owner.id);
    expect((await listRecentActivity(w.owner.id)).some((i) => i.taskId === t.id)).toBe(true);
    expect(await listRecentActivity(w.member.id)).toEqual([]);
  });
});
