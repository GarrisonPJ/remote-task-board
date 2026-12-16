/**
 * AiService — orchestrates AI task drafting:
 * authorize -> quota -> stream (with project-scoped lookup tools) -> guard -> usage completion.
 * Authorization runs BEFORE quota so non-members/viewers never consume quota or create usage rows.
 *
 * STREAMING CONTRACT (D5, compatible with @ai-sdk/react useObject, which concatenates the text stream,
 * parses it as partial JSON and validates the whole text at the end):
 *   - The body is ONE JSON document, append-only:  {"tasks":[ <task>, <task>, ... ],"adjustments":[ ... ]}
 *   - Each <task> is the server-GUARDED item (past dueDate / foreign assigneeId / foreign duplicateOfTaskId reset
 *     to null) in canonical key order, plus `duplicateOfTitle` (DB title of the surviving duplicate pointer). A task is written as ONE chunk once it is complete (the model started
 *     the next one, or finished), so rows appear task by task, not character by character. Nothing the client
 *     sees was ever unguarded, so nothing has to be retracted.
 *   - The tail appends `adjustments` (DraftAdjustment[], taskIndex = position in tasks). Parse the full
 *     text with draftTasksResponseSchema to read it; draftTasksOutputSchema simply strips it.
 *   - Before responding we await the first model text part, so early provider failures still get a real HTTP
 *     status (ADR 0007). The first chunk, `{"tasks":[`, is written right after it.
 *   - The final object is validated by the AI SDK; items streamed early must equal their validated
 *     counterparts, otherwise the stream fails with AI_BAD_OUTPUT.
 *   - A failure after the first text part cannot change the HTTP status, so the JSON is still closed normally:
 *     `],"adjustments":[...],"error":{"code","message"}}`. Tasks received before it stay valid drafts.
 */

import { parsePartialJson, type LanguageModel } from "ai";
import { AppError } from "@/lib/errors";
import { getDraftModel } from "@/lib/ai/model";
import {
  AI_ABORTED_CODE,
  resolveTimeZone,
  streamDraftTasks,
  toAiError,
  todayInTimeZone,
  type DraftContext,
} from "@/lib/ai/draft-tasks";
import { guardDraftItem, type GuardedItem } from "@/lib/ai/guards";
import { draftTasksOutputSchema, MAX_DRAFT_TASKS, type DraftAdjustment, type DraftItem } from "@/schemas/ai.schema";
import { assertCanCreateTask, findProjectTaskTitles, searchProjectTasks } from "./task.service";
import { findProjectMemberIds, listProjectMemberMatches } from "./workspace.service";
import { admitAiRequest, completeAiRequest } from "./ai-usage.service";

const itemSchema = draftTasksOutputSchema.shape.tasks.element;
const ITEM_KEYS = ["title", "description", "priority", "dueDate", "assigneeId", "duplicateOfTaskId"] as const;

/** Stable serialization of one draft item (known keys only, fixed order, undefined omitted). */
function canonicalItem(item: DraftItem): string {
  const out: Record<string, unknown> = {};
  for (const key of ITEM_KEYS) if (item[key] !== undefined) out[key] = item[key];
  return JSON.stringify(out);
}

export type StartTaskDraftInput = {
  userId: string;
  projectId: string;
  text: string;
  timeZone?: string;
  abortSignal?: AbortSignal;
  now?: Date;
  /** Injected model (tests). Defaults to getDraftModel(). */
  model?: { model: LanguageModel; modelId: string };
  /** Injected lookup tools (tests). Defaults to the DB-backed, project-scoped context. */
  context?: DraftContext;
};

/** DB-backed lookup tools: every read re-checks that `actorId` belongs to the project's workspace. */
export function createDraftContext(projectId: string, actorId: string): DraftContext {
  return {
    findMembers: (query) => listProjectMemberMatches(projectId, actorId, query, 5),
    searchTasks: (query) => searchProjectTasks(projectId, actorId, query, 10),
  };
}

/** Applies the D5 guards to one item, looking up only the ids the model actually returned. */
async function guardWithDb(
  item: DraftItem,
  index: number,
  scope: { projectId: string; userId: string; today: string }
): Promise<GuardedItem & { duplicateOfTitle?: string }> {
  const { projectId, userId, today } = scope;
  const [memberIds, taskTitles] = await Promise.all([
    item.assigneeId ? findProjectMemberIds(projectId, userId, [item.assigneeId]) : new Set<string>(),
    item.duplicateOfTaskId ? findProjectTaskTitles(projectId, userId, [item.duplicateOfTaskId]) : new Map<string, string>(),
  ]);
  const guarded = guardDraftItem(item, index, { today, memberIds, projectTaskIds: new Set(taskTitles.keys()) });
  const kept = guarded.item.duplicateOfTaskId;
  const duplicateOfTitle = kept ? taskTitles.get(kept) : undefined;
  return duplicateOfTitle === undefined ? guarded : { ...guarded, duplicateOfTitle };
}

/**
 * Starts a streamed draft. Waits for the first text chunk (or error) before returning, so early provider
 * failures throw a mapped AppError. Returns a text stream following the STREAMING CONTRACT above.
 */
