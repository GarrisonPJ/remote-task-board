# 0007. AI task drafting: streamed structured output, human-in-the-loop, per-user quota

- Status: Accepted
- Date: 2026-12-14
- Verified by: [`integration-tests/ai-usage.test.ts`](../../integration-tests/ai-usage.test.ts), [`integration-tests/ai-draft.test.ts`](../../integration-tests/ai-draft.test.ts), [`integration-tests/ai-draft-route.test.ts`](../../integration-tests/ai-draft-route.test.ts), [`integration-tests/task-batch.test.ts`](../../integration-tests/task-batch.test.ts), [`tests/ai-draft.spec.ts`](../../tests/ai-draft.spec.ts), [`evals/`](../../evals/)
- Updated: 2026-12-15 — first live eval baseline: 32/32 on deepseek-chat (p50 820 ms, p95 2.4 s)
- Updated: 2026-12-15 — D4 data minimization amended by ADR 0009 (project member names / task titles on demand via tools)

## Context

The first AI feature turned one sentence into one task through `POST /api/ai/parse-task` (OpenAI SDK pointed at DeepSeek, JSON mode). Problems found when reviewing it:

1. **No authorization beyond login.** The route called only `requireUser()`; `projectId` was unused, so any user could spend the provider budget without being allowed to create tasks.
2. **Wrong relative dates.** The prompt had no current date, so "next Friday" was guesswork.
3. **Wrong error semantics.** Bad model output surfaced as `400 VALIDATION_ERROR` (a ZodError path) and provider failures as `500`.
4. **Schema drift.** The AI title allowed 200 characters while `createTaskSchema` allows 120, so a valid AI result could fail on create.
5. **No tests.** Nothing covered the route, the prompt or the model output.

## Decision

- **AI SDK with structured streaming.** `ai` + `@ai-sdk/deepseek` on the server (`Output.object` with a Zod schema), `@ai-sdk/react` `useObject` in `components/task/AiTaskDialog.tsx`. The `openai` dependency, `lib/ai.ts` and `/api/ai/parse-task` were removed.
- **Many drafts, human confirmation.** One request yields 1..8 drafts (`schemas/ai.schema.ts`). Draft fields derive from `createTaskSchema` (`taskDraftSchema`, `dueDate` is `YYYY-MM-DD` or null), so they cannot exceed create limits. Nothing is created until the user edits/selects and confirms; creation is one `createTasksAction` -> `createTasks` call in a single transaction, one authz check, one `ActivityLog` row per task.
- **Injected model.** `lib/ai/model.ts` `getDraftModel()`: `DEEPSEEK_API_KEY` -> `deepseek(AI_MODEL ?? "deepseek-chat")`; `AI_PROVIDER=mock` -> deterministic streaming `lib/ai/mock-model.ts` (e2e and keyless dev); neither -> not configured. `isAiConfigured()` gates the UI.
- **Prompt as data.** `lib/ai/draft-tasks.ts` wraps user text in `<user_request>` tags, states today's date and weekday in the client's time zone (validated with `Intl`, falls back to UTC, `now` is injected for tests) and understands EN/ZH priority words. Only the request text is sent; no workspace, project or member data leaves the server.
- **Untrusted output, validated twice.** The model result is checked by the AI SDK against the output schema (max 8 tasks, `maxOutputTokens` capped, input text <= 2000 chars) and again by `createTasksSchema` in the action. The model-facing schema tolerates nulls; `toTaskDraft` normalizes to the strict create schema. Total timeout 30 s (`AbortSignal.any` of the request and a timer), `maxRetries` 1.
- **Route pipeline** (`app/api/ai/draft-tasks/route.ts`, orchestrated by `services/ai.service.ts`): `requireUser` -> JSON body -> Zod -> `assertCanCreateTask` (404 non-member, 403 VIEWER) -> `admitAiRequest` -> start stream -> await the first stream part before returning the `Response`, so early provider failures get a real status instead of a 200 that dies. Authorization runs before quota, so refused requests use none.
- **Error contract**, shared with the dialog:

