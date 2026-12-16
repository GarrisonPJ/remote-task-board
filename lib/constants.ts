import type { WorkspaceRole, TaskStatus } from "@/types/domain";

export type { WorkspaceRole, TaskStatus };

export const ROLE_LABELS: Record<string, string> = {
  OWNER: "Owner",
  MEMBER: "Member",
  VIEWER: "Viewer",
};

export const STATUS_LABELS: Record<string, string> = {
  TODO: "To Do",
  IN_PROGRESS: "In Progress",
  IN_REVIEW: "In Review",
  DONE: "Done",
  CANCELED: "Canceled",
};

/** Allowed state transitions for tasks. Key = current status, value = valid targets. */
export const VALID_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  TODO: ["IN_PROGRESS", "CANCELED"],
  IN_PROGRESS: ["IN_REVIEW", "CANCELED", "TODO"],
  IN_REVIEW: ["DONE", "IN_PROGRESS", "CANCELED"],
  DONE: ["IN_REVIEW"],
  CANCELED: ["TODO"],
};

export function canCreateTask(role: WorkspaceRole): boolean {
  return role === "OWNER" || role === "MEMBER";
}

export function canUpdateTask(role: WorkspaceRole): boolean {
  return role === "OWNER" || role === "MEMBER";
}

export function canUpdateTaskPriority(role: WorkspaceRole): boolean {
  return role === "OWNER";
}

/**
 * OWNER can delete any task; MEMBER can only delete tasks they created.
 */
export function canDeleteTask(role: WorkspaceRole, creatorId: string, actorId: string): boolean {
  if (role === "OWNER") return true;
  if (role === "MEMBER") return creatorId === actorId;
  return false;
}

export function canCreateComment(role: WorkspaceRole): boolean {
  return role === "OWNER" || role === "MEMBER";
}

/**
 * OWNER can always update status; MEMBER can only update if they are the assignee.
 */
export function canUpdateTaskStatus(
  role: WorkspaceRole,
  assigneeId: string | null,
  actorId: string
): boolean {
  if (role === "OWNER") return true;
  if (role === "MEMBER" && assigneeId === actorId) return true;
  return false;
}

export const PRIORITY_LABELS: Record<string, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  URGENT: "Urgent",
};

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/** Fixed-window limits enforced by services/rate-limit.service.ts (see ADR 0010). */
export const RATE_LIMITS = {
  /** Failed logins per email + IP. */
  loginFailure: { limit: 5, windowMs: 15 * MINUTE_MS },
  /** All login requests per IP. */
  loginIp: { limit: 100, windowMs: 15 * MINUTE_MS },
  registerIp: { limit: 10, windowMs: HOUR_MS },
  /** MCP requests per API token. */
  mcpToken: { limit: 120, windowMs: MINUTE_MS },
};
