/**
 * TaskService — core task business logic.
 * Covers CRUD, state-machine transitions, permission matrix, filtering/pagination,
 * and atomic ActivityLog writes via Prisma transactions.
 */

import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import {
  ForbiddenError,
  NotFoundError,
  ConflictError,
  AppError,
} from "@/lib/errors";
import {
  VALID_TRANSITIONS,
  canCreateTask,
  canUpdateTask,
  canUpdateTaskPriority,
  canDeleteTask,
  canUpdateTaskStatus,
} from "@/lib/constants";
import type {
  CreateTaskDraft,
  CreateTaskInput,
  UpdateTaskInput,
  UpdateTaskStatusInput,
} from "@/schemas/task.schema";
import type { WorkspaceRole, TaskStatus } from "@/lib/constants";
import type { TaskDTO, TaskStats, TaskDetailResult } from "@/types/domain";
import { toTaskDTO } from "./task-mapper";
import { searchTerms } from "./workspace.service";

export { listTasks } from "./task-list.service";

// ============================================================
// getTaskStats — dashboard stat cards
// ============================================================

/** Returns task counts for the dashboard stat cards. Uses Prisma counts to avoid fetching full records. */
export async function getTaskStats(actorId: string): Promise<TaskStats> {
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId: actorId },
    select: { workspaceId: true },
  });
  const workspaceIds = memberships.map((m) => m.workspaceId);

  const projects = await prisma.project.findMany({
    where: { workspaceId: { in: workspaceIds } },
    select: { id: true },
  });
  const projectIds = projects.map((p) => p.id);

  const [total, openTasks, inReview] = await Promise.all([
    prisma.task.count({ where: { projectId: { in: projectIds } } }),
    prisma.task.count({
      where: {
        projectId: { in: projectIds },
        status: { notIn: ["DONE", "CANCELED"] },
      },
    }),
    prisma.task.count({
      where: {
        projectId: { in: projectIds },
        status: "IN_REVIEW",
      },
    }),
  ]);

  return { total, openTasks, inReview };
}

// ============================================================
// Shared helpers
// ============================================================

/**
 * Fetches a task with a nested permission check (task -> project -> workspace -> membership).
 * Data isolation is enforced by joining through the three-table chain.
 */
async function getTaskWithPermission(taskId: string, actorId: string) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      project: {
        include: {
          workspace: {
            include: {
              members: {
                where: { userId: actorId },
                select: { role: true },
              },
            },
          },
        },
      },
    },
  });

  if (!task) throw new NotFoundError("Task");

  // members[0] is the filtered record; an empty array means the user is not in this workspace.
  const member = task.project.workspace.members[0];
  if (!member) throw new NotFoundError("Task");

  return { task, role: member.role as WorkspaceRole };
}

/**
 * Ensures the assignee is a member of the project's workspace,
 * preventing cross-workspace assignment that could leak permissions.
 */
async function validateAssigneeInWorkspace(
  projectId: string,
  assigneeId: string
): Promise<void> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { workspaceId: true },
  });
  if (!project) throw new NotFoundError("Project");

  const member = await prisma.workspaceMember.findUnique({
    where: {
      workspaceId_userId: {
        workspaceId: project.workspaceId,
        userId: assigneeId,
      },
    },
  });
  if (!member) {
    throw new AppError(
      "INVALID_ASSIGNEE",
      "Assignee must be a member of the workspace.",
      400
    );
  }
}

function parseDueDateInput(dueDate: string | null | undefined): Date | null | undefined {
  if (dueDate === undefined) return undefined;
  if (dueDate === null) return null;

  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(dueDate)
    ? `${dueDate}T00:00:00.000Z`
    : dueDate;
  return new Date(normalized);
}

// ============================================================
// Internal mutation pipeline
// ============================================================

type TaskWithProject = Prisma.TaskGetPayload<{
  include: {
    project: {
      include: { workspace: { include: { members: { select: { role: true } } } } };
    };
  };
}>;

/** Context for mutations on an existing task. */
type TaskContext = {
  task: TaskWithProject;
  role: WorkspaceRole;
};

/** Context for mutations scoped to a project (no task exists yet, e.g. createTask). */
type ProjectContext = {
  role: WorkspaceRole;
};

type MutationDescriptor<TInput, TResult, TContext> = {
  input: TInput;
  actorId: string;
  authorize: (ctx: TContext) => void;
  execute: (ctx: TContext) => Promise<TResult>;
};

/**
 * Pipeline for mutations on an existing task:
 * resolve context (task + role) -> authorize -> execute.
 */
