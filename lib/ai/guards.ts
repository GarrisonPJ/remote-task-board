import type { DraftAdjustment, DraftItem, DraftTasksOutput } from "@/schemas/ai.schema";

/**
 * Deterministic server guards applied to the model's final draft (D5, defense in depth).
 * Pure: no I/O. The caller supplies the facts (today, valid member ids, valid task ids).
 *
 * Rules, each resets the field to null and records an adjustment:
 * - dueDate earlier than `today` (the request's time zone)  -> PAST_DUE_DATE
 * - assigneeId not in `memberIds`                           -> UNKNOWN_ASSIGNEE
 * - duplicateOfTaskId not in `projectTaskIds`               -> UNKNOWN_TASK
 */
export type GuardContext = {
  /** "YYYY-MM-DD" in the request time zone. */
  today: string;
  /** Ids of the project's workspace members. */
  memberIds: ReadonlySet<string>;
  /** Ids of tasks that belong to the project. */
  projectTaskIds: ReadonlySet<string>;
};

export type GuardedItem = { item: DraftItem; adjustments: DraftAdjustment[] };

/** Date part of a "YYYY-MM-DD" or ISO datetime string (lexicographic order equals date order). */
const datePart = (value: string) => value.slice(0, 10);

/** Guards one draft item. Returns the same object reference when nothing changed. */
export function guardDraftItem(item: DraftItem, taskIndex: number, ctx: GuardContext): GuardedItem {
  const adjustments: DraftAdjustment[] = [];
  const patch: Partial<DraftItem> = {};

  if (item.dueDate != null && datePart(item.dueDate) < ctx.today) {
    patch.dueDate = null;
    adjustments.push({ taskIndex, field: "dueDate", reason: "PAST_DUE_DATE" });
  }
  if (item.assigneeId != null && !ctx.memberIds.has(item.assigneeId)) {
    patch.assigneeId = null;
    adjustments.push({ taskIndex, field: "assigneeId", reason: "UNKNOWN_ASSIGNEE" });
  }
  if (item.duplicateOfTaskId != null && !ctx.projectTaskIds.has(item.duplicateOfTaskId)) {
    patch.duplicateOfTaskId = null;
    adjustments.push({ taskIndex, field: "duplicateOfTaskId", reason: "UNKNOWN_TASK" });
  }

  return adjustments.length === 0 ? { item, adjustments } : { item: { ...item, ...patch }, adjustments };
}

/** Guards every task of the final object. Never mutates the input. */
export function applyDraftGuards(
  object: DraftTasksOutput,
  ctx: GuardContext
): { object: DraftTasksOutput; adjustments: DraftAdjustment[] } {
  const adjustments: DraftAdjustment[] = [];
  const tasks = object.tasks.map((task, index) => {
    const guarded = guardDraftItem(task, index, ctx);
    adjustments.push(...guarded.adjustments);
    return guarded.item;
  });
  return { object: { ...object, tasks }, adjustments };
}
