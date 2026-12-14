import { prisma } from "@/lib/prisma";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import type { ActivityFeedItem } from "@/types/domain";

/**
 * Recent activity across every workspace where the actor is an OWNER
 * (the feed is admin-visible), newest first, capped at 50 entries.
 */
export async function listRecentActivity(
  actorId: string
): Promise<ActivityFeedItem[]> {
  const logs = await prisma.activityLog.findMany({
    where: {
      task: {
        project: {
          workspace: {
            members: {
              some: { userId: actorId, role: "OWNER" },
            },
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      actor: { select: { id: true, name: true, email: true } },
      task: { select: { id: true, title: true } },
    },
  });

  return logs.map((log) => ({
    id: log.id,
    taskId: log.taskId,
    taskTitle: log.task?.title ?? "Unknown task",
    actor: log.actor,
    action: log.action,
    fromStatus: log.fromStatus,
    toStatus: log.toStatus,
    details: log.details,
    createdAt: log.createdAt.toISOString(),
  }));
}

/**
 * Recent activity for ONE workspace, newest first (1..50 entries). Same visibility rule as the
 * dashboard feed: OWNER only. Non-members get NotFound, MEMBER/VIEWER get Forbidden.
 */
export async function listWorkspaceActivity(
  workspaceId: string,
  actorId: string,
  limit = 20
): Promise<ActivityFeedItem[]> {
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
    select: { role: true },
  });
  if (!member) throw new NotFoundError("Workspace");
  if (member.role !== "OWNER") throw new ForbiddenError();

  const logs = await prisma.activityLog.findMany({
    where: { task: { project: { workspaceId } } },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(Math.trunc(limit), 1), 50),
    include: {
      actor: { select: { id: true, name: true, email: true } },
      task: { select: { id: true, title: true } },
    },
  });

  return logs.map((log) => ({
    id: log.id,
    taskId: log.taskId,
    taskTitle: log.task?.title ?? "Unknown task",
    actor: log.actor,
    action: log.action,
    fromStatus: log.fromStatus,
    toStatus: log.toStatus,
    details: log.details,
    createdAt: log.createdAt.toISOString(),
  }));
}
