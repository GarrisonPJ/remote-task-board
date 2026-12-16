import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { AppError, NotFoundError } from "@/lib/errors";
import * as workspaceService from "@/services/workspace.service";
import { addMembership, createProject, createTask, createWorld, expectRejection } from "./helpers/factories";

type World = Awaited<ReturnType<typeof createWorld>>;

describe("leaveWorkspace", () => {
  let w: World;
  beforeEach(async () => {
    w = await createWorld();
  });
  const membershipCount = (userId: string) =>
    prisma.workspaceMember.count({ where: { workspaceId: w.workspace.id, userId } });

  it("removes the membership and unassigns the member's tasks in that workspace only", async () => {
    const inWorkspace = await createTask(w.project.id, w.owner.id, { assigneeId: w.member.id });
    const otherWs = await createProject(w.otherWorkspace.id);
    await addMembership(w.otherWorkspace.id, w.member.id, "MEMBER");
    const elsewhere = await createTask(otherWs.id, w.outsider.id, { assigneeId: w.member.id });

    await workspaceService.leaveWorkspace(w.workspace.id, w.member.id);

    expect(await membershipCount(w.member.id)).toBe(0);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: inWorkspace.id } })).assigneeId).toBeNull();
    expect((await prisma.task.findUniqueOrThrow({ where: { id: elsewhere.id } })).assigneeId).toBe(w.member.id);
  });

  it("refuses to let the last OWNER leave", async () => {
    const err = await expectRejection(workspaceService.leaveWorkspace(w.workspace.id, w.owner.id));
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: "LAST_OWNER" });
    expect(await membershipCount(w.owner.id)).toBe(1);
  });

  it("lets an OWNER leave when another OWNER exists", async () => {
    await prisma.workspaceMember.updateMany({
      where: { workspaceId: w.workspace.id, userId: w.member.id },
      data: { role: "OWNER" },
    });
    await workspaceService.leaveWorkspace(w.workspace.id, w.owner.id);
    expect(await membershipCount(w.owner.id)).toBe(0);
    expect(await prisma.workspaceMember.count({ where: { workspaceId: w.workspace.id, role: "OWNER" } })).toBe(1);
  });

  it("throws NotFound for a non-member", async () => {
    const err = await expectRejection(workspaceService.leaveWorkspace(w.workspace.id, w.outsider.id));
    expect(err).toBeInstanceOf(NotFoundError);
  });
});
