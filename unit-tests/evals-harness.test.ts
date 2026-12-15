import { describe, it, expect } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { cases, type EvalCase } from "@/evals/draft-tasks/cases";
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
      const failed = gradeOutput(correctAnswer(c), c).filter((r) => !r.pass);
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

describe("summary math", () => {
  const mk = (category: string, passed: boolean, latencyMs: number, difficulty = "standard"): CaseResult => ({
    id: "x",
    category,
    difficulty,
    run: 1,
    passed,
    checks: [],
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
    expect(summarize([])).toMatchObject({ total: 0, passRate: 0 });
  });
});
