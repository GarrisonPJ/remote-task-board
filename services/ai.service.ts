/**
 * AiService — orchestrates AI task drafting:
 * authorize -> quota -> stream -> usage completion.
 * Authorization runs BEFORE quota so non-members/viewers never consume quota or create usage rows.
 */

import type { LanguageModel } from "ai";
import { AppError } from "@/lib/errors";
import { getDraftModel } from "@/lib/ai/model";
import { AI_ABORTED_CODE, resolveTimeZone, streamDraftTasks, toAiError } from "@/lib/ai/draft-tasks";
import { assertCanCreateTask } from "./task.service";
import { admitAiRequest, completeAiRequest } from "./ai-usage.service";

export type StartTaskDraftInput = {
  userId: string;
  projectId: string;
  text: string;
  timeZone?: string;
  abortSignal?: AbortSignal;
  now?: Date;
  /** Injected model (tests). Defaults to getDraftModel(). */
  model?: { model: LanguageModel; modelId: string };
};

/**
 * Starts a streamed draft. Waits for the first text chunk (or error) before returning, so early provider
 * failures throw a mapped AppError. Returns a text stream of JSON that is progressively valid for
 * draftTasksOutputSchema (compatible with useObject).
 */
export async function startTaskDraft(input: StartTaskDraftInput): Promise<ReadableStream<string>> {
  const { userId, projectId, text, abortSignal } = input;
  await assertCanCreateTask(userId, projectId);

  const { model, modelId } = input.model ?? getDraftModel();
  const { usageId } = await admitAiRequest({ userId, projectId, feature: "draft-tasks", model: modelId });

  const startedAt = Date.now();
  let completed = false;
  const complete = async (
    status: "SUCCEEDED" | "FAILED" | "ABORTED",
    extra: { inputTokens?: number; outputTokens?: number; errorCode?: string } = {}
  ) => {
    if (completed) return;
    completed = true;
    try {
      await completeAiRequest(usageId, { status, latencyMs: Date.now() - startedAt, ...extra });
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
    ({ result, timeoutSignal } = streamDraftTasks(
      { text, now: input.now ?? new Date(), timeZone: resolveTimeZone(input.timeZone), model, abortSignal },
      (error) => (streamError = error)
    ));
    reader = result.stream.getReader();
  } catch (error) {
    throw await failWith(error);
  }

  type Part = { type: string; text?: string; error?: unknown };
  const nextTextDelta = async (): Promise<string | null> => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return null;
      const part = value as Part;
      if (part.type === "text-delta" && part.text) return part.text;
      if (part.type === "error") throw part.error;
      if (part.type === "abort") throw new DOMException("Aborted", "AbortError");
    }
  };

  let first: string | null;
  try {
    first = await nextTextDelta();
    if (first === null) throw streamError ?? new AppError("AI_BAD_OUTPUT", "The AI returned no output.", 502);
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw await failWith(error);
  }

  return new ReadableStream<string>({
    start(controller) {
      controller.enqueue(first as string);
    },
    async pull(controller) {
      try {
        const delta = await nextTextDelta();
        if (delta !== null) {
          controller.enqueue(delta);
          return;
        }
        if (streamError) throw streamError;
        await result.output; // validates the full object against draftTasksOutputSchema
        const usage = await result.totalUsage;
        await complete("SUCCEEDED", { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens });
        controller.close();
      } catch (error) {
        const mapped = await failWith(error);
        controller.error(mapped);
      }
    },
    async cancel() {
      await complete("ABORTED", { errorCode: AI_ABORTED_CODE });
      await reader.cancel().catch(() => undefined);
    },
  });
}
