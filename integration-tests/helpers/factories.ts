import { randomBytes, randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { sha256Hex } from "@/lib/hash";
import type { ListTasksQuery } from "@/schemas/task.schema";

export type Role = "OWNER" | "MEMBER" | "VIEWER";

const uid = () => randomUUID().slice(0, 8);

export async function createUser(overrides: { name?: string; email?: string } = {}) {
  const id = uid();
  return prisma.user.create({
    data: {
      name: overrides.name ?? `User ${id}`,
      email: overrides.email ?? `user-${id}@example.test`,
      passwordHash: "not-a-real-hash",
    },
  });
}

export async function createWorkspace(name = `Workspace ${uid()}`) {
  return prisma.workspace.create({ data: { name } });
}

export async function addMembership(workspaceId: string, userId: string, role: Role) {
  return prisma.workspaceMember.create({ data: { workspaceId, userId, role } });
}

export async function createProject(workspaceId: string, name = `Project ${uid()}`) {
  return prisma.project.create({ data: { workspaceId, name } });
}

export async function createTask(
  projectId: string,
  creatorId: string,
  overrides: Partial<{
    title: string;
    status: "TODO" | "IN_PROGRESS" | "IN_REVIEW" | "DONE" | "CANCELED";
    priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
    assigneeId: string | null;
    createdAt: Date;
  }> = {}
) {
  return prisma.task.create({
    data: { projectId, creatorId, title: overrides.title ?? `Task ${uid()}`, ...overrides },
  });
}

/** Returns the row (id = sha256 of the token) plus the raw `token` to send as the cookie. */
export async function createSession(userId: string, expiresAt: Date) {
  const token = randomBytes(32).toString("base64url");
  const row = await prisma.session.create({ data: { id: sha256Hex(token), userId, expiresAt } });
  return { ...row, token };
}

/**
 * A tenant with one of each role, one project, and an outsider who is a
 * member of a different workspace only.
 */
export async function createWorld() {
  const [owner, member, viewer, outsider] = await Promise.all([
    createUser(),
    createUser(),
    createUser(),
    createUser(),
  ]);
  const workspace = await createWorkspace();
  await addMembership(workspace.id, owner.id, "OWNER");
  await addMembership(workspace.id, member.id, "MEMBER");
  await addMembership(workspace.id, viewer.id, "VIEWER");
  const project = await createProject(workspace.id);

  const otherWorkspace = await createWorkspace();
  await addMembership(otherWorkspace.id, outsider.id, "OWNER");
  const otherProject = await createProject(otherWorkspace.id);

  return { owner, member, viewer, outsider, workspace, project, otherWorkspace, otherProject };
}

export function listQuery(overrides: Partial<ListTasksQuery> = {}): ListTasksQuery {
  return { page: 1, pageSize: 20, ...overrides };
}

export async function expectRejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (e) {
    return e;
  }
  throw new Error("Expected promise to reject, but it resolved.");
}
