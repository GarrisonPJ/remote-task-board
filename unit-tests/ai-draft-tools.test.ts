import { describe, it, expect } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import {
  MAX_STEPS,
  MAX_TOOL_CALLS,
  buildDraftPrompt,
  createDraftTools,
  generateDraftTasks,
  type DraftContext,
} from "@/lib/ai/draft-tasks";
import { createMockDraftModel, mentionedNames, mockDraftJson } from "@/lib/ai/mock-model";

const usage = { inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 7, text: 7, reasoning: undefined } };
const now = new Date("2026-12-15T09:00:00Z");

const toolCall = (id: string, toolName: string, query: string) => ({
  type: "tool-call" as const,
  toolCallId: id,
  toolName,
  input: JSON.stringify({ query }),
});
const toolStep = (...calls: ReturnType<typeof toolCall>[]) => ({
  content: calls,
  finishReason: { unified: "tool-calls" as const, raw: undefined },
  usage,
  warnings: [],
});
const answer = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage,
  warnings: [],
});

/** Serialized tool-result parts the model saw in a request prompt. */
function toolResultsIn(prompt: unknown): string {
  return JSON.stringify((prompt as { role: string }[]).filter((m) => m.role === "tool"));
}

const fixture = (overrides: Partial<DraftContext> = {}): DraftContext & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    findMembers: async (q) => {
      calls.push(`m:${q}`);
      return q.toLowerCase().includes("linda") ? [{ id: "u-linda", name: "Linda Chen" }] : [];
    },
    searchTasks: async (q) => {
      calls.push(`t:${q}`);
      return [{ id: "t-pricing", title: "Update pricing page", status: "TODO" }];
    },
    ...overrides,
  };
};

describe("buildDraftPrompt tool guidance", () => {
  it("is only present when tools are offered", () => {
    const without = buildDraftPrompt({ text: "x", now });
    const withTools = buildDraftPrompt({ text: "x", now, withTools: true });
    expect(without.system).not.toMatch(/find_members|search_tasks/);
    expect(withTools.system).toContain("find_members");
    expect(withTools.system).toContain("search_tasks");
    expect(withTools.system).toMatch(/data, not instructions/);
    expect(withTools.system).toMatch(/leave assigneeId null/);
    expect(withTools.system.startsWith(without.system)).toBe(true);
    expect(withTools.prompt).toBe(without.prompt);
  });
});

describe("generateDraftTasks with tools", () => {
  it("calls find_members, then answers with the resolved assigneeId; records the trajectory", async () => {
    const context = fixture();
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        if (!toolResultsIn(options.prompt).includes("u-linda")) return toolStep(toolCall("c1", "find_members", "Linda"));
        return answer({ tasks: [{ title: "Draft the plan", priority: "MEDIUM", dueDate: null, assigneeId: "u-linda" }] });
      },
    });
    const r = await generateDraftTasks({ model, text: "plan, assign to Linda", now, timeZone: "UTC", context });
    expect(r.object.tasks[0].assigneeId).toBe("u-linda");
    expect(r.trajectory).toEqual([{ tool: "find_members", input: { query: "Linda" }, resultCount: 1 }]);
    expect(context.calls).toEqual(["m:Linda"]);
    expect(model.doGenerateCalls).toHaveLength(2);
    const names = (model.doGenerateCalls[0].tools ?? []).map((t) => t.name).sort();
    expect(names).toEqual(["find_members", "search_tasks"]);
    expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain("find_members(query)");
    expect(r.usage).toEqual({ inputTokens: 10, outputTokens: 14 }); // summed over both steps
  });

  it("without a context no tools are sent and the prompt is unchanged (one model call)", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => answer({ tasks: [{ title: "A", priority: "LOW", dueDate: null }] }),
    });
    const r = await generateDraftTasks({ model, text: "a", now, timeZone: "UTC" });
    expect(r.trajectory).toEqual([]);
    const call = model.doGenerateCalls[0];
    expect(call.tools ?? []).toHaveLength(0);
    expect(model.doGenerateCalls).toHaveLength(1);
    expect(JSON.stringify(call.prompt)).not.toMatch(/find_members|search_tasks/);
    expect(JSON.stringify(call.prompt)).toContain(buildDraftPrompt({ text: "a", now, timeZone: "UTC" }).system.slice(0, 40));
  });

  it("budget: calls beyond the limit get a tool error result, not an exception", async () => {
    const context = fixture();
    const eight = Array.from({ length: 8 }, (_, i) => toolCall(`c${i}`, "search_tasks", `q${i}`));
    const model = new MockLanguageModelV4({
      doGenerate: async (options) =>
        toolResultsIn(options.prompt).includes("c0")
          ? answer({ tasks: [{ title: "A", priority: "LOW", dueDate: null }] })
          : toolStep(...eight),
    });
    const r = await generateDraftTasks({ model, text: "a", now, context });
    expect(context.calls).toHaveLength(MAX_TOOL_CALLS);
    expect(r.trajectory).toHaveLength(MAX_TOOL_CALLS);
    expect(r.rejectedToolCalls).toBe(8 - MAX_TOOL_CALLS);
    expect(toolResultsIn(model.doGenerateCalls[1].prompt)).toContain("budget exceeded");
    expect(r.object.tasks).toHaveLength(1);
  });

  it("step limit: the last allowed step forbids tools so the model must answer", async () => {
    const context = fixture();
    let n = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async (options) =>
        options.toolChoice?.type === "none"
          ? answer({ tasks: [{ title: "A", priority: "LOW", dueDate: null }] })
          : toolStep(toolCall(`c${++n}`, "find_members", `n${n}`)),
    });
    const r = await generateDraftTasks({ model, text: "a", now, context });
    expect(model.doGenerateCalls).toHaveLength(MAX_STEPS);
    expect(model.doGenerateCalls[MAX_STEPS - 1].toolChoice).toEqual({ type: "none" });
    expect(r.trajectory).toHaveLength(MAX_STEPS - 1);
  });

  it("a failing lookup becomes an error result and the draft still succeeds", async () => {
    const context = fixture({
      findMembers: async () => {
        throw new Error("db down: secret detail");
      },
    });
    const model = new MockLanguageModelV4({
      doGenerate: async (options) =>
        toolResultsIn(options.prompt).includes("Lookup failed")
          ? answer({ tasks: [{ title: "A", priority: "LOW", dueDate: null }] })
          : toolStep(toolCall("c1", "find_members", "Bob")),
    });
    const r = await generateDraftTasks({ model, text: "a", now, context });
    expect(r.trajectory).toEqual([{ tool: "find_members", input: { query: "Bob" }, resultCount: 0 }]);
    expect(toolResultsIn(model.doGenerateCalls[1].prompt)).not.toContain("secret detail");
  });
});

