import { prisma } from "@/lib/prisma";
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
