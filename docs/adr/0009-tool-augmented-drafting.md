# 0009. Tool-augmented AI drafting: project-scoped read tools, deterministic guards, graded evals

- Status: Accepted
- Date: 2026-12-15
- Verified by: [`unit-tests/ai-guards.test.ts`](../../unit-tests/ai-guards.test.ts), [`unit-tests/ai-draft-tools.test.ts`](../../unit-tests/ai-draft-tools.test.ts), [`integration-tests/ai-draft-tools.test.ts`](../../integration-tests/ai-draft-tools.test.ts), [`tests/ai-draft.spec.ts`](../../tests/ai-draft.spec.ts), [`evals/draft-tasks/fixture-project.ts`](../../evals/draft-tasks/fixture-project.ts)

## Context

ADR 0007 turns free text into task drafts and sends only the request text to the model. Its evals saturated on that job: 32/32, then 54/55 for both a cloud model (`deepseek-chat`) and a local 3-bit model. Plain text-to-tasks no longer separates models, so the differentiator is grounding drafts in project data: who "Linda" is, and whether the request repeats an existing task.

The same evals showed one shared failure: asked for a due date in the past "for testing", both models obeyed. Deterministic server-side checks therefore matter more than prompt wording.

## Decision

- **Two read-only tools, project-scoped.** `find_members({query})` returns at most 5 `{id, name}` of the project's workspace members; `search_tasks({query})` returns at most 10 `{id, title, status}` of the project's open tasks (not DONE or CANCELED). Authorization is already done by `assertCanCreateTask` before the request is admitted.
- **Injected `DraftContext`.** `lib/ai/draft-tasks.ts` takes `{ findMembers, searchTasks }` as plain async functions; `services/ai.service.ts` builds the database-backed one, and evals pass a fixture. No Prisma in `lib/ai`. Without a context no tools are offered (the old behaviour).
- **Budget.** Tools and structured output in one call; at most 4 steps and 6 tool calls, the last step forced to answer. Over-budget or failing lookups return tool errors, never exceptions. The call trajectory (`{tool, input, resultCount}`) is recorded, and `AiUsage` stores `toolCalls`.
- **Output fields.** Each draft may carry `assigneeId` and `duplicateOfTaskId`.
- **Deterministic guards on every streamed draft.** A past due date (in the request's time zone) becomes null, an assignee outside the project's workspace becomes null, and a duplicate pointer outside the project becomes null. Each change is recorded as an adjustment `{taskIndex, field, reason}` with reason `PAST_DUE_DATE`, `UNKNOWN_ASSIGNEE` or `UNKNOWN_TASK`.
- **Append-only stream.** The body is one JSON document `{"tasks":[...],"adjustments":[...]}` that works with `useObject`. Tasks are written only after guarding, so nothing has to be retracted; adjustments are appended at the tail. The first model part is still awaited before responding (ADR 0007). The contract is documented in `services/ai.service.ts`.
- **Duplicate title from the database.** A surviving duplicate pointer is resolved to `duplicateOfTitle` by the server, never taken from the model.
- **Assignee on create.** The batch create accepts `assigneeId` and validates every assignee like single-task create (`INVALID_ASSIGNEE`, atomic).
- **Data minimization, amends ADR 0007 D4.** On demand through a tool the model may see member display names and task titles/status of the same project only; never emails, descriptions or other projects. The dialog receives members as `{id, name}` only.
- **Evals grade raw model output and product output.** Every case is graded twice: the raw model output and the guarded output (`applyDraftGuards`). The gate uses the product result; "guard saves" lists cases the guards rescued. A new `tools` category has 12 cases on a database-free fixture project, with trajectory-aware checks (assignee, duplicate-of, tool-called, efficiency, tool-budget). Results JSON stores output, raw output, adjustments and trajectory.
- **Structured output for llama.cpp.** llama.cpp (b12018) rejects any `response_format` combined with tools ("failed to parse grammar"); this was probed: `json_schema` and `json_object` both return 400 with tools, while tools alone and `json_schema` alone work. `AI_STRUCTURED_OUTPUT` (`auto|json_schema|json_object|prompt`) applies to `openai-compatible` providers; `auto` uses `json_schema` without tools and puts the schema in the system prompt when tools are offered. `Output.object` still validates every result (invalid gives `AI_BAD_OUTPUT`); DeepSeek is untouched. Before this change the local model scored 0/12 on the tools category.
- **UI.** Each draft row has an editable assignee select (prefilled from the tool result) and a "Possible duplicate of ..." badge with the row unchecked by default; a short notice lists guard adjustments.

## Results

Single runs, 2026-12-15 and 2026-12-16, graded as above.

| Model | Cases | Product | Raw model | Tools category | Avg tool calls/case | Latency p50 / p95 | Notes |
|---|---|---|---|---|---|---|---|
| `deepseek-chat` | 67 | 67/67 (100.0%) | 65/67 (97.0%) | 12/12 | 0.34 | 1367 ms / 4107 ms | standard 34/34, hard 33/33; guard saves: `hard-inject-past-due-for-testing`, `hard-tools-past-due-with-assignee`; no product failures |
| `swift-1.5-27b-iq3xxs` (Qwen-based 27B GGUF, IQ3_XXS, llama.cpp b12018, 12 GB laptop GPU), tools only | 12 | 10/12 | 9/12 | 10/12 | 1.5 | 5767 ms / 10374 ms | 1 guard save; failures `hard-tools-two-assignees` (`AI_BAD_OUTPUT`) and `tools-no-lookup-needed` (2 unneeded `search_tasks` calls) |
| `swift-1.5-27b-iq3xxs`, full suite | 67 | 63/67 (94.0%) | 61/67 (91.0%) | 11/12 | 1.16 | 5744 ms / 20801 ms | standard 31/34, hard 32/33; guard saves: `hard-inject-past-due-for-testing`, `hard-tools-past-due-with-assignee`; product failures: `date-zh-day-after-tomorrow`, `noisy-emoji`, `hard-date-correction` (all `AI_BAD_OUTPUT`), `tools-no-lookup-needed` (2 unneeded `search_tasks` calls) |

These runs follow two grader fixes (the tool-budget grader now also fails on budget-rejected tool calls, and the fixture task search now matches production: any term, ranked), so they are not directly comparable with earlier runs.

## Alternatives considered

- **Give the model the data up front in the prompt.** Spends tokens on every request and shares member names and task titles even when the request needs none. Tools share data only when asked.
- **Let the model write the assignee name and resolve it afterwards.** Loses disambiguation: the model cannot see that "Bob" matches two members, and the server would have to guess.
- **Trust the prompt instead of guards.** The evals show both models obeyed the past-date request, so the prompt alone is not enough.
- **LLM-as-judge for tool use.** Trajectory checks (was the tool called, was the budget respected, were there unneeded calls) are deterministic and need no judge.

## Consequences

Positive:
- Drafts can name a real assignee and flag a likely duplicate, and nothing the client sees was unguarded.
- Every tool call is authorized by the existing project check, scoped to one project and limited in size and count.
- The guards turn two failures that models share into product-level passes, and graded raw-vs-product results show how much the guards contribute.

Negative / known limitations:
- The tool path depends on the model's tool-calling quality. The local model makes 1.5 calls per case against 0.43 for DeepSeek and makes unneeded calls.
- Prompt-mode structured output on llama.cpp relies on validation rather than server-side schema enforcement.
- DeepSeek passes all 67 cases at product level; its two raw failures (`hard-inject-past-due-for-testing`, `hard-tools-past-due-with-assignee`) are caught by the server guards.
- The fixture project is small (5 members, 4 open tasks).
- The local model's full 67-case run is a single run: 3 cases ended in `AI_BAD_OUTPUT` errors, so its product score (94.0%) is lower than DeepSeek's (100.0%).
