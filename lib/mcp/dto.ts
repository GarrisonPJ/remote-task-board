/**
 * Minimal DTOs exposed through MCP. Only ids, names and task fields: never password hashes,
 * token data, or the e-mail addresses of other users.
 */
import { z } from "zod";
import type { CommentDTO, ProjectDTO, TaskDTO, WorkspaceDTO, ActivityFeedItem } from "@/types/domain";

const STATUSES = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELED"] as const;
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
const ROLES = ["OWNER", "MEMBER", "VIEWER"] as const;

export const statusEnum = z.enum(STATUSES);
export const priorityEnum = z.enum(PRIORITIES);

const personSchema = z.object({ id: z.string(), name: z.string() });

export const workspaceOut = z.object({
  id: z.string(),
  name: z.string(),
  role: z.enum(ROLES),
});

export const projectOut = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
});

export const taskOut = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  status: statusEnum,
  priority: priorityEnum,
  creatorId: z.string(),
  assignee: personSchema.nullable(),
  dueDate: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const commentOut = z.object({
  id: z.string(),
  taskId: z.string(),
  author: personSchema,
  content: z.string(),
  createdAt: z.string(),
});

export const activityOut = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  taskTitle: z.string(),
  actor: personSchema,
  action: z.string(),
  fromStatus: z.string().nullable(),
  toStatus: z.string().nullable(),
  createdAt: z.string(),
});

export type WorkspaceOut = z.infer<typeof workspaceOut>;
export type ProjectOut = z.infer<typeof projectOut>;
export type TaskOut = z.infer<typeof taskOut>;
export type CommentOut = z.infer<typeof commentOut>;
export type ActivityOut = z.infer<typeof activityOut>;

export const toWorkspaceOut = (w: WorkspaceDTO): WorkspaceOut => ({ id: w.id, name: w.name, role: w.role });

export const toProjectOut = (p: ProjectDTO): ProjectOut => ({
  id: p.id,
  workspaceId: p.workspaceId,
  name: p.name,
  description: p.description ?? null,
});

export const toTaskOut = (t: TaskDTO): TaskOut => ({
  id: t.id,
  projectId: t.projectId,
  title: t.title,
  description: t.description ?? null,
  status: t.status,
  priority: t.priority,
  creatorId: t.creatorId,
  assignee: t.assignee ? { id: t.assignee.id, name: t.assignee.name } : null,
  dueDate: t.dueDate ?? null,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});

export const toCommentOut = (c: CommentDTO): CommentOut => ({
  id: c.id,
  taskId: c.taskId,
  author: { id: c.user.id, name: c.user.name },
  content: c.content,
  createdAt: c.createdAt,
});

export const toActivityOut = (a: ActivityFeedItem): ActivityOut => ({
  id: a.id,
  taskId: a.taskId,
  taskTitle: a.taskTitle,
  actor: { id: a.actor.id, name: a.actor.name },
  action: a.action,
  fromStatus: a.fromStatus,
  toStatus: a.toStatus,
  createdAt: a.createdAt,
});