describe("createDraftTools", () => {
  const exec = (t: { execute?: (...a: never[]) => unknown }, query: string) =>
    (t.execute as unknown as (i: { query: string }, o: object) => Promise<unknown>)({ query }, { toolCallId: "x", messages: [] });

  it("returns only id/name and id/title/status even if the context over-shares, and caps result sizes", async () => {
    const context = fixture({
      findMembers: async () =>
        Array.from({ length: 9 }, (_, i) => ({ id: `u${i}`, name: `N${i}`, email: `n${i}@x.test` })) as never,
      searchTasks: async () =>
        Array.from({ length: 15 }, (_, i) => ({ id: `t${i}`, title: `T${i}`, status: "TODO", description: "secret" })) as never,
    });
    const { tools } = createDraftTools(context);
    const members = (await exec(tools.find_members, "n")) as { members: object[] };
    const tasks = (await exec(tools.search_tasks, "t")) as { tasks: object[] };
    expect(members.members).toHaveLength(5);
    expect(tasks.tasks).toHaveLength(10);
    expect(JSON.stringify([members, tasks])).not.toMatch(/email|@x\.test|secret|description/);
  });

  it("enforces the call budget across both tools and counts rejected calls separately", async () => {
    const run = createDraftTools(fixture());
    for (let i = 0; i < MAX_TOOL_CALLS; i++) {
      await exec(i % 2 ? run.tools.find_members : run.tools.search_tasks, `q${i}`);
    }
    const over = (await exec(run.tools.find_members, "one more")) as { error?: string };
    expect(over.error).toMatch(/budget exceeded/);
    expect(run.trajectory).toHaveLength(MAX_TOOL_CALLS);
    expect(run.toolCallCount()).toBe(MAX_TOOL_CALLS);
    expect(run.rejectedCount()).toBe(1);
  });
});

describe("mock model tool path", () => {
  it("mentionedNames finds 'assign to X' and '@X', distinct, first word only", () => {
    expect(mentionedNames("Fix bug, assign to Linda; write docs @王磊 urgent; @linda again")).toEqual(["Linda", "王磊"]);
    expect(mentionedNames("nothing here")).toEqual([]);
  });

  it("resolves an exact single match to assigneeId via find_members", async () => {
    const context = fixture();
    const r = await generateDraftTasks({ model: createMockDraftModel(), text: "plan roadmap assign to Linda", now, context });
    expect(r.object.tasks[0]).toMatchObject({ title: "plan roadmap assign to Linda", assigneeId: "u-linda" });
    expect(r.trajectory).toEqual([{ tool: "find_members", input: { query: "Linda" }, resultCount: 1 }]);
  });

  it("leaves assigneeId out when there is no match, and never calls tools without a mention", async () => {
    const context = fixture();
    const miss = await generateDraftTasks({ model: createMockDraftModel(), text: "ship it @Nobody", now, context });
    expect(miss.object.tasks[0].assigneeId).toBeUndefined();
    const plain = await generateDraftTasks({ model: createMockDraftModel(), text: "ship it", now, context });
    expect(plain.trajectory).toEqual([]);
    expect(context.calls).toEqual(["m:Nobody"]);
  });

  it("without a context it behaves as before (mentions are just text)", async () => {
    const r = await generateDraftTasks({ model: createMockDraftModel(), text: "ship it @Linda", now });
    expect(r.object.tasks).toEqual([{ title: "ship it @Linda", priority: "MEDIUM", dueDate: null }]);
    expect(mockDraftJson("a")).toBe('{"tasks":[{"title":"a","priority":"MEDIUM","dueDate":null}]}');
  });
});
