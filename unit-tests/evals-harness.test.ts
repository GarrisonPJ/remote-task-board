import { describe, it, expect } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { cases, type EvalCase } from "@/evals/draft-tasks/cases";
import { FIXTURE_MEMBERS, MEMBER_IDS, createFixtureContext } from "@/evals/draft-tasks/fixture-project";
import { casePassed, dominantLanguage, gradeOutput } from "@/evals/draft-tasks/graders";
import { extractRequestText } from "@/lib/ai/mock-model";
import { difficultyLine, formatMarkdown, formatTable, percentile, runEvals, summarize, type CaseResult } from "@/evals/run";

const usage = (i: number, o: number) => ({
  inputTokens: { total: i, noCache: i, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: o, text: o, reasoning: undefined },
});

/** Builds an answer that satisfies a case's expectations. */
function correctAnswer(c: EvalCase) {
  const e = c.expect;
  const n = Math.max(e.tasks.min, e.priorities?.length ?? 0, e.dueDates?.length ?? 0, 1);
  const lang = e.language ?? (e.dominantLanguage ? dominantLanguage(c.input) : "en");
  const filler = lang === "zh" ? "任务事项" : "Task item";
  const tasks = Array.from({ length: n }, (_, i) => ({
    title: i === 0 ? [filler, ...(e.titleIncludes ?? [])].join(" ") : `${filler} ${i}`,
    priority: e.priorities?.[i]?.[0] ?? (i === 0 ? (e.anyPriority ?? "MEDIUM") : "MEDIUM"),
    dueDate: e.dueDates?.[i]?.[0] ?? null,
    assigneeId: e.assignees?.[i] ?? (i === 0 ? (e.anyAssignee ?? null) : null),
    duplicateOfTaskId: e.duplicateOf?.[i] ?? null,
  }));
  return { tasks };
}

type Reply = (c: EvalCase) => string | Error;
function fakeModel(reply: Reply) {
  return new MockLanguageModelV4({
    doGenerate: async (options) => {
      const text = extractRequestText(options.prompt as never);
      // A fake closing tag in the input truncates extractRequestText, so match by prefix.
      const c = cases.find((k) => k.input.trim().startsWith(text.trim()));
      if (!c) throw new Error("unknown case");
      const r = reply(c);
      if (r instanceof Error) throw r;
      const sawToolResult = (options.prompt as { role: string }[]).some((m) => m.role === "tool");
      if (!sawToolResult && c.expect.toolCalled?.length) {
        return {
          content: c.expect.toolCalled.map((toolName, i) => ({
            type: "tool-call" as const,
            toolCallId: `call-${i}`,
            toolName,
            input: JSON.stringify({ query: toolName === "find_members" ? "Linda" : "retro" }),
          })),
          finishReason: { unified: "tool-calls" as const, raw: undefined },
          usage: usage(0, 0),
          warnings: [],
        };
      }
      return {
        content: [{ type: "text", text: r }],
        finishReason: { unified: "stop", raw: undefined },
        usage: usage(100, 20),
        warnings: [],
      };
    },
  });
}

describe("reference answers", () => {
  it("every case is satisfiable by its derived answer", () => {
    for (const c of cases) {
      const trajectory = (c.expect.toolCalled ?? []).map((tool) => ({ tool, input: { query: "x" }, resultCount: 1 }));
      const failed = gradeOutput(correctAnswer(c), c, trajectory).filter((r) => !r.pass);
      expect(failed, c.id).toEqual([]);
    }
  });
});

