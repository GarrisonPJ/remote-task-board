import { prisma } from "@/lib/prisma";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import type { ActivityFeedItem } from "@/types/domain";

import type { Prisma } from "@prisma/client";

const UNKNOWN_TASK_TITLE = "Unknown task";

/** deleteTask stores the title of the deleted task as `{"title": "..."}` in `details`. */
function deletedTaskTitle(details: string | null): string | null {
  if (!details) return null;
  try {
    const parsed: unknown = JSON.parse(details);
    if (parsed && typeof parsed === "object" && "title" in parsed && typeof parsed.title === "string") {
      return parsed.title;
    }
  } catch {
    // not JSON: fall through to the generic fallback
  }
  return null;
}

/**
 * Shared query + mapping. Filters through ActivityLog.project (not .task) so rows of deleted
 * tasks (taskId SetNull) stay visible; they disappear only when their project is deleted.
 */
async function queryActivity(
  where: Prisma.ActivityLogWhereInput,
  take: number
): Promise<ActivityFeedItem[]> {
  const logs = await prisma.activityLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take,
    include: {
      actor: { select: { id: true, name: true, email: true } },
      task: { select: { id: true, title: true } },
    },
  });

  return logs.map((log) => ({
    id: log.id,
    taskId: log.taskId,
    taskTitle:
      log.task?.title ??
      (log.action === "DELETED" ? deletedTaskTitle(log.details) : null) ??
      UNKNOWN_TASK_TITLE,
    actor: log.actor,
    action: log.action,
    fromStatus: log.fromStatus,
    toStatus: log.toStatus,
    details: log.details,
    createdAt: log.createdAt.toISOString(),
  }));
}

/**
 * Recent activity across every workspace where the actor is an OWNER
 * (the feed is admin-visible), newest first, capped at 50 entries.
 */
export async function listRecentActivity(
  actorId: string
): Promise<ActivityFeedItem[]> {
  return queryActivity(
    {
      project: {
        workspace: {
          members: {
            some: { userId: actorId, role: "OWNER" },
          },
        },
      },
    },
    50
  );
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

  return queryActivity(
    { project: { workspaceId } },
    Math.min(Math.max(Math.trunc(limit), 1), 50)
  );
}
