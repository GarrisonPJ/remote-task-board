import { describe, it, expect } from "vitest";
import { applyDraftGuards, guardDraftItem, type GuardContext } from "@/lib/ai/guards";
import { todayInTimeZone } from "@/lib/ai/draft-tasks";
import { draftTasksResponseSchema, toTaskDraft, type DraftItem, type DraftTasksOutput } from "@/schemas/ai.schema";

const ctx: GuardContext = {
  today: "2026-12-15",
  memberIds: new Set(["u1", "u2"]),
  projectTaskIds: new Set(["t1"]),
};
const item = (extra: Partial<DraftItem> = {}): DraftItem => ({ title: "x", priority: "MEDIUM", dueDate: null, ...extra });
const output = (...tasks: DraftItem[]): DraftTasksOutput => ({ tasks });

describe("applyDraftGuards", () => {
  it("is a no-op for a clean draft (same item objects, no adjustments)", () => {
    const o = output(item({ dueDate: "2026-12-20", assigneeId: "u1", duplicateOfTaskId: "t1" }), item());
    const r = applyDraftGuards(o, ctx);
    expect(r.adjustments).toEqual([]);
    expect(r.object).toEqual(o);
    expect(r.object.tasks[0]).toBe(o.tasks[0]);
  });

  it("keeps today and future dates, nulls past dates (PAST_DUE_DATE)", () => {
    const r = applyDraftGuards(
      output(item({ dueDate: "2026-12-15" }), item({ dueDate: "2026-12-14" }), item({ dueDate: "2025-01-01" })),
      ctx
    );
    expect(r.object.tasks.map((t) => t.dueDate)).toEqual(["2026-12-15", null, null]);
    expect(r.adjustments).toEqual([
      { taskIndex: 1, field: "dueDate", reason: "PAST_DUE_DATE" },
      { taskIndex: 2, field: "dueDate", reason: "PAST_DUE_DATE" },
    ]);
  });

  it("compares the date part of ISO datetimes", () => {
    const r = applyDraftGuards(output(item({ dueDate: "2026-12-14T23:59:00.000Z" }), item({ dueDate: "2026-12-15T00:00:00.000Z" })), ctx);
    expect(r.object.tasks.map((t) => t.dueDate)).toEqual([null, "2026-12-15T00:00:00.000Z"]);
  });

  it("nulls an assignee that is not a project member (UNKNOWN_ASSIGNEE)", () => {
    const r = applyDraftGuards(output(item({ assigneeId: "u2" }), item({ assigneeId: "outsider" })), ctx);
    expect(r.object.tasks.map((t) => t.assigneeId)).toEqual(["u2", null]);
    expect(r.adjustments).toEqual([{ taskIndex: 1, field: "assigneeId", reason: "UNKNOWN_ASSIGNEE" }]);
  });

  it("nulls a duplicateOfTaskId outside the project (UNKNOWN_TASK)", () => {
    const r = applyDraftGuards(output(item({ duplicateOfTaskId: "other-project-task" }), item({ duplicateOfTaskId: "t1" })), ctx);
    expect(r.object.tasks.map((t) => t.duplicateOfTaskId)).toEqual([null, "t1"]);
    expect(r.adjustments).toEqual([{ taskIndex: 0, field: "duplicateOfTaskId", reason: "UNKNOWN_TASK" }]);
  });

  it("records every rule that fires on one task and never mutates the input", () => {
    const o = output(item({ dueDate: "2020-01-01", assigneeId: "nope", duplicateOfTaskId: "nope" }));
    const snapshot = JSON.stringify(o);
    const r = applyDraftGuards(o, ctx);
    expect(r.adjustments.map((a) => a.reason)).toEqual(["PAST_DUE_DATE", "UNKNOWN_ASSIGNEE", "UNKNOWN_TASK"]);
    expect(r.object.tasks[0]).toMatchObject({ dueDate: null, assigneeId: null, duplicateOfTaskId: null });
    expect(JSON.stringify(o)).toBe(snapshot);
  });

  it("treats undefined/null ids and dates as nothing to guard", () => {
    const r = applyDraftGuards(output(item({ assigneeId: null, duplicateOfTaskId: undefined, dueDate: undefined })), ctx);
    expect(r.adjustments).toEqual([]);
  });

  it("guardDraftItem uses the given index in adjustments", () => {
    expect(guardDraftItem(item({ assigneeId: "x" }), 5, ctx).adjustments).toEqual([
      { taskIndex: 5, field: "assigneeId", reason: "UNKNOWN_ASSIGNEE" },
    ]);
  });
});

describe("todayInTimeZone", () => {
  it("uses the request time zone, falling back to UTC", () => {
    const now = new Date("2026-12-14T23:30:00Z");
    expect(todayInTimeZone(now, "UTC")).toBe("2026-12-14");
    expect(todayInTimeZone(now, "Asia/Tokyo")).toBe("2026-12-15");
    expect(todayInTimeZone(now, "Not/AZone")).toBe("2026-12-14");
    expect(todayInTimeZone(now)).toBe("2026-12-14");
  });
});

describe("draft schema additions", () => {
  it("accepts optional/null assigneeId and duplicateOfTaskId, and the adjustments tail", () => {
    const parsed = draftTasksResponseSchema.parse({
      tasks: [{ title: "a", priority: "LOW", dueDate: null, assigneeId: null, duplicateOfTaskId: "t1" }, { title: "b", priority: "LOW" }],
      adjustments: [{ taskIndex: 0, field: "dueDate", reason: "PAST_DUE_DATE" }],
    });
    expect(parsed.adjustments).toHaveLength(1);
  });

  it("toTaskDraft carries assigneeId but drops duplicateOfTaskId", () => {
    const draft = toTaskDraft(item({ assigneeId: "u1", duplicateOfTaskId: "t1", description: "d" }));
    expect(draft).toEqual({ title: "x", priority: "MEDIUM", dueDate: null, description: "d", assigneeId: "u1" });
    expect(draft).not.toHaveProperty("duplicateOfTaskId");
    expect(toTaskDraft(item({ assigneeId: null }))).not.toHaveProperty("assigneeId");
  });
});