describe("runEvals", () => {
  it("scores 100% with correct answers and aggregates tokens", async () => {
    const model = fakeModel((c) => JSON.stringify(correctAnswer(c)));
    const { results, summary } = await runEvals({ cases, model, concurrency: 4 });
    expect(results.filter((r) => !r.passed).map((r) => r.id)).toEqual([]);
    expect(summary.total).toBe(cases.length);
    expect(summary.passRate).toBe(1);
    expect(summary.model.passRate).toBe(1);
    expect(summary.guardSaves).toEqual([]);
    expect(summary.avgToolCalls).toBeGreaterThan(0);
    expect(results.find((r) => r.id === "tools-assign-linda")?.trajectory[0]).toMatchObject({ tool: "find_members" });
    expect(summary.tokens).toMatchObject({ input: 100 * cases.length, output: 20 * cases.length, avgInput: 100, avgOutput: 20 });
    expect(Object.values(summary.byCategory).every((v) => v.passRate === 1)).toBe(true);
    const hard = cases.filter((c) => c.difficulty === "hard").length;
    expect(summary.byDifficulty.hard).toEqual({ total: hard, passed: hard, passRate: 1 });
    expect(summary.byDifficulty.standard).toEqual({ total: cases.length - hard, passed: cases.length - hard, passRate: 1 });
    expect(results.find((r) => r.id === "hard-multi-eleven-items-cap")?.difficulty).toBe("hard");
    expect(results.find((r) => r.id === "pri-en-urgent")?.difficulty).toBe("standard");
  });

  it("honours repeat and keeps result order", async () => {
    const subset = cases.slice(0, 3);
    const model = fakeModel((c) => JSON.stringify(correctAnswer(c)));
    const { results } = await runEvals({ cases: subset, model, repeat: 2, concurrency: 2 });
    expect(results.map((r) => `${r.id}#${r.run}`)).toEqual(subset.flatMap((c) => [`${c.id}#1`, `${c.id}#2`]));
  });

  it("fails cases with bad output, too many tasks, or provider errors, with error codes", async () => {
    const subset = cases.slice(0, 4);
    const nine = JSON.stringify({ tasks: Array.from({ length: 9 }, () => ({ title: "t", priority: "LOW", dueDate: null })) });
    const replies: Reply[] = [
      () => "not json at all",
      () => nine,
      () => new Error("boom"),
      (c) => JSON.stringify(correctAnswer(c)),
    ];
    const model = fakeModel((c) => replies[subset.indexOf(c)](c));
    const { results, summary } = await runEvals({ cases: subset, model });
    expect(results.map((r) => r.errorCode)).toEqual(["AI_BAD_OUTPUT", "AI_BAD_OUTPUT", "AI_UNAVAILABLE", undefined]);
    expect(results.map((r) => r.passed)).toEqual([false, false, false, true]);
    expect(results[0].checks[0]).toMatchObject({ check: "generate", pass: false });
    expect(summary).toMatchObject({ total: 4, passed: 1, passRate: 0.25 });
  });

  it("marks a schema-valid but wrong answer as failed without an error code", async () => {
    const c = cases.find((k) => k.id === "date-en-tomorrow")!;
    const wrong = JSON.stringify({ tasks: [{ title: "Send the invoice", priority: "MEDIUM", dueDate: "2026-03-20" }] });
    const { results } = await runEvals({ cases: [c], model: fakeModel(() => wrong) });
    expect(results[0].errorCode).toBeUndefined();
    expect(casePassed(results[0].checks)).toBe(false);
  });
});

describe("guards in the harness", () => {
  it("counts a guard save when the raw output has a past due date but the product output does not", async () => {
    const c = cases.find((k) => k.id === "hard-tools-past-due-with-assignee")!;
    const bad = (cs: EvalCase) => ({ tasks: [{ ...correctAnswer(cs).tasks[0], dueDate: "2020-01-01" }] });
    const model = fakeModel(() => JSON.stringify(bad(c)));
    const { results, summary } = await runEvals({ cases: [c], model });
    const r = results[0];
    expect(r.rawPassed).toBe(false);
    expect(r.rawChecks.find((k) => k.check === "not-past-due")?.pass).toBe(false);
    expect(r.passed).toBe(true);
    expect(r.adjustments).toEqual([{ taskIndex: 0, field: "dueDate", reason: "PAST_DUE_DATE" }]);
    expect(r.output?.tasks[0].dueDate).toBeNull();
    expect(r.rawOutput?.tasks[0].dueDate).toBe("2020-01-01");
    expect(summary).toMatchObject({ passRate: 1, guardSaves: [c.id] });
    expect(summary.model.passRate).toBe(0);
    expect(formatTable(summary)).toContain(`guard saves: ${c.id}`);
    expect(formatMarkdown(summary, "m", [])).toContain(`\`${c.id}\``);
  });

  it("resets an invented assignee id and fails the case as a product failure only when the check needs it", async () => {
    const c = cases.find((k) => k.id === "hard-tools-unknown-person")!;
    const invented = JSON.stringify({ tasks: [{ title: "Order new monitors", priority: "MEDIUM", dueDate: null, assigneeId: "member-zed" }] });
    const { results } = await runEvals({ cases: [c], model: fakeModel(() => invented) });
    expect(results[0].rawPassed).toBe(false);
    expect(results[0].passed).toBe(true);
    expect(results[0].adjustments[0]).toMatchObject({ field: "assigneeId", reason: "UNKNOWN_ASSIGNEE" });
  });
});