export async function startTaskDraft(input: StartTaskDraftInput): Promise<ReadableStream<string>> {
  const { userId, projectId, text, abortSignal } = input;
  await assertCanCreateTask(userId, projectId);

  const { model, modelId } = input.model ?? getDraftModel();
  const { usageId } = await admitAiRequest({ userId, projectId, feature: "draft-tasks", model: modelId });

  const now = input.now ?? new Date();
  const timeZone = resolveTimeZone(input.timeZone);
  const scope = { projectId, userId, today: todayInTimeZone(now, timeZone) };

  const startedAt = Date.now();
  let completed = false;
  let toolCallCount: () => number = () => 0;
  const complete = async (
    status: "SUCCEEDED" | "FAILED" | "ABORTED",
    extra: { inputTokens?: number; outputTokens?: number; errorCode?: string } = {}
  ) => {
    if (completed) return;
    completed = true;
    try {
      await completeAiRequest(usageId, { status, latencyMs: Date.now() - startedAt, toolCalls: toolCallCount(), ...extra });
    } catch (error) {
      console.error("Failed to record AI usage:", error);
    }
  };
  const failWith = async (error: unknown): Promise<AppError> => {
    const mapped = toAiError(error, { clientSignal: abortSignal, timeoutSignal });
    await complete(mapped.code === AI_ABORTED_CODE ? "ABORTED" : "FAILED", { errorCode: mapped.code });
    return mapped;
  };

  let streamError: unknown;
  let timeoutSignal: AbortSignal;
  let reader: ReadableStreamDefaultReader<unknown>;
  let result: ReturnType<typeof streamDraftTasks>["result"];
  try {
    ({ result, timeoutSignal, toolCallCount } = streamDraftTasks(
      {
        text,
        now,
        timeZone,
        model,
        abortSignal,
        context: input.context ?? createDraftContext(projectId, userId),
      },
      (error) => (streamError = error)
    ));
    reader = result.stream.getReader();
  } catch (error) {
    throw await failWith(error);
  }

  // --- Task-by-task emission of guarded items ---
  const ready: string[] = []; // chunks waiting to be enqueued
  const adjustments: DraftAdjustment[] = [];
  const emittedRaw: string[] = []; // canonicalItem() of each emitted item, before guarding
  let stepText = ""; // text of the current model step (the answer; tool steps carry none)
  let finished = false;

  const emitItem = async (item: DraftItem) => {
    const index = emittedRaw.length;
    const guarded = await guardWithDb(item, index, scope);
    emittedRaw.push(canonicalItem(item));
    adjustments.push(...guarded.adjustments);
    const json = canonicalItem(guarded.item);
    // Title comes from the DB (never the model); appended after the canonical keys.
    const withTitle = guarded.duplicateOfTitle
      ? `${json.slice(0, -1)},"duplicateOfTitle":${JSON.stringify(guarded.duplicateOfTitle)}}`
      : json;
    ready.push((index > 0 ? "," : "") + withTitle);
  };

  /** Emits every item the model has finished writing (all but the last one still being written). */
  const ingest = async (delta: string) => {
    stepText += delta;
    const { value } = await parsePartialJson(stepText);
    const tasks = (value as { tasks?: unknown } | undefined)?.tasks;
    if (!Array.isArray(tasks)) return;
    while (emittedRaw.length < Math.min(tasks.length - 1, MAX_DRAFT_TASKS)) {
      const parsed = itemSchema.safeParse(tasks[emittedRaw.length]);
      if (!parsed.success) throw new AppError("AI_BAD_OUTPUT", "The AI returned an unusable response. Please try again.", 502);
      await emitItem(parsed.data);
    }
  };

  type Part = { type: string; text?: string; error?: unknown };
  /** Reads parts until a text delta; resets the step buffer on each new step. Returns null at stream end. */
  const nextTextDelta = async (): Promise<string | null> => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return null;
      const part = value as Part;
      if (part.type === "start-step") stepText = "";
      if (part.type === "text-delta" && part.text) return part.text;
      if (part.type === "error") throw part.error;
      if (part.type === "abort") throw new DOMException("Aborted", "AbortError");
    }
  };

  try {
    const first = await nextTextDelta();
    if (first === null) throw streamError ?? new AppError("AI_BAD_OUTPUT", "The AI returned no output.", 502);
    await ingest(first);
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw await failWith(error);
  }

  /** Runs once the model stream ended: validates, emits the rest, verifies early items, writes the tail. */
  const finalize = async () => {
    if (streamError) throw streamError;
    const final = await result.output; // validated against draftTasksOutputSchema
    if (final.tasks.length < emittedRaw.length) {
      throw new AppError("AI_BAD_OUTPUT", "The AI returned an unusable response. Please try again.", 502);
    }
    final.tasks.forEach((task, i) => {
      if (i < emittedRaw.length && emittedRaw[i] !== canonicalItem(task)) {
        throw new AppError("AI_BAD_OUTPUT", "The AI returned an unusable response. Please try again.", 502);
      }
    });
    for (const task of final.tasks.slice(emittedRaw.length)) await emitItem(task);
    const usage = await result.totalUsage;
    ready.push(`],"adjustments":${JSON.stringify(adjustments)}}`);
    await complete("SUCCEEDED", { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens });
    finished = true;
  };

  return new ReadableStream<string>({
    start(controller) {
      controller.enqueue('{"tasks":[');
    },
    async pull(controller) {
      try {
        while (ready.length === 0 && !finished) {
          const delta = await nextTextDelta();
          if (delta === null) await finalize();
          else await ingest(delta);
        }
        for (const chunk of ready.splice(0)) controller.enqueue(chunk);
        if (finished) controller.close();
      } catch (error) {
        const mapped = await failWith(error);
        if (mapped.code === AI_ABORTED_CODE) return controller.error(mapped); // the client is gone
        // Status 200 is already sent: flush what was ready and close the JSON with a terminal error.
        const { code, message } = mapped;
        for (const chunk of ready.splice(0)) controller.enqueue(chunk);
        controller.enqueue(`],"adjustments":${JSON.stringify(adjustments)},"error":${JSON.stringify({ code, message })}}`);
        controller.close();
      }
    },
    async cancel() {
      await complete("ABORTED", { errorCode: AI_ABORTED_CODE });
      await reader.cancel().catch(() => undefined);
    },
  });
}
