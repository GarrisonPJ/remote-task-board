import { z } from "zod";
import { createTaskSchema, taskDraftSchema, type CreateTaskDraft } from "./task.schema";

// --- Draft tasks (free text -> 1..8 task drafts) ---

export const draftTasksInputSchema = z.object({
  projectId: createTaskSchema.shape.projectId,
  text: z.string().trim().min(1).max(2000),
  timeZone: z.string().max(64).optional(),
});

/**
 * Model-facing item: lenient about null for optional fields (models often emit null),
 * with the same limits as taskDraftSchema. Use toTaskDraft() before creating tasks.
 */
const draftItemSchema = z.object({
  title: taskDraftSchema.shape.title.describe("Concise task title, at most 120 characters, in the user's language."),
  description: (taskDraftSchema.shape.description.unwrap().nullable().optional()).describe(
    "Optional longer details; null or omit if none."
  ),
  priority: taskDraftSchema.shape.priority.describe("LOW, MEDIUM, HIGH or URGENT. MEDIUM if not stated."),
  dueDate: taskDraftSchema.shape.dueDate.describe('Due date as "YYYY-MM-DD", or null when no date is stated.'),
  assigneeId: z
    .string()
    .max(100)
    .nullable()
    .optional()
    .describe("Id returned by find_members for the named assignee. null when nobody is named, or the match is missing or ambiguous."),
  duplicateOfTaskId: z
    .string()
    .max(100)
    .nullable()
    .optional()
    .describe("Id returned by search_tasks of an existing task this draft duplicates. null when it is not a duplicate."),
});

export const MAX_DRAFT_TASKS = 8;

export const draftTasksOutputSchema = z.object({
  tasks: draftItemSchema.array().min(1).max(MAX_DRAFT_TASKS).describe("1 to 8 tasks extracted from the request."),
});

/** A streamed item: the guarded draft plus the server-resolved title of the task it duplicates (never from the model). */
const responseItemSchema = draftItemSchema.extend({ duplicateOfTitle: z.string().max(200).optional() });

// --- Server guard adjustments (D5) ---

export const DRAFT_ADJUSTMENT_FIELDS = ["dueDate", "assigneeId", "duplicateOfTaskId"] as const;
export const DRAFT_ADJUSTMENT_REASONS = ["PAST_DUE_DATE", "UNKNOWN_ASSIGNEE", "UNKNOWN_TASK"] as const;

/** A field the server reset to null after generation; `taskIndex` is the 0-based position in `tasks`. */
export const draftAdjustmentSchema = z.object({
  taskIndex: z.number().int().min(0),
  field: z.enum(DRAFT_ADJUSTMENT_FIELDS),
  reason: z.enum(DRAFT_ADJUSTMENT_REASONS),
});

/** Terminal error of a stream that failed after its first task text (the HTTP status was already 200). */
export const draftStreamErrorSchema = z.object({ code: z.string(), message: z.string() });

/**
 * What the draft route streams to the client: the model-facing output plus the server's adjustments and, when
 * the stream failed midway, a terminal `error`. `tasks` may be empty then. Use this (not draftTasksOutputSchema)
 * with useObject to read adjustments and the error.
 */
export const draftTasksResponseSchema = z.object({
  tasks: responseItemSchema.array().max(MAX_DRAFT_TASKS),
  adjustments: draftAdjustmentSchema.array().optional(),
  error: draftStreamErrorSchema.optional(),
});

export type DraftAdjustment = z.infer<typeof draftAdjustmentSchema>;
export type DraftTasksResponse = z.infer<typeof draftTasksResponseSchema>;
export type DraftTasksInput = z.infer<typeof draftTasksInputSchema>;
export type DraftTasksOutput = z.infer<typeof draftTasksOutputSchema>;

export type DraftItem = z.infer<typeof draftItemSchema>;
export type DraftResponseItem = z.infer<typeof responseItemSchema>;

/**
 * Normalizes a draft item into a strict TaskDraft (null description is omitted; null assigneeId is kept so
 * it can clear nothing). duplicateOfTaskId / duplicateOfTitle are deliberately dropped: they are hints, not task data.
 */
export function toTaskDraft(item: DraftItem): CreateTaskDraft {
  const { title, priority, dueDate, description, assigneeId } = item;
  const draft: CreateTaskDraft = { title, priority };
  if (dueDate !== undefined) draft.dueDate = dueDate;
  if (description != null) draft.description = description;
  if (assigneeId) draft.assigneeId = assigneeId;
  return draft;
}
