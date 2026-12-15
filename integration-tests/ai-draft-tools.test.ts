import { describe, it, expect, beforeEach } from "vitest";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { prisma } from "@/lib/prisma";
import { startTaskDraft } from "@/services/ai.service";
import { findProjectTaskIds, searchProjectTasks } from "@/services/task.service";
import { findProjectMemberIds, listProjectMemberMatches } from "@/services/workspace.service";
import { draftTasksResponseSchema } from "@/schemas/ai.schema";
import { createMockDraftModel } from "@/lib/ai/mock-model";
import { addMembership, createTask, createUser, createWorld } from "./helpers/factories";

type World = Awaited<ReturnType<typeof createWorld>>;

const usage = { inputTokens: { total: 3, noCache: 3, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 4, text: 4, reasoning: undefined } };
const stop = { type: "finish" as const, finishReason: { unified: "stop" as const, raw: undefined }, usage };
const toolsFinish = { type: "finish" as const, finishReason: { unified: "tool-calls" as const, raw: undefined }, usage };

const call = (id: string, toolName: string, query: string) => ({
  type: "tool-call" as const,
  toolCallId: id,
  toolName,
  input: JSON.stringify({ query }),
});

const toolStep = (...calls: ReturnType<typeof call>[]) => ({
  stream: simulateReadableStream({ chunks: [...calls, toolsFinish] }),
});
const answerStep = (value: unknown) => {
  const text = JSON.stringify(value);
  const mid = Math.floor(text.length / 2);
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: "text-start" as const, id: "t" },
        { type: "text-delta" as const, id: "t", delta: text.slice(0, mid) },
        { type: "text-delta" as const, id: "t", delta: text.slice(mid) },
        { type: "text-end" as const, id: "t" },
        stop,
      ],
    }),
  };
};

const toolMessages = (prompt: unknown) => JSON.stringify((prompt as { role: string }[]).filter((m) => m.role === "tool"));

async function readAll(stream: ReadableStream<string>): Promise<string> {
  let out = "";
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out += value;
  }
}

