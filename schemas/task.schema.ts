import { z } from "zod";

const isoDateTimeSchema = z.string().datetime();
const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateOnly(value: string) {
  if (!dateOnlyPattern.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

const dueDateSchema = z
  .string()
  .refine(
    (value) =>
      isValidDateOnly(value) || isoDateTimeSchema.safeParse(value).success,
    "Expected YYYY-MM-DD or ISO datetime."
  );

export const createTaskSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
  assigneeId: z.string().nullable().optional(),
  dueDate: dueDateSchema.nullable().optional(),
});

/** One task proposed for batch creation: the user-editable subset of createTaskSchema (no re-stated rules). */
export const taskDraftSchema = createTaskSchema.pick({
  title: true,
  description: true,
  priority: true,
  dueDate: true,
  assigneeId: true,
});

export const createTasksSchema = z.object({
  projectId: createTaskSchema.shape.projectId,
  tasks: z.array(taskDraftSchema).min(1).max(8),
});

export const updateTaskSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).nullable().optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  assigneeId: z.string().nullable().optional(),
  dueDate: dueDateSchema.nullable().optional(),
});

const taskStatusEnum = z.enum(["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELED"]);

export const updateTaskStatusSchema = z.object({
  status: taskStatusEnum,
  // Optimistic concurrency (ADR 0003): the status the caller last saw; a mismatch is a 409.
  expectedStatus: taskStatusEnum.optional(),
});

export const updateTaskPrioritySchema = updateTaskSchema
  .pick({ priority: true })
  .required();

export const listTasksQuerySchema = z.object({
  projectId: z.string().optional(),
  workspaceId: z.string().optional(),
  status: z
    .enum(["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELED"])
    .optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  assigneeId: z.string().optional(),
  q: z.string().max(200).optional(),
  page: z.coerce.number().int().positive().max(10000).default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
  cursor: z.string().optional(),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type CreateTaskDraft = z.infer<typeof taskDraftSchema>;
export type CreateTasksInput = z.infer<typeof createTasksSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type UpdateTaskPriorityInput = z.infer<typeof updateTaskPrioritySchema>;
export type UpdateTaskStatusInput = z.infer<typeof updateTaskStatusSchema>;
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;
