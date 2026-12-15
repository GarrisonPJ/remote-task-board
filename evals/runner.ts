import type { LanguageModel } from "ai";
import { generateDraftTasks, toAiError } from "@/lib/ai/draft-tasks";
import type { EvalCase } from "./draft-tasks/cases";
import { casePassed, gradeOutput, type GradeResult } from "./draft-tasks/graders";

export type CaseResult = {
  id: string;
  category: string;
  difficulty: string;
  run: number;
  passed: boolean;
  checks: GradeResult[];
  errorCode?: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
};

export type Summary = {
  total: number;
  passed: number;
  passRate: number;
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
    const { object, usage, latencyMs } = await generateDraftTasks({
      model,
      text: c.input,
      now: new Date(c.now),
      timeZone: c.timeZone,
    });
    const checks = gradeOutput(object, c);
    return {
      ...base,
      passed: casePassed(checks),
      checks,
      latencyMs,
      inputTokens: usage.inputTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
    };
  } catch (error) {
    const code = (error as { code?: string })?.code ?? toAiError(error).code;
    return {
      ...base,
      passed: false,
      checks: [{ check: "generate", pass: false, detail: `error ${code}` }],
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
  const input = results.reduce((s, r) => s + r.inputTokens, 0);
  const output = results.reduce((s, r) => s + r.outputTokens, 0);
  const n = results.length || 1;
  const latencies = results.map((r) => r.latencyMs);
  return {
    total: results.length,
    passed,
    passRate: rate(passed, results.length),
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