async function executeTaskMutation<TInput, TResult>(
  desc: MutationDescriptor<TInput, TResult, TaskContext> & { taskId: string }
): Promise<TResult> {
  const ctx = await getTaskWithPermission(desc.taskId, desc.actorId);
  desc.authorize(ctx);
  return desc.execute(ctx);
}

/**
 * Pipeline for mutations scoped to a project (no task yet):
 * resolve context (role) -> authorize -> execute.
 */
async function executeProjectMutation<TInput, TResult>(
  desc: MutationDescriptor<TInput, TResult, ProjectContext> & {
    projectId: string;
  }
): Promise<TResult> {
  const project = await prisma.project.findUnique({
    where: { id: desc.projectId },
    include: {
      workspace: {
        include: {
          members: {
            where: { userId: desc.actorId },
            select: { role: true },
          },
        },
      },
    },
  });

  if (!project) throw new NotFoundError("Project");
  const member = project.workspace.members[0];
  if (!member) throw new NotFoundError("Project");

  const ctx: ProjectContext = { role: member.role as WorkspaceRole };
  desc.authorize(ctx);
  return desc.execute(ctx);
}

// ============================================================
// createTask
// ============================================================

/** Creates a task with permission check, assignee validation, and creator injection. */
export async function createTask(
  input: CreateTaskInput,
  actorId: string
): Promise<TaskDTO> {
  return executeProjectMutation({
    input,
    actorId,
    projectId: input.projectId,
    authorize: authorizeCreate,
    execute: async () => {
      // Validate assignee is a member of the same workspace.
      if (input.assigneeId) {
        await validateAssigneeInWorkspace(input.projectId, input.assigneeId);
      }

      return prisma.$transaction((tx) =>
        insertTaskWithActivity(tx, input.projectId, actorId, {
          title: input.title,
          description: input.description,
          priority: input.priority,
          assigneeId: input.assigneeId,
          dueDate: input.dueDate,
        })
      );
    },
  });
}

/** Rules shared by createTask and the batch path: 404 for non-members, 403 without create permission. */
function authorizeCreate({ role }: ProjectContext): void {
  if (!canCreateTask(role)) throw new ForbiddenError();
}

/** Throws NotFoundError (non-member / missing project) or ForbiddenError (cannot create tasks). */
export async function assertCanCreateTask(
  userId: string,
  projectId: string
): Promise<void> {
  await executeProjectMutation({
    input: undefined,
    actorId: userId,
    projectId,
    authorize: authorizeCreate,
    execute: async () => undefined,
  });
}

/** Creates 1..8 tasks in ONE transaction after ONE authorization check; one ActivityLog row per task. */
export async function createTasks(
  userId: string,
  projectId: string,
  drafts: CreateTaskDraft[]
): Promise<TaskDTO[]> {
  if (drafts.length < 1 || drafts.length > 8) {
    throw new AppError("VALIDATION_ERROR", "Between 1 and 8 tasks are required.", 400);
  }
  return executeProjectMutation({
    input: drafts,
    actorId: userId,
    projectId,
    authorize: authorizeCreate,
    execute: async () => {
      // Same rule as createTask: every assignee must belong to the project's workspace (checked before any write).
      for (const assigneeId of new Set(drafts.map((d) => d.assigneeId).filter((id): id is string => !!id))) {
        await validateAssigneeInWorkspace(projectId, assigneeId);
      }
      return prisma.$transaction(async (tx) => {
        const created: TaskDTO[] = [];
        // Sequential on purpose: keeps creation order stable and one tx connection.
        for (const draft of drafts) {
          created.push(await insertTaskWithActivity(tx, projectId, userId, draft));
        }
        return created;
      });
    },
  });
}

type NewTaskFields = Pick<CreateTaskInput, "title"> &
  Partial<Pick<CreateTaskInput, "description" | "priority" | "assigneeId" | "dueDate">>;

/** Inserts one task (creatorId from the actor) plus its CREATED ActivityLog row inside `tx`. */
async function insertTaskWithActivity(
  tx: Prisma.TransactionClient,
  projectId: string,
  actorId: string,
  fields: NewTaskFields
): Promise<TaskDTO> {
  const task = await tx.task.create({
    data: {
      projectId,
      title: fields.title,
      description: fields.description,
      priority: fields.priority ?? "MEDIUM",
      assigneeId: fields.assigneeId ?? null,
      dueDate: parseDueDateInput(fields.dueDate) ?? null,
      creatorId: actorId,
      status: "TODO",
    },
    include: {
      assignee: {
        select: { id: true, name: true, email: true },
      },
    },
  });

  await tx.activityLog.create({
    data: {
      taskId: task.id,
      projectId,
      actorId,
      action: "CREATED",
      toStatus: "TODO",
      details: JSON.stringify({ title: task.title }),
    },
  });

  return toTaskDTO(task);
}

