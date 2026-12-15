import { existsSync, mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { cases as allCases } from "./draft-tasks/cases";
import { runEvals, type CaseResult, type Summary } from "./runner";

export { runEvals, summarize, percentile } from "./runner";
export type { CaseResult, Summary, RunEvalsOptions } from "./runner";

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

/** e.g. "standard 32/32 (100.0%) | hard 10/23 (43.5%)" */
export function difficultyLine(summary: Summary): string {
  return Object.entries(summary.byDifficulty)
    .sort(([a], [b]) => (a === "standard" ? -1 : b === "standard" ? 1 : a.localeCompare(b)))
    .map(([d, v]) => `${d} ${v.passed}/${v.total} (${pct(v.passRate)})`)
    .join(" | ");
}

export function formatTable(summary: Summary): string {
  const rows = Object.entries(summary.byCategory).map(
    ([cat, v]) => `${cat.padEnd(16)} ${String(v.passed).padStart(3)}/${String(v.total).padEnd(3)} ${pct(v.passRate).padStart(7)}`
  );
  return [
    "category         pass      rate",
    ...rows,
    `difficulty: ${difficultyLine(summary)}`,
    `${"PRODUCT".padEnd(16)} ${String(summary.passed).padStart(3)}/${String(summary.total).padEnd(3)} ${pct(summary.passRate).padStart(7)}  (guarded output; threshold)`,
    `${"MODEL".padEnd(16)} ${String(summary.model.passed).padStart(3)}/${String(summary.total).padEnd(3)} ${pct(summary.model.passRate).padStart(7)}  (raw model output)`,
    `guard saves: ${summary.guardSaves.length ? summary.guardSaves.join(", ") : "none"}`,
    `avg tool calls/case: ${summary.avgToolCalls.toFixed(2)}`,
    `latency p50=${summary.latencyMs.p50}ms p95=${summary.latencyMs.p95}ms`,
    `tokens in=${summary.tokens.input} (avg ${summary.tokens.avgInput.toFixed(0)}) out=${summary.tokens.output} (avg ${summary.tokens.avgOutput.toFixed(0)})`,
  ].join("\n");
}

export function formatMarkdown(summary: Summary, modelId: string, failures: CaseResult[]): string {
  const lines = [
    `## AI draft-tasks eval (${modelId})`,
    "",
    `**Product pass rate: ${pct(summary.passRate)}** (${summary.passed}/${summary.total}) | **Model (raw) pass rate: ${pct(summary.model.passRate)}** (${summary.model.passed}/${summary.total}) | avg tool calls ${summary.avgToolCalls.toFixed(2)} | latency p50 ${summary.latencyMs.p50}ms, p95 ${summary.latencyMs.p95}ms | tokens in ${summary.tokens.input}, out ${summary.tokens.output}`,
    "",
    "| Category | Passed | Rate |",
    "| --- | --- | --- |",
    ...Object.entries(summary.byCategory).map(([c, v]) => `| ${c} | ${v.passed}/${v.total} | ${pct(v.passRate)} |`),
    "",
    "| Difficulty | Passed | Rate |",
    "| --- | --- | --- |",
    ...Object.entries(summary.byDifficulty).map(([d, v]) => `| ${d} | ${v.passed}/${v.total} | ${pct(v.passRate)} |`),
  ];
  lines.push("", `Guard saves (fail raw, pass guarded): ${summary.guardSaves.length ? summary.guardSaves.map((i) => `\`${i}\``).join(", ") : "none"}`);
  if (failures.length) {
    lines.push("", "### Failures", "");
    for (const f of failures) {
      const bad = f.checks.filter((c) => !c.pass).map((c) => `${c.check}: ${c.detail}`);
      lines.push(`- \`${f.id}\` (run ${f.run}): ${bad.join("; ")}`);
    }
  }
  return lines.join("\n") + "\n";
}

function parseArgs(argv: string[]) {
  let filter: string | undefined;
  let repeat = 1;
  let concurrency = 4;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--filter") filter = argv[++i];
    else if (argv[i] === "--repeat") repeat = Math.max(1, Number.parseInt(argv[++i] ?? "1", 10) || 1);
    else if (argv[i] === "--concurrency") concurrency = Math.max(1, Number.parseInt(argv[++i] ?? "4", 10) || 4);
  }
  return { filter, repeat, concurrency };
}

async function main(): Promise<number> {
  const { filter, repeat, concurrency } = parseArgs(process.argv.slice(2));
  if (existsSync(".env")) process.loadEnvFile(".env");

  const { getDraftModel } = await import("@/lib/ai/model");
  let draft;
  try {
    draft = getDraftModel();
  } catch (error) {
    if ((error as { code?: string }).code === "AI_NOT_CONFIGURED") {
      console.error("AI is not configured: set DEEPSEEK_API_KEY (or AI_PROVIDER=mock for a wiring smoke test).");
      return 2;
    }
    throw error;
  }

  const selected = filter ? allCases.filter((c) => c.id.includes(filter)) : allCases;
  if (selected.length === 0) {
    console.error(`No cases match --filter ${JSON.stringify(filter)}.`);
    return 2;
  }

  console.log(`Running ${selected.length} case(s) x${repeat} on ${draft.modelId}...`);
  const { results, summary } = await runEvals({ cases: selected, model: draft.model, concurrency, repeat });
  const failures = results.filter((r) => !r.passed);
  for (const f of failures) {
    console.log(`FAIL ${f.id}#${f.run}: ${f.checks.filter((c) => !c.pass).map((c) => `${c.check} (${c.detail})`).join("; ")}`);
  }
  console.log("\n" + formatTable(summary));

  const dir = path.join("evals", "results");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/:/g, "-");
  const file = path.join(dir, `${stamp}.json`);
  writeFileSync(file, JSON.stringify({ modelId: draft.modelId, startedAt: new Date().toISOString(), summary, results }, null, 2));
  console.log(`\nResults: ${file}`);

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, formatMarkdown(summary, draft.modelId, failures));
  }

  const minRate = Number.parseFloat(process.env.EVAL_MIN_PASS_RATE ?? "0.85");
  const threshold = Number.isFinite(minRate) ? minRate : 0.85;
  if (summary.passRate < threshold) {
    console.error(`Product pass rate ${pct(summary.passRate)} is below the required ${pct(threshold)}.`);
    return 1;
  }
  return 0;
}

if (!process.env.VITEST && process.argv[1] && path.basename(process.argv[1]) === "run.ts") {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(error);
      process.exit(2);
    }
  );
}
