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
});

export const draftTasksOutputSchema = z.object({
  tasks: draftItemSchema.array().min(1).max(8).describe("1 to 8 tasks extracted from the request."),
});

export type DraftTasksInput = z.infer<typeof draftTasksInputSchema>;
export type DraftTasksOutput = z.infer<typeof draftTasksOutputSchema>;

export type DraftItem = z.infer<typeof draftItemSchema>;

/** Normalizes a model draft item into a strict TaskDraft (null description is omitted). */
export function toTaskDraft(item: DraftItem): CreateTaskDraft {
  const { description, ...rest } = item;
  return description == null ? rest : { ...rest, description };
}