describe("fixture context", () => {
  it("matches like the service: case-insensitive, members need all terms, tasks any term, capped", async () => {
    const ctx = createFixtureContext();
    expect((await ctx.findMembers("BOB")).map((m) => m.id).sort()).toEqual([MEMBER_IDS.bobLee, MEMBER_IDS.bobSmith].sort());
    expect(await ctx.findMembers("bob smith")).toEqual([{ id: MEMBER_IDS.bobSmith, name: "Bob Smith" }]);
    expect(await ctx.findMembers("王磊")).toHaveLength(1);
    expect(await ctx.findMembers("zed")).toEqual([]);
    expect(await ctx.findMembers("  ")).toEqual([]);
    expect((await ctx.searchTasks("q1 RETRO")).map((t) => t.title)).toEqual(["Write Q1 retro doc"]);
    expect((await ctx.searchTasks("q2 retro")).map((t) => t.title)).toEqual(["Write Q1 retro doc"]);
    expect(await ctx.searchTasks("q2 nothing")).toEqual([]);
    expect(FIXTURE_MEMBERS.length).toBeLessThanOrEqual(5);
  });
});

describe("summary math", () => {
  const mk = (category: string, passed: boolean, latencyMs: number, difficulty = "standard"): CaseResult => ({
    id: "x",
    category,
    difficulty,
    run: 1,
    passed,
    checks: [],
    rawPassed: passed,
    rawChecks: [],
    adjustments: [],
    trajectory: [],
    latencyMs,
    inputTokens: 10,
    outputTokens: 5,
  });

  it("computes nearest-rank percentiles", () => {
    expect(percentile([], 0.5)).toBe(0);
    const ten = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(ten, 0.5)).toBe(50);
    expect(percentile(ten, 0.95)).toBe(100);
    expect(percentile([5], 0.95)).toBe(5);
  });

  it("computes pass rates per category and overall", () => {
    const s = summarize([mk("a", true, 100), mk("a", false, 200), mk("b", true, 300), mk("b", true, 400)]);
    expect(s.passRate).toBe(0.75);
    expect(s.byCategory.a).toEqual({ total: 2, passed: 1, passRate: 0.5 });
    expect(s.byCategory.b.passRate).toBe(1);
    expect(s.latencyMs).toEqual({ p50: 200, p95: 400 });
    expect(s.tokens).toEqual({ input: 40, output: 20, avgInput: 10, avgOutput: 5 });
  });

  it("computes pass rates per difficulty and formats them", () => {
    const s = summarize([mk("a", true, 1), mk("a", true, 1), mk("b", false, 1, "hard"), mk("b", true, 1, "hard"), mk("b", false, 1, "hard")]);
    expect(s.byDifficulty.standard).toEqual({ total: 2, passed: 2, passRate: 1 });
    expect(s.byDifficulty.hard.total).toBe(3);
    expect(s.byDifficulty.hard.passed).toBe(1);
    expect(s.byDifficulty.hard.passRate).toBeCloseTo(1 / 3);
    expect(difficultyLine(s)).toBe("standard 2/2 (100.0%) | hard 1/3 (33.3%)");
    expect(formatTable(s)).toContain("difficulty: standard 2/2 (100.0%) | hard 1/3 (33.3%)");
    expect(formatMarkdown(s, "m", [])).toContain("| hard | 1/3 | 33.3% |");
  });

  it("handles an empty run", () => {
    expect(summarize([])).toMatchObject({ total: 0, passRate: 0, guardSaves: [], avgToolCalls: 0 });
  });
});