// ============================================================
// updateTaskStatus — state machine + atomic ActivityLog
// ============================================================

/**
 * Updates a task's status with state-machine validation, permission check,
 * and an atomic transaction that writes both the status change and ActivityLog.
 */
export async function updateTaskStatus(
  taskId: string,
  input: UpdateTaskStatusInput,
  actorId: string,
  options: { expectedStatus?: TaskStatus } = {}
): Promise<TaskDTO> {
  return executeTaskMutation({
    input,
    actorId,
    taskId,
    authorize: (ctx) => {
      // Caller-supplied precondition (e.g. MCP clients): fail before any write if the task moved on.
      if (options.expectedStatus && options.expectedStatus !== ctx.task.status) {
        throw new ConflictError(
          `Task status is ${ctx.task.status}, not the expected ${options.expectedStatus}.`
        );
      }
      // Validate state transition
      const validTargets = VALID_TRANSITIONS[ctx.task.status as TaskStatus];
      if (!validTargets.includes(input.status)) {
        throw new AppError(
          "INVALID_TRANSITION",
          `Cannot transition from ${ctx.task.status} to ${input.status}. Valid transitions: ${validTargets.join(", ")}`,
          400
        );
      }

      // Permission: OWNER is all-powerful, MEMBER must be the assignee.
      if (!canUpdateTaskStatus(ctx.role, ctx.task.assigneeId, actorId)) {
        throw new ForbiddenError();
      }
    },
    execute: async (ctx) => {
      // Atomic transaction: update status + write ActivityLog as a single unit.
      try {
        const [updatedTask] = await prisma.$transaction([
          prisma.task.update({
            where: { id: taskId, status: ctx.task.status },
            data: { status: input.status },
            include: {
              assignee: {
                select: { id: true, name: true, email: true },
              },
            },
          }),
          prisma.activityLog.create({
            data: {
              taskId,
              projectId: ctx.task.projectId,
              actorId,
              action: "STATUS_CHANGED",
              fromStatus: ctx.task.status,
              toStatus: input.status,
            },
          }),
        ]);

        return toTaskDTO(updatedTask);
      } catch (error) {
        // The conditional update matched no row: the task was deleted or its status changed.
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2025"
        ) {
          const stillExists = await prisma.task.findUnique({
            where: { id: taskId },
            select: { id: true },
          });
          if (!stillExists) throw new NotFoundError("Task");
          throw new ConflictError(
            "Task status was changed by someone else. Refresh and try again."
          );
        }
        throw error;
      }
    },
  });
}

// ============================================================
// getTaskById — detail with ActivityLog timeline
// ============================================================

/** Gets a task by ID with assignee, activity logs, and permission check. */
export async function getTaskById(
  taskId: string,
  actorId: string
): Promise<TaskDetailResult> {
  const t = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      assignee: {
        select: { id: true, name: true, email: true },
      },
      activityLogs: {
        take: 10,
        orderBy: { createdAt: "desc" },
        include: {
          actor: { select: { id: true, name: true, email: true } },
        },
      },
      project: {
        include: {
          workspace: {
            include: {
              members: {
                where: { userId: actorId },
                select: { role: true },
              },
            },
          },
        },
      },
    },
  });

  if (!t) throw new NotFoundError("Task");

  const member = t.project.workspace.members[0];
  if (!member) throw new NotFoundError("Task");

  return {
    task: toTaskDTO(t),
    userRole: member.role as WorkspaceRole,
  };
}

// ============================================================
// updateTask
// ============================================================

