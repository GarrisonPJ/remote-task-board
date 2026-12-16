import { prisma } from "@/lib/prisma";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import type {
  CreateWorkspaceInput,
  UpdateWorkspaceInput,
  AddWorkspaceMemberInput,
} from "@/schemas/workspace.schema";
import type { WorkspaceDTO, WorkspaceMemberDTO } from "@/types/domain";

type WorkspaceRole = "OWNER" | "MEMBER" | "VIEWER";

// ============================================================
// Permission helpers
// ============================================================

/** Only OWNER can manage workspace settings, members, and delete the workspace */
function canManageWorkspace(role: WorkspaceRole): boolean {
  return role === "OWNER";
}

// ============================================================
// createWorkspace — creates a workspace and adds creator as OWNER
// ============================================================

/** Creates a workspace and adds the creator as OWNER. */
export async function createWorkspace(
  input: CreateWorkspaceInput,
  actorId: string
): Promise<WorkspaceDTO> {
  const workspace = await prisma.$transaction(async (tx) => {
    const created = await tx.workspace.create({
      data: { name: input.name },
    });

    await tx.workspaceMember.create({
      data: {
        workspaceId: created.id,
        userId: actorId,
        role: "OWNER",
      },
    });

    return created;
  });

  return {
    id: workspace.id,
    name: workspace.name,
    role: "OWNER",
    createdAt: workspace.createdAt.toISOString(),
    updatedAt: workspace.updatedAt.toISOString(),
  };
}

// ============================================================
// listMyWorkspaces
// ============================================================

/** Lists all workspaces the user is a member of. Queries from WorkspaceMember for data isolation. */
export async function listMyWorkspaces(actorId: string): Promise<WorkspaceDTO[]> {
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId: actorId },
    include: {
      workspace: {
        select: { id: true, name: true, createdAt: true, updatedAt: true },
      },
    },
  });

  return memberships.map((m) => ({
    id: m.workspace.id,
    name: m.workspace.name,
    role: m.role as WorkspaceRole,
    createdAt: m.workspace.createdAt.toISOString(),
    updatedAt: m.workspace.updatedAt.toISOString(),
  }));
}

// ============================================================
// getWorkspaceById
// ============================================================

/** Gets a workspace by its ID. Only accessible to workspace members. */
export async function getWorkspaceById(
  workspaceId: string,
  actorId: string
): Promise<WorkspaceDTO> {
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
    include: {
      workspace: { select: { id: true, name: true, createdAt: true, updatedAt: true } },
    },
  });
  if (!member) throw new NotFoundError("Workspace");

  return {
    id: member.workspace.id,
    name: member.workspace.name,
    role: member.role as WorkspaceRole,
    createdAt: member.workspace.createdAt.toISOString(),
    updatedAt: member.workspace.updatedAt.toISOString(),
  };
}

// ============================================================
// updateWorkspace (OWNER only)
// ============================================================

export async function updateWorkspace(
  workspaceId: string,
  input: UpdateWorkspaceInput,
  actorId: string
): Promise<WorkspaceDTO> {
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
  });
  if (!member) throw new NotFoundError("Workspace");
  if (!canManageWorkspace(member.role)) throw new ForbiddenError();

  const updated = await prisma.workspace.update({
    where: { id: workspaceId },
    data: { name: input.name },
  });

  return {
    id: updated.id,
    name: updated.name,
    role: member.role as WorkspaceRole,
    createdAt: updated.createdAt.toISOString(),
    updatedAt: updated.updatedAt.toISOString(),
  };
}

// ============================================================
// deleteWorkspace (OWNER only)
// ============================================================

export async function deleteWorkspace(
  workspaceId: string,
  actorId: string
): Promise<void> {
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
  });
  if (!member) throw new NotFoundError("Workspace");
  if (!canManageWorkspace(member.role)) throw new ForbiddenError();

  await prisma.workspace.delete({ where: { id: workspaceId } });
}

// ============================================================
// addMember (OWNER only)
// ============================================================

export async function addMember(
  workspaceId: string,
  input: AddWorkspaceMemberInput,
  actorId: string
): Promise<void> {
  const operator = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
  });
  if (!operator) throw new NotFoundError("Workspace");
  if (!canManageWorkspace(operator.role)) throw new ForbiddenError();

  const targetUser = await prisma.user.findUnique({
    where: { email: input.email },
  });
  if (!targetUser) {
    throw new AppError("USER_NOT_FOUND", "User with this email does not exist.", 404);
  }

  await prisma.workspaceMember.create({
    data: {
      workspaceId,
      userId: targetUser.id,
      role: input.role,
    },
  });
}

// ============================================================
// listMembers
// ============================================================

export async function listMembers(
  workspaceId: string,
  actorId: string
): Promise<WorkspaceMemberDTO[]> {
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
  });
  if (!member) throw new NotFoundError("Workspace");

  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId },
    include: {
      user: { select: { id: true, name: true, email: true } },
    },
  });

  return members.map((m) => ({
    id: m.id,
    user: m.user,
    role: m.role as WorkspaceRole,
  }));
}

// ============================================================
// Owner-changing operations (serialised per workspace)
// ============================================================

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Takes a transaction-scoped advisory lock on the workspace so that every operation that can
 * reduce its OWNER count runs one at a time. Without it, two owners demoting/removing each
 * other under READ COMMITTED both read ownerCount=2 and leave the workspace with no owner.
 * Must be the first statement of the transaction; the lock is released on commit/rollback.
 */