describe("ai drafting tools (real DB)", () => {
  let w: World;
  let linda: { id: string; name: string };
  let lindaOutsider: { id: string; name: string };
  let pricing: { id: string };
  let pricingOtherProject: { id: string };
  const now = new Date("2026-12-15T09:00:00Z");
  const base = () => ({ userId: w.member.id, projectId: w.project.id, text: "draft", timeZone: "UTC", now });
  const row = () => prisma.aiUsage.findFirstOrThrow({ where: { userId: w.member.id } });

  beforeEach(async () => {
    w = await createWorld();
    linda = await createUser({ name: "Linda Chen" });
    await addMembership(w.workspace.id, linda.id, "MEMBER");
    lindaOutsider = await createUser({ name: "Linda Foreign" });
    await addMembership(w.otherWorkspace.id, lindaOutsider.id, "MEMBER");
    pricing = await createTask(w.project.id, w.member.id, { title: "Update pricing page" });
    await createTask(w.project.id, w.member.id, { title: "Update pricing archive", status: "DONE" });
    await createTask(w.project.id, w.member.id, { title: "Update pricing draft", status: "CANCELED" });
    pricingOtherProject = await createTask(w.otherProject.id, w.outsider.id, { title: "Update pricing page (foreign)" });
  });

  it("tools return only same-project data: no outsiders, no foreign tasks, no emails, no DONE tasks", async () => {
    const model = {
      modelId: "test-model",
      model: new MockLanguageModelV4({
        doStream: async (options) =>
          toolMessages(options.prompt).includes("tool-result")
            ? answerStep({ tasks: [{ title: "Do it", priority: "MEDIUM", dueDate: null, assigneeId: linda.id, duplicateOfTaskId: pricing.id }] })
            : toolStep(call("c1", "find_members", "linda"), call("c2", "search_tasks", "update pricing")),
      }),
    };
    const text = await readAll(await startTaskDraft({ ...base(), model }));

    const results = toolMessages(model.model.doStreamCalls[1].prompt);
    expect(results).toContain(linda.id);
    expect(results).toContain("Linda Chen");
    expect(results).toContain(pricing.id);
    expect(results).toContain("Update pricing page");
    for (const forbidden of [lindaOutsider.id, "Linda Foreign", w.outsider.id, pricingOtherProject.id, "(foreign)", "archive", "Update pricing draft", "@example.test", "email"]) {
      expect(results, forbidden).not.toContain(forbidden);
    }
    // Nothing about members/tasks is in the first request: data only flows when the model asks.
    const firstRequest = JSON.stringify(model.model.doStreamCalls[0].prompt);
    expect(firstRequest).not.toContain("Linda Chen");
    expect(firstRequest).not.toContain(w.project.id);

    const parsed = draftTasksResponseSchema.parse(JSON.parse(text));
    expect(parsed.tasks[0]).toMatchObject({ assigneeId: linda.id, duplicateOfTaskId: pricing.id });
    expect(parsed.adjustments).toEqual([]);

    const usageRow = await row();
    expect(usageRow).toMatchObject({ status: "SUCCEEDED", toolCalls: 2, inputTokens: 6 });
  });

  it("guards drop foreign assignee / foreign duplicate / past due date and report adjustments in the stream", async () => {
    const draft = {
      tasks: [
        { title: "Bad ids", priority: "HIGH", dueDate: "2026-12-01", assigneeId: lindaOutsider.id, duplicateOfTaskId: pricingOtherProject.id },
        { title: "Good ids", priority: "LOW", dueDate: "2026-12-15", assigneeId: linda.id, duplicateOfTaskId: pricing.id },
        { title: "Made-up ids", priority: "LOW", dueDate: null, assigneeId: "does-not-exist" },
      ],
    };
    const model = { modelId: "test-model", model: new MockLanguageModelV4({ doStream: async () => answerStep(draft) }) };
    const stream = await startTaskDraft({ ...base(), model });
    const text = await readAll(stream);
    expect(text).not.toContain(lindaOutsider.id);
    expect(text).not.toContain(pricingOtherProject.id);

    const parsed = draftTasksResponseSchema.parse(JSON.parse(text));
    expect(parsed.tasks[0]).toMatchObject({ dueDate: null, assigneeId: null, duplicateOfTaskId: null });
    expect(parsed.tasks[1]).toMatchObject({ dueDate: "2026-12-15", assigneeId: linda.id, duplicateOfTaskId: pricing.id });
    expect(parsed.tasks[2].assigneeId).toBeNull();
    // Title comes from the DB and only accompanies a surviving pointer.
    expect(parsed.tasks[1].duplicateOfTitle).toBe("Update pricing page");
    expect(parsed.tasks[0].duplicateOfTitle).toBeUndefined();
    expect(parsed.tasks[2].duplicateOfTitle).toBeUndefined();
    expect(text).not.toContain("(foreign)");
    expect(parsed.adjustments).toEqual([
      { taskIndex: 0, field: "dueDate", reason: "PAST_DUE_DATE" },
      { taskIndex: 0, field: "assigneeId", reason: "UNKNOWN_ASSIGNEE" },
      { taskIndex: 0, field: "duplicateOfTaskId", reason: "UNKNOWN_TASK" },
      { taskIndex: 2, field: "assigneeId", reason: "UNKNOWN_ASSIGNEE" },
    ]);
    expect((await row()).toolCalls).toBe(0);
  });

  it("'today' follows the request time zone", async () => {
    const draft = { tasks: [{ title: "Edge", priority: "LOW", dueDate: "2026-12-15" }] };
    const lateUtc = new Date("2026-12-15T20:00:00Z"); // already 2026-12-16 in Tokyo
    const run = async (timeZone: string) => {
      const model = { modelId: "m", model: new MockLanguageModelV4({ doStream: async () => answerStep(draft) }) };
      return draftTasksResponseSchema.parse(JSON.parse(await readAll(await startTaskDraft({ ...base(), now: lateUtc, timeZone, model }))));
    };
    expect((await run("UTC")).tasks[0].dueDate).toBe("2026-12-15");
    const tokyo = await run("Asia/Tokyo");
    expect(tokyo.tasks[0].dueDate).toBeNull();
    expect(tokyo.adjustments).toEqual([{ taskIndex: 0, field: "dueDate", reason: "PAST_DUE_DATE" }]);
  });

  it("the stream is append-only JSON that arrives task by task and starts with the awaited first part", async () => {
    const draft = { tasks: [{ title: "One", priority: "LOW", dueDate: null }, { title: "Two", priority: "LOW", dueDate: null }] };
    const model = { modelId: "m", model: new MockLanguageModelV4({ doStream: async () => answerStep(draft) }) };
    const stream = await startTaskDraft({ ...base(), model });
    const reader = stream.getReader();
    const chunks: string[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    expect(chunks[0]).toBe('{"tasks":[');
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(JSON.parse(chunks.join("")).tasks.map((t: { title: string }) => t.title)).toEqual(["One", "Two"]);
  });

  it("the mock provider resolves 'assign to <Name>' through the real, project-scoped tools", async () => {
    const model = { modelId: "mock-draft-model", model: createMockDraftModel() };
    const text = await readAll(await startTaskDraft({ ...base(), text: "write the plan assign to Linda; second task", model }));
    const parsed = draftTasksResponseSchema.parse(JSON.parse(text));
    expect(parsed.tasks[0].assigneeId).toBe(linda.id); // the outsider "Linda Foreign" is not visible
    expect(parsed.tasks[1].assigneeId).toBeUndefined();
    expect((await row()).toolCalls).toBe(1);
  });

  describe("service reads", () => {
    it("listProjectMemberMatches: name match, never email, same workspace only, non-members get nothing", async () => {
      const found = await listProjectMemberMatches(w.project.id, w.member.id, "LINDA", 5);
      expect(found).toEqual([{ id: linda.id, name: "Linda Chen" }]);
      expect(await listProjectMemberMatches(w.project.id, w.member.id, "chen linda", 5)).toHaveLength(1); // every term, any order
      expect(await listProjectMemberMatches(w.project.id, w.member.id, "example.test", 5)).toEqual([]); // emails are not searchable
      expect(await listProjectMemberMatches(w.project.id, w.member.id, "%", 5)).toEqual([]);
      expect(await listProjectMemberMatches(w.project.id, w.outsider.id, "linda", 5)).toEqual([]);
      expect(await listProjectMemberMatches(w.otherProject.id, w.member.id, "linda", 5)).toEqual([]);
    });

    it("searchProjectTasks: open tasks of this project only, best match first, limited", async () => {
      await createTask(w.project.id, w.member.id, { title: "Pricing" });
      const found = await searchProjectTasks(w.project.id, w.member.id, "update pricing page", 10);
      expect(found.map((t) => t.title)).toEqual(["Update pricing page", "Pricing"]);
      expect(found[0]).toEqual({ id: pricing.id, title: "Update pricing page", status: "TODO" });
      expect(found.some((t) => t.id === pricingOtherProject.id)).toBe(false);
      expect(await searchProjectTasks(w.project.id, w.member.id, "update pricing", 1)).toHaveLength(1);
      expect(await searchProjectTasks(w.project.id, w.outsider.id, "pricing", 10)).toEqual([]);
    });

    it("id existence checks are scoped to the project's workspace and the actor", async () => {
      expect([...(await findProjectMemberIds(w.project.id, w.member.id, [linda.id, lindaOutsider.id, "x"]))]).toEqual([linda.id]);
      expect([...(await findProjectTaskIds(w.project.id, w.member.id, [pricing.id, pricingOtherProject.id]))]).toEqual([pricing.id]);
      expect((await findProjectMemberIds(w.project.id, w.outsider.id, [linda.id])).size).toBe(0);
      expect((await findProjectTaskIds(w.project.id, w.outsider.id, [pricing.id])).size).toBe(0);
      expect((await findProjectMemberIds(w.project.id, w.member.id, [])).size).toBe(0);
    });
  });
});