| Code | Status | Meaning |
|---|---|---|
| `AI_NOT_CONFIGURED` | 503 | No key and no mock provider |
| `AI_UNAVAILABLE` | 503 | Provider 429/5xx, network or auth failure |
| `AI_TIMEOUT` | 504 | 30 s budget exceeded |
| `AI_BAD_OUTPUT` | 502 | Output failed schema/JSON checks (never a 400) |
| `RATE_LIMITED` | 429 | Quota hit; `Retry-After` header, `details {limit, window, resetAt}` |

- **Postgres quota.** `services/ai-usage.service.ts` `admitAiRequest` runs one transaction: `pg_advisory_xact_lock(hashtext('ai:'||userId))`, count rows in the hour and day windows, insert a `PENDING` `AiUsage` row. Admission is therefore exact under concurrency (a test fires parallel requests and asserts exactly `limit` admissions). Every admitted attempt counts, including failed ones, so retries cannot be free; rejected attempts insert nothing. A database error fails closed (no provider call). Limits come from `AI_REQUESTS_PER_HOUR` (20) and `AI_REQUESTS_PER_DAY` (100). `completeAiRequest` moves each row exactly once to `SUCCEEDED`/`FAILED`/`ABORTED` with tokens and latency. `AiUsage` stores metadata only, never prompt text.
- **Evals.** `evals/` holds 32 cases in 9 categories graded by deterministic code (schema, task count, priorities, due dates incl. time zones, title keywords, language, injection echo), no LLM judge. `pnpm eval` runs them live (concurrency 4, p50/p95 latency, tokens, exits 1 below `EVAL_MIN_PASS_RATE`, default 0.85). The harness and graders are unit-tested offline with fake models in normal CI; `.github/workflows/ai-eval.yml` runs the live suite on dispatch and on AI-path PRs; without the `DEEPSEEK_API_KEY` secret, PR runs skip and manual runs fail.

## Alternatives considered

- **Redis/Upstash rate limiting.** Standard and fast, but adds infrastructure and a second store whose counts can diverge from the database. At this scale Postgres is enough and also gives an audit-style usage table.
- **In-memory limiter.** Zero setup, but wrong with more than one instance and lost on restart.
- **LLM-as-judge evals.** Cover fuzzy quality, but cost money, are non-deterministic and make a pass-rate gate flaky. Code graders are cheap, repeatable and good enough for the checked properties.
- **Server Action returning a streamable value.** Fits the action pipeline (0006), but a route handler gives the standard `useObject` text-stream contract and real HTTP statuses, including `429` with `Retry-After`.
- **Keep the single-task, non-streaming flow.** Smallest change, but it leaves problems 1-5 and gives no feedback while the model works.

## Consequences

Positive:
- Only users who may create tasks in the project can spend quota; one user cannot exhaust another's allowance.
- Bad model output and provider outages have distinct, documented statuses; the UI shows actionable messages (for example the retry time on 429).
- The whole flow is testable without a key or network (mock provider, fake models); the e2e spec drives stream -> edit -> deselect -> create.
- The model is a swappable seam, and draft limits cannot drift from create limits.

Negative / known limitations:
- Failures after the first stream part cannot change the HTTP status; they surface as stream errors in the dialog.
- DeepSeek JSON mode does not enforce a strict schema, so conformance relies on the prompt, validation and evals rather than the provider.
- The quota counts failed attempts by design, so a provider outage still consumes a user's allowance.
- The mock provider code ships in the production bundle; it is opt-in through `AI_PROVIDER=mock` only.
- Live evals need a paid API key. The first baseline (2026-12-15) is 32/32, so the suite is saturated and needs harder cases to keep discriminating model quality.
- Advisory-lock admission serializes requests per user on the database; fine at this scale, not a design for very high request rates.