async function lockWorkspaceOwners(tx: Tx, workspaceId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`workspace-owners:${workspaceId}`}))`;
}

/**
 * Shared tail of removeMember and leaveWorkspace; run inside a transaction that holds
 * lockWorkspaceOwners. Refuses to drop the last OWNER, unassigns the member's tasks in this
 * workspace (keeping the invariant that an assignee is a member) and deletes the membership.
 * The unassignment is a system action, so no ActivityLog rows are written.
 */
async function deleteMembership(
  tx: Tx,
  workspaceId: string,
  target: { id: string; userId: string; role: WorkspaceRole }
): Promise<void> {
  if (target.role === "OWNER") {
    const ownerCount = await tx.workspaceMember.count({
      where: { workspaceId, role: "OWNER" },
    });
    if (ownerCount <= 1) {
      throw new AppError(
        "LAST_OWNER",
        "Cannot remove the last owner of a workspace.",
        400
      );
    }
  }

  await tx.task.updateMany({
    where: { assigneeId: target.userId, project: { workspaceId } },
    data: { assigneeId: null },
  });

  await tx.workspaceMember.delete({ where: { id: target.id } });
}

// ============================================================
// removeMember (OWNER only)
// ============================================================

export async function removeMember(
  workspaceId: string,
  memberId: string,
  actorId: string
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockWorkspaceOwners(tx, workspaceId);

    const operator = await tx.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: actorId } },
    });
    if (!operator) throw new NotFoundError("Workspace");
    if (!canManageWorkspace(operator.role)) throw new ForbiddenError();

    const target = await tx.workspaceMember.findUnique({
      where: { id: memberId },
    });
    if (!target || target.workspaceId !== workspaceId) throw new NotFoundError("Member");

    await deleteMembership(tx, workspaceId, target);
  });
}

// ============================================================
// leaveWorkspace (any member)
// ============================================================

export async function leaveWorkspace(workspaceId: string, actorId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockWorkspaceOwners(tx, workspaceId);

    const membership = await tx.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: actorId } },
    });
    if (!membership) throw new NotFoundError("Workspace");

    await deleteMembership(tx, workspaceId, membership);
  });
}

// ============================================================
// updateMemberRole (OWNER only)
// ============================================================

export async function updateMemberRole(
  workspaceId: string,
  memberId: string,
  newRole: "OWNER" | "MEMBER" | "VIEWER",
  actorId: string
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockWorkspaceOwners(tx, workspaceId);

    const operator = await tx.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: actorId } },
    });
    if (!operator) throw new NotFoundError("Workspace");
    if (!canManageWorkspace(operator.role)) throw new ForbiddenError();

    const target = await tx.workspaceMember.findUnique({
      where: { id: memberId },
    });
    if (!target || target.workspaceId !== workspaceId) throw new NotFoundError("Member");

    if (target.role === "OWNER" && newRole !== "OWNER") {
      const ownerCount = await tx.workspaceMember.count({
        where: { workspaceId, role: "OWNER" },
      });
      if (ownerCount <= 1) {
        throw new AppError(
          "LAST_OWNER",
          "Cannot demote the last owner of a workspace.",
          400
        );
      }
    }

    await tx.workspaceMember.update({
      where: { id: memberId },
      data: { role: newRole },
    });
  });
}

// ============================================================
// Project-scoped member lookups (AI drafting tools and guards)
// ============================================================

export type ProjectMemberMatch = { id: string; name: string };

/** Splits a free-text query into at most 5 LIKE-safe search terms (wildcard characters removed). */
export function searchTerms(query: string): string[] {
  return query
    .replace(/[%_\\]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 5);
}

/** Workspace-membership filter shared by the project-scoped reads: the actor must belong to the project's workspace. */
const projectVisibleTo = (projectId: string, actorId: string) => ({
  projects: { some: { id: projectId } },
  members: { some: { userId: actorId } },
});

/**
 * Members of the project's workspace whose display name contains every term of `query`
 * (case-insensitive). Returns id and name only, never emails. Empty for non-members of the workspace.
 */
export async function listProjectMemberMatches(
  projectId: string,
  actorId: string,
  query: string,
  limit = 5
): Promise<ProjectMemberMatch[]> {
  const terms = searchTerms(query);
  if (terms.length === 0) return [];
  const rows = await prisma.workspaceMember.findMany({
    where: {
      workspace: projectVisibleTo(projectId, actorId),
      AND: terms.map((t) => ({ user: { name: { contains: t, mode: "insensitive" as const } } })),
    },
    select: { user: { select: { id: true, name: true } } },
    orderBy: [{ user: { name: "asc" } }, { userId: "asc" }],
    take: Math.min(Math.max(limit, 1), 20),
  });
  return rows.map((r) => ({ id: r.user.id, name: r.user.name }));
}

/** Subset of `userIds` that are members of the project's workspace (empty for non-members of it). */
export async function findProjectMemberIds(
  projectId: string,
  actorId: string,
  userIds: string[]
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await prisma.workspaceMember.findMany({
    where: { userId: { in: userIds }, workspace: projectVisibleTo(projectId, actorId) },
    select: { userId: true },
  });
  return new Set(rows.map((r) => r.userId));
}
