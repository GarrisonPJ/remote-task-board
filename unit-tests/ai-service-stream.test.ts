import { describe, it, expect, vi } from "vitest";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

// The service's DB collaborators are faked: this file tests how the stream is composed, not the guards' queries.
vi.mock("@/services/task.service", () => ({
  assertCanCreateTask: async () => undefined,
  findProjectTaskTitles: async () => new Map<string, string>(),
  searchProjectTasks: async () => [],
}));
vi.mock("@/services/workspace.service", () => ({
  findProjectMemberIds: async () => new Set<string>(),
  listProjectMemberMatches: async () => [],
}));
vi.mock("@/services/ai-usage.service", () => ({
  admitAiRequest: async () => ({ usageId: "usage-1" }),
  completeAiRequest: async () => undefined,
}));

import { startTaskDraft } from "@/services/ai.service";
import { draftTasksResponseSchema } from "@/schemas/ai.schema";

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
const stop = { type: "finish" as const, finishReason: { unified: "stop" as const, raw: undefined }, usage };
const task = (title: string) => ({ title, priority: "MEDIUM", dueDate: null });
const answer = (titles: string[]) => JSON.stringify({ tasks: titles.map(task) });

/** One text part per step, delivered in 4 deltas; `toolCall` ends the step with a lookup call. */
function stepChunks(text: string, toolCall = false) {
  const n = 4;
  const deltas = Array.from({ length: n }, (_, i) => text.slice(Math.floor((i * text.length) / n), Math.floor(((i + 1) * text.length) / n)));
  return [
    { type: "text-start" as const, id: "t" },
    ...deltas.map((delta) => ({ type: "text-delta" as const, id: "t", delta })),
    { type: "text-end" as const, id: "t" },
    ...(toolCall ? [{ type: "tool-call" as const, toolCallId: "c1", toolName: "find_members", input: '{"query":"x"}' }] : []),
    toolCall ? { ...stop, finishReason: { unified: "tool-calls" as const, raw: undefined } } : stop,
  ];
}

function modelWithSteps(steps: { text: string; toolCall?: boolean }[]) {
  let call = 0;
  return {
    modelId: "test-model",
    model: new MockLanguageModelV4({
      doStream: async () => {
        const step = steps[Math.min(call++, steps.length - 1)];
        return { stream: simulateReadableStream({ chunks: stepChunks(step.text, step.toolCall) }) };
      },
    }),
  };
}

async function run(steps: { text: string; toolCall?: boolean }[]) {
  const stream = await startTaskDraft({
    userId: "u1",
    projectId: "p1",
    text: "x",
    timeZone: "UTC",
    model: modelWithSteps(steps),
    context: { findMembers: async () => [], searchTasks: async () => [] },
  });
  const reader = stream.getReader();
  let body = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return draftTasksResponseSchema.parse(JSON.parse(body));
    body += value;
  }
}

describe("startTaskDraft stream composition", () => {
  it("ends the JSON normally with a terminal error when final validation fails after streaming started", async () => {
    const bad = JSON.stringify({ tasks: [task("First"), task("Second"), { ...task("x"), title: "" }] });
    const result = await run([{ text: bad }]);
    expect(result.error).toMatchObject({ code: "AI_BAD_OUTPUT" });
    expect(result.tasks.map((t) => t.title)).toEqual(["First", "Second"]);
    expect(result.adjustments).toEqual([]);
  });

  it("closes without an error field on success", async () => {
    const result = await run([{ text: answer(["A", "B"]) }]);
    expect(result.error).toBeUndefined();
    expect(result.tasks).toHaveLength(2);
  });

  it("never emits more than the 8-task maximum, even when the model writes more", async () => {
    const titles = Array.from({ length: 10 }, (_, i) => `Task ${i + 1}`);
    const result = await run([{ text: answer(titles) }]);
    expect(result.tasks).toHaveLength(8);
    expect(result.error).toMatchObject({ code: "AI_BAD_OUTPUT" });
  });

  it("fails when the final answer has fewer tasks than were already emitted", async () => {
    const result = await run([{ text: answer(["A", "B", "C"]), toolCall: true }, { text: answer(["A"]) }]);
    expect(result.error).toMatchObject({ code: "AI_BAD_OUTPUT" });
    expect(result.tasks.map((t) => t.title)).toEqual(["A", "B"]);
  });
});
