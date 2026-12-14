/**
 * GET /api/activity
 *
 * Returns recent activity logs across all workspaces the caller owns.
 * Each entry includes the actor, action type, and task title for rendering
 * an admin-visible activity feed.
 */

import { ok, fail } from "@/lib/api-response";
import { requireUser } from "@/lib/auth";
import { listRecentActivity } from "@/services/activity.service";

export async function GET() {
  try {
    const user = await requireUser();
    return ok(await listRecentActivity(user.id));
  } catch (error) {
    return fail(error);
  }
}
