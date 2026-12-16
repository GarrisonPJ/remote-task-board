import type { LanguageModel } from "ai";
import { generateDraftTasks, todayInTimeZone, toAiError, type ToolTrajectoryEntry } from "@/lib/ai/draft-tasks";
import { applyDraftGuards } from "@/lib/ai/guards";
import type { DraftAdjustment, DraftTasksOutput } from "@/schemas/ai.schema";
import { createFixtureContext, FIXTURE_MEMBER_ID_SET, FIXTURE_TASK_ID_SET } from "./draft-tasks/fixture-project";
import type { EvalCase } from "./draft-tasks/cases";
import { casePassed, gradeOutput, type GradeResult } from "./draft-tasks/graders";

export type CaseResult = {
  id: string;
  category: string;
  difficulty: string;
  run: number;
  /** Product result: the guarded output passes every check. This drives the threshold. */
  passed: boolean;
  /** The raw model output (before server guards) passes every check. */
  rawPassed: boolean;
  /** Checks on the guarded (product) output. */
  checks: GradeResult[];
  /** Checks on the raw model output. */
  rawChecks: GradeResult[];
  /** Guarded final output, raw model output, guard adjustments and tool trajectory (for debugging). */
  output?: DraftTasksOutput;
  rawOutput?: DraftTasksOutput;
  adjustments: DraftAdjustment[];
  trajectory: ToolTrajectoryEntry[];
  errorCode?: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
};

export type Summary = {
  total: number;
  /** Product (guarded) pass count and rate; the exit code uses this. */
  passed: number;
  passRate: number;
  /** Raw model pass count and rate (no server guards). */
  model: { passed: number; passRate: number };
  /** Cases that fail raw but pass guarded, as "id" (or "id#run" for repeats). */
  guardSaves: string[];
  avgToolCalls: number;
  byCategory: Record<string, { total: number; passed: number; passRate: number }>;
  byDifficulty: Record<string, { total: number; passed: number; passRate: number }>;
  latencyMs: { p50: number; p95: number };
  tokens: { input: number; output: number; avgInput: number; avgOutput: number };
};

export type RunEvalsOptions = { cases: EvalCase[]; model: LanguageModel; concurrency?: number; repeat?: number };

/** Nearest-rank percentile on an unsorted list. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

async function runOne(c: EvalCase, model: LanguageModel, run: number): Promise<CaseResult> {
  const base = { id: c.id, category: c.category, difficulty: c.difficulty ?? "standard", run };
  const startedAt = Date.now();
  try {
    const now = new Date(c.now);
    const { object, usage, latencyMs, trajectory, rejectedToolCalls } = await generateDraftTasks({
      model,
      text: c.input,
      now,
      timeZone: c.timeZone,
      context: createFixtureContext(),
    });
    const guarded = applyDraftGuards(object, {
      today: todayInTimeZone(now, c.timeZone),
      memberIds: FIXTURE_MEMBER_ID_SET,
      projectTaskIds: FIXTURE_TASK_ID_SET,
    });
    const rawChecks = gradeOutput(object, c, trajectory, rejectedToolCalls);
    const checks = gradeOutput(guarded.object, c, trajectory, rejectedToolCalls);
    return {
      ...base,
      passed: casePassed(checks),
      rawPassed: casePassed(rawChecks),
      checks,
      rawChecks,
      output: guarded.object,
      rawOutput: object,
      adjustments: guarded.adjustments,
      trajectory,
      latencyMs,
      inputTokens: usage.inputTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
    };
  } catch (error) {
    const code = (error as { code?: string })?.code ?? toAiError(error).code;
    const checks = [{ check: "generate", pass: false, detail: `error ${code}` }];
    return {
      ...base,
      passed: false,
      rawPassed: false,
      checks,
      rawChecks: checks,
      adjustments: [],
      trajectory: [],
      errorCode: code,
      latencyMs: Date.now() - startedAt,
      inputTokens: 0,
      outputTokens: 0,
    };
  }
}

export function summarize(results: CaseResult[]): Summary {
  const rate = (p: number, t: number) => (t === 0 ? 0 : p / t);
  const byCategory: Summary["byCategory"] = {};
  const byDifficulty: Summary["byDifficulty"] = {};
  for (const r of results) {
    for (const [group, key] of [[byCategory, r.category], [byDifficulty, r.difficulty]] as const) {
      const entry = (group[key] ??= { total: 0, passed: 0, passRate: 0 });
      entry.total++;
      if (r.passed) entry.passed++;
    }
  }
  for (const entry of [...Object.values(byCategory), ...Object.values(byDifficulty)]) entry.passRate = rate(entry.passed, entry.total);
  const passed = results.filter((r) => r.passed).length;
  const rawPassed = results.filter((r) => r.rawPassed).length;
  const guardSaves = results.filter((r) => !r.rawPassed && r.passed).map((r) => (r.run > 1 ? `${r.id}#${r.run}` : r.id));
  const toolCalls = results.reduce((s, r) => s + r.trajectory.length, 0);
  const input = results.reduce((s, r) => s + r.inputTokens, 0);
  const output = results.reduce((s, r) => s + r.outputTokens, 0);
  const n = results.length || 1;
  const latencies = results.map((r) => r.latencyMs);
  return {
    total: results.length,
    passed,
    passRate: rate(passed, results.length),
    model: { passed: rawPassed, passRate: rate(rawPassed, results.length) },
    guardSaves,
    avgToolCalls: toolCalls / n,
    byCategory,
    byDifficulty,
    latencyMs: { p50: percentile(latencies, 0.5), p95: percentile(latencies, 0.95) },
    tokens: { input, output, avgInput: input / n, avgOutput: output / n },
  };
}

export async function runEvals({ cases, model, concurrency = 4, repeat = 1 }: RunEvalsOptions) {
  const jobs = cases.flatMap((c) => Array.from({ length: repeat }, (_, i) => ({ c, run: i + 1 })));
  const results: CaseResult[] = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await runOne(jobs[i].c, model, jobs[i].run);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, jobs.length)) }, worker));
  return { results, summary: summarize(results) };
}