export async function updateTask(
  taskId: string,
  input: UpdateTaskInput,
  actorId: string
): Promise<TaskDTO> {
  return executeTaskMutation({
    input,
    actorId,
    taskId,
    authorize: ({ role }) => {
      if (!canUpdateTask(role)) throw new ForbiddenError();
    },
    execute: async (ctx) => {
      // If changing assignee, verify the new assignee is in the workspace.
      if (input.assigneeId) {
        await validateAssigneeInWorkspace(ctx.task.projectId, input.assigneeId);
      }

      return prisma.$transaction(async (tx) => {
        const updated = await tx.task.update({
          where: { id: taskId },
          data: {
            title: input.title,
            description: input.description,
            priority: input.priority,
            assigneeId: input.assigneeId,
            dueDate: parseDueDateInput(input.dueDate),
          },
          include: {
            assignee: {
              select: { id: true, name: true, email: true },
            },
          },
        });

        const changes: Record<string, unknown> = {};
        if (input.title !== undefined && input.title !== ctx.task.title) {
          changes.title = input.title;
        }
        if (
          input.description !== undefined &&
          input.description !== ctx.task.description
        ) {
          changes.description = input.description;
        }
        if (input.priority !== undefined && input.priority !== ctx.task.priority) {
          if (!canUpdateTaskPriority(ctx.role)) {
            throw new ForbiddenError();
          }
          changes.priority = input.priority;
        }
        if (
          input.assigneeId !== undefined &&
          input.assigneeId !== ctx.task.assigneeId
        ) {
          changes.assigneeId = input.assigneeId;
        }
        if (
          input.dueDate !== undefined &&
          updated.dueDate?.getTime() !== ctx.task.dueDate?.getTime()
        ) {
          changes.dueDate = input.dueDate;
        }

        if (Object.keys(changes).length > 0) {
          await tx.activityLog.create({
            data: {
              taskId,
              projectId: ctx.task.projectId,
              actorId,
              action: "UPDATED",
              details: JSON.stringify(changes),
            },
          });
        }

        return toTaskDTO(updated);
      });
    },
  });
}

// ============================================================
// deleteTask
// ============================================================

export async function deleteTask(
  taskId: string,
  actorId: string
): Promise<void> {
  return executeTaskMutation({
    input: undefined,
    actorId,
    taskId,
    authorize: (ctx) => {
      if (!canDeleteTask(ctx.role, ctx.task.creatorId, actorId))
        throw new ForbiddenError();
    },
    execute: async (ctx) => {
      await prisma.$transaction(async (tx) => {
        await tx.activityLog.create({
          data: {
            taskId: null,
            projectId: ctx.task.projectId,
            actorId,
            action: "DELETED",
            details: JSON.stringify({ title: ctx.task.title }),
          },
        });
        await tx.task.delete({ where: { id: taskId } });
      });
    },
  });
}

// ============================================================
// Project-scoped task lookups (AI drafting tools and guards)
// ============================================================

export type ProjectTaskMatch = { id: string; title: string; status: TaskStatus };

/**
 * Open (not DONE / CANCELED) tasks of ONE project whose title contains any search term,
 * best match first (most terms matched, then newest). Id, title and status only.
 * Empty when the actor is not a member of the project's workspace.
 */
export async function searchProjectTasks(
  projectId: string,
  actorId: string,
  query: string,
  limit = 10
): Promise<ProjectTaskMatch[]> {
  const terms = searchTerms(query);
  if (terms.length === 0) return [];
  const rows = await prisma.task.findMany({
    where: {
      projectId,
      project: { workspace: { members: { some: { userId: actorId } } } },
      status: { notIn: ["DONE", "CANCELED"] },
      OR: terms.map((t) => ({ title: { contains: t, mode: "insensitive" as const } })),
    },
    select: { id: true, title: true, status: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 50,
  });
  const lowered = terms.map((t) => t.toLowerCase());
  const score = (title: string) => {
    const lower = title.toLowerCase();
    return lowered.filter((t) => lower.includes(t)).length;
  };
  return rows
    .map((r) => ({ match: { id: r.id, title: r.title, status: r.status as TaskStatus }, score: score(r.title) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(Math.max(limit, 1), 20))
    .map((r) => r.match);
}

/** Subset of `taskIds` that belong to the project (empty when the actor is not in its workspace). */
export async function findProjectTaskIds(
  projectId: string,
  actorId: string,
  taskIds: string[]
): Promise<Set<string>> {
  if (taskIds.length === 0) return new Set();
  const rows = await prisma.task.findMany({
    where: {
      id: { in: taskIds },
      projectId,
      project: { workspace: { members: { some: { userId: actorId } } } },
    },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

/** Like findProjectTaskIds, but returns id -> title (titles come from the DB, for display next to a duplicate hint). */
export async function findProjectTaskTitles(
  projectId: string,
  actorId: string,
  taskIds: string[]
): Promise<Map<string, string>> {
  if (taskIds.length === 0) return new Map();
  const rows = await prisma.task.findMany({
    where: {
      id: { in: taskIds },
      projectId,
      project: { workspace: { members: { some: { userId: actorId } } } },
    },
    select: { id: true, title: true },
  });
  return new Map(rows.map((r) => [r.id, r.title]));
}
