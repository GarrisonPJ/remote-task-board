/**
 * MCP server factory. One fresh server per request (stateless). Every tool is a thin adapter:
 * zod input -> existing service (called with the token owner's userId) -> minimal DTO.
 * Effective permission = token access ∩ workspace role: the services enforce the role,
 * this module enforces the token access (write tools are not even registered for READ_ONLY).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { AppError, ForbiddenError } from "@/lib/errors";
import { mapError } from "@/lib/error-mapping";
import { createTaskSchema, updateTaskSchema } from "@/schemas/task.schema";
import { createCommentSchema } from "@/schemas/comment.schema";
import { listWorkspaceActivity } from "@/services/activity.service";
import { createComment, listComments } from "@/services/comment.service";
import { getProjectById, listProjects } from "@/services/project.service";
import {
  createTask,
  getTaskById,
  listTasks,
  updateTask,
  updateTaskStatus,
} from "@/services/task.service";
import { listMyWorkspaces } from "@/services/workspace.service";
import {
  activityOut,
  commentOut,
  priorityEnum,
  projectOut,
  statusEnum,
  taskOut,
  toActivityOut,
  toCommentOut,
  toProjectOut,
  toTaskOut,
  toWorkspaceOut,
  workspaceOut,
} from "./dto";

export type McpAccess = "READ_ONLY" | "READ_WRITE";

export const MCP_MAX_PAGE_SIZE = 50;
const MAX_COMMENTS = 20;

const INSTRUCTIONS = [
  "Remote Task Board: a multi-tenant task tracker. Hierarchy: workspaces -> projects -> tasks (tasks have comments).",
  "Start with list_workspaces, then list_projects, then list_tasks. Always take ids from the list tools; never invent ids.",
  "Task statuses: TODO, IN_PROGRESS, IN_REVIEW, DONE, CANCELED. Priorities: LOW, MEDIUM, HIGH, URGENT.",
  "Status moves along a state machine (TODO->IN_PROGRESS->IN_REVIEW->DONE); pass expectedStatus to change_task_status to avoid overwriting concurrent changes.",
  "Your permissions are the intersection of the token access level and your role in each workspace. Tools never delete anything.",
].join("\n");

function ok(data: Record<string, unknown>, summary: string): CallToolResult {
  return {
    content: [{ type: "text", text: `${summary}\n${JSON.stringify(data)}` }],
    structuredContent: data,
  };
}

function fail(error: unknown): CallToolResult {
  const mapped = mapError(error);
  let text: string;
  if (mapped.code === "INTERNAL_SERVER_ERROR") {
    console.error("MCP tool error:", error);
    text = "INTERNAL_ERROR: Unexpected error.";
  } else {
    text = `${mapped.code}: ${mapped.message}`;
  }
  return { isError: true, content: [{ type: "text", text }] };
}

export function createMcpServer({
  userId,
  access,
}: {
  userId: string;
  access: McpAccess;
}): McpServer {
  const server = new McpServer(
    { name: "remote-task-board", version: "0.1.0" },
    { instructions: INSTRUCTIONS }
  );

  const canWrite = access === "READ_WRITE";
  const requireWrite = () => {
    if (!canWrite) throw new ForbiddenError();
  };
  /** Runs a handler, converting any thrown value into a T5-shaped tool error. */
  const run = async (fn: () => Promise<CallToolResult>): Promise<CallToolResult> => {
    try {
      return await fn();
    } catch (error) {
      return fail(error);
    }
  };

  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  const idField = (what: string) => z.string().min(1).describe(`${what} (from the list tools)`);

  // ---------------------------------------------------------------- read tools

  server.registerTool(
    "list_workspaces",
    {
      title: "List workspaces",
      description: "List the workspaces you belong to, with your role in each.",
      inputSchema: {},
      outputSchema: { workspaces: z.array(workspaceOut) },
      annotations: readOnly,
    },
    () =>
      run(async () => {
        const workspaces = (await listMyWorkspaces(userId)).map(toWorkspaceOut);
        return ok({ workspaces }, `${workspaces.length} workspace(s).`);
      })
  );

  server.registerTool(
    "list_projects",
    {
      title: "List projects",
      description: "List the projects of a workspace.",
      inputSchema: { workspaceId: idField("Workspace id") },
      outputSchema: { projects: z.array(projectOut) },
      annotations: readOnly,
    },
    ({ workspaceId }) =>
      run(async () => {
        const projects = (await listProjects(workspaceId, userId)).map(toProjectOut);
        return ok({ projects }, `${projects.length} project(s).`);
      })
  );

  server.registerTool(
    "list_tasks",
    {
      title: "List tasks",
      description: `List tasks of a project, newest first, with optional filters. Page size is at most ${MCP_MAX_PAGE_SIZE}.`,
      inputSchema: {
        projectId: idField("Project id"),
        status: statusEnum.optional(),
        priority: priorityEnum.optional(),
        assigneeId: z.string().min(1).optional().describe("Only tasks assigned to this user id"),
        search: z.string().min(1).max(200).optional().describe("Case-insensitive title substring"),
        page: z.number().int().positive().max(10_000).default(1),
        pageSize: z.number().int().positive().max(MCP_MAX_PAGE_SIZE).default(20),
      },
      outputSchema: {
        tasks: z.array(taskOut),
        page: z.number(),
        pageSize: z.number(),
        total: z.number(),
        totalPages: z.number(),
      },
      annotations: readOnly,
    },
    (args) =>
      run(async () => {
        // listTasks silently returns nothing for foreign projects; resolve the project first so
        // a non-member gets NOT_FOUND like every other tool.
        await getProjectById(args.projectId, userId);
        const result = await listTasks(
          {
            projectId: args.projectId,
            status: args.status,
            priority: args.priority,
            assigneeId: args.assigneeId,
            q: args.search,
            page: args.page,
            pageSize: args.pageSize,
          },
          userId
        );
        return ok(
          {
            tasks: result.items.map(toTaskOut),
            page: result.meta.page,
            pageSize: result.meta.pageSize,
            total: result.meta.total,
            totalPages: result.meta.totalPages,
          },
          `${result.items.length} of ${result.meta.total} task(s), page ${result.meta.page}/${result.meta.totalPages}.`
        );
      })
  );

  server.registerTool(
    "get_task",
    {
      title: "Get task",
      description: `Get one task with your role in its workspace and its ${MAX_COMMENTS} most recent comments.`,
      inputSchema: { taskId: idField("Task id") },
      outputSchema: {
        task: taskOut,
        role: z.enum(["OWNER", "MEMBER", "VIEWER"]),
        comments: z.array(commentOut),
      },
      annotations: readOnly,
    },
    ({ taskId }) =>
      run(async () => {
        const { task, userRole } = await getTaskById(taskId, userId);
        const comments = (await listComments(taskId, userId, MAX_COMMENTS)).map(toCommentOut);
        return ok({ task: toTaskOut(task), role: userRole, comments }, `Task "${task.title}" (${task.status}).`);
      })
  );

  server.registerTool(
    "list_recent_activity",
    {
      title: "List recent activity",
      description:
        "Recent task events (created, status changed, updated, deleted) of a workspace, newest first. Workspace OWNER only.",
      inputSchema: {
        workspaceId: idField("Workspace id"),
        limit: z.number().int().positive().max(MCP_MAX_PAGE_SIZE).default(20),
      },
      outputSchema: { activity: z.array(activityOut) },
      annotations: readOnly,
    },
    ({ workspaceId, limit }) =>
      run(async () => {
        const activity = (await listWorkspaceActivity(workspaceId, userId, limit)).map(toActivityOut);
        return ok({ activity }, `${activity.length} activity entr${activity.length === 1 ? "y" : "ies"}.`);
      })
  );

  if (!canWrite) return server;

  // --------------------------------------------------------------- write tools

  server.registerTool(
    "create_task",
    {
      title: "Create task",
      description: "Create a task (status TODO) in a project. Needs the OWNER or MEMBER role.",
      inputSchema: {
        projectId: idField("Project id"),
        title: createTaskSchema.shape.title,
        description: createTaskSchema.shape.description,
        priority: createTaskSchema.shape.priority,
        dueDate: createTaskSchema.shape.dueDate.describe("YYYY-MM-DD or ISO datetime"),
        assigneeId: createTaskSchema.shape.assigneeId.describe("User id of a workspace member"),
      },
      outputSchema: { task: taskOut },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) =>
      run(async () => {
        requireWrite();
        const task = toTaskOut(await createTask(createTaskSchema.parse(args), userId));
        return ok({ task }, `Created task "${task.title}" (${task.id}).`);
      })
  );

  server.registerTool(
    "update_task",
    {
      title: "Update task",
      description:
        "Update fields of a task (not its status; use change_task_status). Only provided fields change. Changing priority needs the OWNER role.",
      inputSchema: {
        taskId: idField("Task id"),
        title: updateTaskSchema.shape.title,
        description: updateTaskSchema.shape.description,
        priority: updateTaskSchema.shape.priority,
        dueDate: updateTaskSchema.shape.dueDate.describe("YYYY-MM-DD or ISO datetime; null clears"),
        assigneeId: updateTaskSchema.shape.assigneeId.describe("User id of a workspace member; null unassigns"),
      },
      outputSchema: { task: taskOut },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ taskId, ...fields }) =>
      run(async () => {
        requireWrite();
        const input = updateTaskSchema.parse(fields);
        if (Object.values(input).every((v) => v === undefined)) {
          throw new AppError("VALIDATION_ERROR", "Provide at least one field to update.", 400);
        }
        const task = toTaskOut(await updateTask(taskId, input, userId));
        return ok({ task }, `Updated task "${task.title}".`);
      })
  );

  server.registerTool(
    "change_task_status",
    {
      title: "Change task status",
      description:
        "Move a task to a new status along the allowed transitions. Pass expectedStatus to fail with CONFLICT (including the current status) if the task was changed meanwhile. OWNER, or MEMBER who is the assignee.",
      inputSchema: {
        taskId: idField("Task id"),
        status: statusEnum,
        expectedStatus: statusEnum.optional().describe("The status you believe the task currently has"),
      },
      outputSchema: { task: taskOut },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ taskId, status, expectedStatus }) =>
      run(async () => {
        requireWrite();
        const task = toTaskOut(await updateTaskStatus(taskId, { status }, userId, { expectedStatus }));
        return ok({ task }, `Task "${task.title}" is now ${task.status}.`);
      })
  );

  server.registerTool(
    "add_comment",
    {
      title: "Add comment",
      description: "Add a comment to a task. Needs the OWNER or MEMBER role.",
      inputSchema: { taskId: idField("Task id"), content: createCommentSchema.shape.content },
      outputSchema: { comment: commentOut },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ taskId, content }) =>
      run(async () => {
        requireWrite();
        const comment = toCommentOut(await createComment(taskId, content, userId));
        return ok({ comment }, `Added comment ${comment.id}.`);
      })
  );

  return server;
}
