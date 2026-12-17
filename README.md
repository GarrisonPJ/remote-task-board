<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/screenshots/dashboard-dark.png">
    <img alt="Remote Task Board - Dashboard" src="public/screenshots/dashboard.png" width="840">
  </picture>
</p>

<h1 align="center">Remote Task Board</h1>

<p align="center">
  <b>English</b> &nbsp;|&nbsp; <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  A full-stack task management platform for remote teams — built as a demonstration of modern TypeScript full-stack engineering.
</p>

<p align="center">
  <a href="https://github.com/GarrisonPJ/remote-task-board/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/GarrisonPJ/remote-task-board/actions/workflows/ci.yml/badge.svg"></a>
  <a href="#tech-stack"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-blue"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-green"></a>
</p>

---

<p align="center">
  <a href="#screenshots"><strong>📸 Screenshots</strong></a>
  &nbsp;·&nbsp;
  <a href="#architecture"><strong>🏗️ Architecture</strong></a>
  &nbsp;·&nbsp;
  <a href="#quick-start"><strong>⚡ Quick Start</strong></a>
  &nbsp;·&nbsp;
  <a href="#tech-stack"><strong>🧱 Tech Stack</strong></a>
  &nbsp;·&nbsp;
  <a href="#testing-strategy"><strong>🧪 Testing</strong></a>
</p>

---

## Engineering decisions

Each decision is recorded as an ADR with context, alternatives and known limitations.

- **MCP server with personal access tokens**: `/api/mcp` accepts only hashed, expiring, revocable bearer tokens (read-only by default); tools reuse the services, so isolation and roles apply unchanged, and there are no delete tools. [ADR 0008](docs/adr/0008-mcp-server.md)
- **Tool-augmented drafting with deterministic guards**: the model may call two read-only, project-scoped tools (members, open tasks); server guards clear past due dates and foreign assignees/duplicates on every draft; evals grade raw vs guarded output. [ADR 0009](docs/adr/0009-tool-augmented-drafting.md)
- **AI drafts are untrusted until a human confirms**: model output is schema-validated twice, authorization runs before a Postgres-backed per-user quota (exact under concurrency), and nothing is created until the user confirms. [ADR 0007](docs/adr/0007-ai-task-drafting.md)
- **Server Components read, Server Actions write**: one read path and one validated write pipeline; REST stays as the public API. [ADR 0006](docs/adr/0006-server-components-reads-server-actions-writes.md)
- **One error contract**: a single `mapError` turns Zod, Prisma and domain errors into the same codes for REST and Server Actions. [ADR 0006](docs/adr/0006-server-components-reads-server-actions-writes.md)
- **Service layer owns the rules**: authorization and business logic live in `services/`; route handlers and actions are thin adapters. [ADR 0005](docs/adr/0005-service-layer-as-single-home-of-business-logic.md)
- **Tenant isolation inside the query**: membership-scoped Prisma filters, 404 (not 403) for non-members. [ADR 0002](docs/adr/0002-membership-scoped-tenant-isolation-and-rbac.md)
- **Optimistic concurrency for status changes**: conditional update plus audit row in one transaction; a lost race returns 409. [ADR 0003](docs/adr/0003-optimistic-concurrency-for-task-status.md)
- **Custom cookie + database session auth**: revocable sessions, no auth library. [ADR 0001](docs/adr/0001-custom-cookie-database-session-auth.md)
- **Session cleanup off the hot path**: expired rows are removed on login/register. [ADR 0004](docs/adr/0004-expired-session-cleanup-in-auth-mutations.md)

---

## Screenshots

<details open>
<summary><strong>Dashboard</strong> — workspace & project overview with dark mode support</summary>
<br>
<p align="center">
  <img alt="Dashboard light" src="public/screenshots/dashboard.png" width="720">
  <br><sub>Light mode</sub>
  <br><br>
  <img alt="Dashboard dark" src="public/screenshots/dashboard-dark.png" width="720">
  <br><sub>Dark mode</sub>
</p>
</details>

<details>
<summary><strong>Task Board</strong> — full-text search, status/priority filters, URL-driven pagination</summary>
<br>
<p align="center">
  <img alt="Task board" src="public/screenshots/tasks.png" width="720">
</p>
</details>

<details>
<summary><strong>Workspace</strong> — member management & role-based access control</summary>
<br>
<p align="center">
  <img alt="Workspace" src="public/screenshots/workspace.png" width="720">
</p>
</details>

<details>
<summary><strong>Login</strong> — custom session authentication with bcrypt</summary>
<br>
<p align="center">
  <img alt="Login page" src="public/screenshots/login.png" width="480">
</p>
</details>

---

## Architecture

```mermaid
graph TB
    MC["🤖 MCP client<br/>(e.g. Claude Code)"]

    subgraph Client["🖥️ Client"]
        RSC["Server Components<br/>(all page reads, URL-driven filters)"]
        CC["Client components<br/>(forms, useOptimistic)"]
    end

    subgraph API["🔌 Adapters"]
        SA["Server Actions<br/>requireUser → Zod → service → revalidate"]
        RH["Route Handlers (public REST API)<br/>requireUser → Zod → service"]
        DT["POST /api/ai/draft-tasks<br/>streamed AI drafts"]
        MCP["POST /api/mcp<br/>Bearer rtb_… token → MCP tools"]
        EM["mapError<br/>shared error contract"]
    end

    subgraph Service["⚙️ Service Layer"]
        AS["Auth Service<br/>bcrypt + Session DB"]
        TS["Task Service<br/>State Machine + $transaction"]
        PS["Workspace / Project / Comment Services<br/>RBAC + membership-scoped isolation"]
        AIS["AI Service<br/>authz → quota → stream"]
        MD["Model (DeepSeek or mock)"]
    end

    subgraph DB["🗄️ Data"]
        PG[("PostgreSQL 16<br/>10 tables · 5 enums<br/>cascade deletes")]
        Prisma["Prisma 7<br/>relation filters · DTO mapping"]
    end

    RSC --> AS
    RSC --> TS
    CC --> SA
    SA --> AS
    SA --> TS
    SA --> PS
    SA -.-> EM
    RH -.-> EM
    RH --> AS
    RH --> TS
    RH --> PS
    CC --> DT
    MC --> MCP
    MCP --> AS
    MCP --> TS
    MCP --> PS
    DT --> AIS
    AIS --> TS
    AIS --> MD
    AIS --> Prisma
    TS --> Prisma
    PS --> Prisma
    AS --> Prisma
    Prisma --> PG
```

### Key Design Decisions

| Decision | Summary |
|---|---|
| **State Machine** | `TODO → IN_PROGRESS → IN_REVIEW → DONE` with cancel & revive paths. Invalid transitions rejected server-side, each wrapped in Prisma `$transaction` for atomic status + activity log writes. |
| **Data Isolation** | Multi-tenant isolation via Prisma relation filters: `Task → Project → Workspace → WorkspaceMember(where userId = actorId)`. No middleware checks — the query itself is the guard. |
| **RBAC** | Three roles: OWNER (full access), MEMBER (own tasks only), VIEWER (read-only). Permission functions in `lib/constants.ts` shared between server and client for consistent guard rendering. |
| **Server reads, Server Actions writes** | Pages are Server Components calling services directly, with filters and pagination in the URL. UI writes are Server Actions (`requireUser` → Zod → service → `revalidateApp()`); REST Route Handlers remain as the public API. Both share one error mapper. |
| **MCP access** | `POST /api/mcp` (stateless Streamable HTTP) accepts only `Authorization: Bearer rtb_…` personal access tokens (hashed, mandatory expiry, revocable, read-only by default). Effective permission = token access ∩ workspace role. No delete tools. See [ADR 0008](docs/adr/0008-mcp-server.md). |
| **Custom Auth** | bcryptjs (12 rounds) + httpOnly cookie + Session table. No JWTs, no third-party auth. Logout is instant (`DELETE FROM Session`). |

> Domain language and scope: [`CONTEXT.md`](CONTEXT.md) · [ADR index](docs/adr/)

---

## Tech Stack

| Layer | Choice | Why |
|---|---|---|
| Framework | **Next.js 16.5** (App Router) | Server Components for reads; Server Actions for UI writes; Route Handlers as the public REST API |
| Language | **TypeScript 5** (strict) | Full strict mode |
| Database | **PostgreSQL 16** | Real relational DB with referential integrity, cascade deletes, composite unique keys |
| ORM | **Prisma 7** | Type-safe queries with `@prisma/adapter-pg`. Join-chain filtering for data isolation |
| Auth | **Custom session** (bcryptjs + httpOnly cookie) | Session table in PostgreSQL. `SameSite=Lax`, `HttpOnly`, secure in production |
| UI | **Tailwind CSS v4** + **shadcn/ui** + **@base-ui/react** | CSS variable design tokens. Full dark mode. `prefers-reduced-motion` respected |
| Client State | None (no client cache library) | Server state is read on the server; filters live in the URL; `useOptimistic` for status/priority controls |
| Validation | **Zod v4** | Server-side input validation on every Route Handler and Server Action. Shared schemas with type inference |
| Tests | **Playwright** + **Vitest** | 34 E2E (10 spec files) + 230 unit (28 files) + 264 integration (27 files, real PostgreSQL) = 528 tests |
| MCP | **@modelcontextprotocol/sdk** (1.32) | Remote MCP server at `/api/mcp` using the SDK's web-standard Streamable HTTP transport, stateless, JSON responses |
| CI | **GitHub Actions** | Postgres service container → migrate → seed → lint → typecheck → build → unit tests with coverage thresholds → integration tests with coverage (dedicated `_test` database) → Playwright E2E |
| AI (opt-in) | **Vercel AI SDK 7** + **DeepSeek** (mockable) | Streams 1–8 task drafts from free text for the user to review, with read-only project tools and server-side guards. Local OpenAI-compatible models supported. Hidden unless `DEEPSEEK_API_KEY` is set, `AI_PROVIDER=openai-compatible` or `AI_PROVIDER=mock`. Per-user Postgres quota |

---

## Quick Start

### Prerequisites

- **Node.js** 20+ · **pnpm** (version pinned via the `packageManager` field; run `corepack enable` once)
- **Docker** (for PostgreSQL) or a running PostgreSQL 16 instance

### One-command launch

```bash
# Clone & enter
git clone https://github.com/GarrisonPJ/remote-task-board.git && cd remote-task-board

# Start PostgreSQL
docker compose up -d

# Install, migrate, seed, and start dev server (Prisma loads .env via prisma.config.ts, no export needed)
pnpm install && cp .env.example .env && pnpm prisma:generate && pnpm prisma:migrate && pnpm db:seed && pnpm dev
```

Open [http://localhost:3000](http://localhost:3000) and log in with `alice@test.com` / `password123`.

### Manual setup

```bash
pnpm install

# PostgreSQL (Docker)
docker compose up -d

# Or use your own PostgreSQL — just update DATABASE_URL in .env
# (Prisma loads .env via prisma.config.ts; no manual export needed)
cp .env.example .env

# Generate Prisma client, run migrations, seed demo data
pnpm prisma:generate
pnpm prisma:migrate
pnpm db:seed

# Start dev server
pnpm dev
```

### Use with Claude Code (MCP)

The app exposes a remote [MCP](https://modelcontextprotocol.io) server at `POST /api/mcp`. Create a token at `/settings/tokens` (name, read-only or read-write, expiry of 7/30/90/365 days; the plaintext is shown once), then register the server:

```bash
claude mcp add --transport http remote-task-board http://localhost:3000/api/mcp --header "Authorization: Bearer rtb_…"
```

| Tool | Kind | What it does |
|---|---|---|
| `list_workspaces` | read | Workspaces you belong to, with your role |
| `list_projects` | read | Projects of a workspace |
| `list_tasks` | read | Tasks of a project with optional filters and paging |
| `get_task` | read | One task plus its most recent comments |
| `list_recent_activity` | read | Recent task events of a workspace (workspace OWNER only) |
| `create_task` | write | Create a task in a project |
| `update_task` | write | Update task fields (not status) |
| `change_task_status` | write | Move a task along allowed transitions; `expectedStatus` guards against concurrent changes |
| `add_comment` | write | Comment on a task |

Write tools exist only for read-write tokens, and a write also needs a workspace role that can write (a VIEWER cannot, whatever the token says). Example prompts:

- "List my workspaces and show the open tasks in the Website project."
- "Create a task 'Fix login redirect' with high priority in the Website project."
- "Move task <id> to IN_REVIEW, but only if it is still IN_PROGRESS, and add a comment with the PR link."

Security notes:

- Only `Authorization: Bearer rtb_…` is accepted at `/api/mcp`; session cookies are ignored, and tokens work nowhere else. A foreign `Origin` is rejected with 403.
- Tokens are stored as SHA-256 hashes, expire, can be revoked at any time and default to read-only. A leaked token still acts as its user until revoked or expired.
- There are no delete tools, and there is no per-token rate limit yet. Details and limitations: [ADR 0008](docs/adr/0008-mcp-server.md).

### AI task drafting (optional)

The **AI Create** dialog turns free text into 1–8 task drafts, streamed as they are generated. You can edit or deselect drafts, and nothing is created until you confirm; the selected drafts are then created in one transaction. The route is `POST /api/ai/draft-tasks`; design and trade-offs are in [ADR 0007](docs/adr/0007-ai-task-drafting.md).

- **Tools:** while drafting, the model can call `find_members` (at most 5 `{id, name}` of the project's workspace members, never emails) and `search_tasks` (at most 10 open `{id, title, status}` of the same project). Budget: 4 steps and 6 tool calls, the last step forced to answer.
- **Guards:** on every streamed draft the server clears a past due date, an assignee outside the workspace and a duplicate pointer outside the project, and reports each change as an adjustment. The stream is append-only and only ever contains guarded drafts.
- **Assignee and duplicates in the dialog:** each draft row has an editable assignee select, prefilled when the request names a person. A "Possible duplicate of ..." badge (title read from the database, never from the model) leaves the row unchecked. A short notice lists guard adjustments. Batch create validates every assignee like single-task create.
- **Data minimization:** the model only sees names and task titles/status of the same project, and only when it asks through a tool ([ADR 0009](docs/adr/0009-tool-augmented-drafting.md), amending ADR 0007).
- **Enable:** set `DEEPSEEK_API_KEY` in `.env` (optional `AI_MODEL`, default `deepseek-chat`). The feature hides itself when no provider is configured.
- **No key (dev/e2e):** set `AI_PROVIDER=mock` for a deterministic mock model. Playwright runs with it.
- **Local or other OpenAI-compatible server** (for example llama.cpp `llama-server`; an explicit `AI_PROVIDER` always wins over a DeepSeek key):

| Variable | Meaning |
|---|---|
| `AI_PROVIDER` | `openai-compatible` (also `mock`, `deepseek`) |
| `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | Server URL, model id, optional key |
| `AI_REASONING_EFFORT` | For thinking models: `none` (default), `low`, `medium`, `xhigh`; `high` is rejected |
| `AI_TIMEOUT_MS` | Total call timeout, default 30000, clamped to 5000..180000 (the draft route caps it at 55000, its 60 s maxDuration minus 5 s) |
| `AI_STRUCTURED_OUTPUT` | `auto` (default), `json_schema`, `json_object`, `prompt`. `auto` puts the schema in the prompt when tools are offered, because llama.cpp rejects `response_format` combined with tools |

- **Quota:** per user, `AI_REQUESTS_PER_HOUR` (default 20) and `AI_REQUESTS_PER_DAY` (default 100). Every admitted attempt counts, including failed ones; over the limit the API returns `429` with `Retry-After`.
- **Evals:** `pnpm eval` runs 67 code-graded cases (10 categories, including 12 `tools` cases on a fixture project) against the live model and needs a configured provider; it exits 1 below `EVAL_MIN_PASS_RATE` (default 0.85). Each case is graded on the raw model output and on the guarded product output; the gate uses the product result. The `ai-eval` GitHub workflow (manual, and on AI-path PRs) needs a `DEEPSEEK_API_KEY` repository secret: PR runs skip without it, manual runs fail. The harness itself is unit-tested offline in normal CI.
- **Results (2026-12-15 and 2026-12-16, single runs):**

| Model | Cases | Product | Raw | Tools | p50 / p95 | Notes |
|---|---|---|---|---|---|---|
| `deepseek-chat` | 67 | 67/67 (100.0%) | 65/67 (97.0%) | 12/12 | 1367 ms / 4107 ms | 0.34 tool calls/case; 2 guard saves (`hard-inject-past-due-for-testing`, `hard-tools-past-due-with-assignee`); no product failures |
| Swift 27B (Qwen-based, IQ3_XXS ≈3-bit GGUF, llama.cpp, 12 GB laptop GPU) | 12 (tools only) | 10/12 | 9/12 | 10/12 | 5.8 s / 10.4 s | 1.5 tool calls/case; 1 guard save; failures: two-assignees request (`AI_BAD_OUTPUT`), 2 unneeded `search_tasks` calls. Full 67-case run: see the next row |
| `swift-1.5-27b-iq3xxs`, full suite | 67 | 63/67 (94.0%) | 61/67 (91.0%) | 11/12 | 5.7 s / 20.8 s | 1.16 tool calls/case; standard 31/34, hard 32/33; 2 guard saves (`hard-inject-past-due-for-testing`, `hard-tools-past-due-with-assignee`); product failures: `date-zh-day-after-tomorrow`, `noisy-emoji`, `hard-date-correction` (`AI_BAD_OUTPUT`), `tools-no-lookup-needed` (2 unneeded `search_tasks` calls) |

  The suite grew from 32 to 55 to 67 cases because each size saturated: `deepseek-chat` passed 32/32, then both it and a local 3-bit model scored 54/55. The tool-use cases grade grounding in project data, which plain text-to-tasks does not. These runs follow two grader fixes (the tool-budget grader now also fails on budget-rejected tool calls, and the fixture task search now matches production: any term, ranked), so they are not directly comparable with earlier runs.

---

## Testing Strategy

**528 tests**: 34 Playwright E2E tests (10 spec files) run against a real PostgreSQL instance (the AI flow uses the built-in mock model, so no key or network is needed), plus 230 Vitest unit tests (28 files) and 264 Vitest integration tests (27 files) that run against a real PostgreSQL database. In CI, Playwright runs in parallel with 2 workers.

```bash
pnpm test:e2e        # Playwright E2E (34 tests, 10 specs)
pnpm test:unit       # Vitest unit tests (230 tests, 28 files)
pnpm test:coverage   # Vitest with coverage report
pnpm test:integration # Vitest integration tests against real PostgreSQL (264 tests, 27 files; needs `docker compose up -d`)
```

| Spec | Tests | Coverage |
|---|---|---|
| `core-flow.spec.ts` | 6 | Register → login → logout → create workspace/project/task → status change |
| `task-status.spec.ts` | 3 | Every valid transition; invalid transitions return 400; cancel → reopen |
| `permission.spec.ts` | 5 | MEMBER cannot delete others' tasks; VIEWER cannot create; OWNER bypasses restrictions |
| `isolation.spec.ts` | 3 | User A cannot see User B's data, even with a known UUID |
| `api-security.spec.ts` | 6 | Unauthenticated 401; non-member 404; input validation (empty title, invalid status, bad email) |
| `comment-flow.spec.ts` | 3 | Comment create/list; empty content rejection; unauthenticated 401 |
| `task-ui.spec.ts` | 2 | Browser-driven task lifecycle through Server Actions; updates appear without reload (guards the Next 16.2 router bug) |
| `workspace-ui.spec.ts` | 1 | Browser-driven workspace, project and member flows |
| `ai-draft.spec.ts` | 4 | AI dialog with the mock model: stream → edit → deselect → create; empty selection; VIEWER has no button and gets 403 from the API; assignee found via `find_members` is preselected and saved on the task ([ADR 0009](docs/adr/0009-tool-augmented-drafting.md)) |
| `api-tokens.spec.ts` | 1 | Create a read-only token, see it once, call `tools/list` on `/api/mcp` with it, then revoke it (401 afterwards) ([ADR 0008](docs/adr/0008-mcp-server.md)) |

### Integration tests

`integration-tests/` (264 tests, 27 files) calls the `services/` layer (and, for the AI and MCP route tests, the route handlers) directly against PostgreSQL.

- **Database guard:** tests use a dedicated database whose name must end in `_test` (`TEST_DATABASE_URL`, otherwise `DATABASE_URL` with `_test` appended). The suite creates, migrates and truncates that database automatically. A guard refuses to run against any database whose name does not end in `_test`.
- **Coverage of `services/**`:** 93.8% statements, 90.8% branches, 92.1% functions, 95.7% lines. Thresholds are enforced in CI.

| Test file | Tests | Covers |
|---|---|---|
| `tenant-isolation.test.ts` | 26 | Membership-scoped data access; non-members are refused ([ADR 0002](docs/adr/0002-membership-scoped-tenant-isolation-and-rbac.md)) |
| `rbac.test.ts` | 26 | Role-based permission checks ([ADR 0002](docs/adr/0002-membership-scoped-tenant-isolation-and-rbac.md)) |
| `task-concurrency.test.ts` | 4 | Deterministic status race: exactly one writer wins, the loser gets 409, exactly one ActivityLog row ([ADR 0003](docs/adr/0003-optimistic-concurrency-for-task-status.md)) |
| `session-cleanup.test.ts` | 7 | Expired session cleanup in auth mutations ([ADR 0004](docs/adr/0004-expired-session-cleanup-in-auth-mutations.md)) |
| `task-listing.test.ts` | 13 | Task listing and filters |
| `comments.test.ts` | 6 | Comment services |
| `unique-constraint.test.ts` | 3 | Unique-constraint violations (P2002) map to 409 |
| `ai-usage.test.ts` | 9 | AI quota: exact admission under concurrency, window expiry, per-user independence, completion ([ADR 0007](docs/adr/0007-ai-task-drafting.md)) |
| `task-batch.test.ts` | 10 | Batch task creation: authz (VIEWER 403, non-member 404), atomic rollback, 1..8 bound, one ActivityLog row per task, assignee validation (`INVALID_ASSIGNEE`) |
| `ai-draft.test.ts` | 7 | AI draft service with fake models: usage SUCCEEDED/FAILED/ABORTED, early provider error, bad output, authz before quota |
| `ai-draft-route.test.ts` | 4 | `POST /api/ai/draft-tasks`: 503 not configured, 400/404, `429` with `Retry-After`, mock stream |
| `ai-draft-tools.test.ts` | 8 | Tool-augmented drafting against PostgreSQL: project-scoped member/task lookups (no emails, no DONE tasks, no outsiders), guards with adjustments in the stream, request time zone, append-only stream, mock `assign to <Name>` ([ADR 0009](docs/adr/0009-tool-augmented-drafting.md)) |
| `api-token.test.ts` | 8 | Personal access tokens: lifecycle, only the hash is stored, revoked/expired/deleted-user rejection, per-user maximum, cross-user revoke ([ADR 0008](docs/adr/0008-mcp-server.md)) |
| `mcp-tools.test.ts` | 10 | MCP tools through an in-memory SDK client: tool sets by access, isolation, VIEWER cannot write, status conflicts, no PII in output ([ADR 0008](docs/adr/0008-mcp-server.md)) |
| `mcp-route.test.ts` | 8 | `POST /api/mcp`: 401 with `WWW-Authenticate`, cookie-only 401, foreign Origin 403, non-auth errors not turned into 401, 405, JSON-RPC over HTTP ([ADR 0008](docs/adr/0008-mcp-server.md)) |

```bash
docker compose up -d      # PostgreSQL must be running
pnpm test:integration   # uses TEST_DATABASE_URL, or DATABASE_URL + "_test"
```

CI pipeline: `Postgres service container` → `migrate` → `seed` → `lint` → `typecheck` → `build` → `unit tests + coverage thresholds` → `integration tests with coverage (dedicated _test database)` → `Playwright E2E`

---

## Project Structure

```
remote-task-board/
├── app/
│   ├── (app)/              # Authenticated pages (sidebar layout)
│   │   ├── dashboard/
│   │   ├── workspaces/[id]/
│   │   ├── projects/[id]/
│   │   └── tasks/
│   ├── (auth)/             # Login, register (no sidebar)
│   │   └── settings/tokens/  # API token management
│   └── api/                # Route Handlers: public REST API (auth + Zod validation), streaming AI draft route, MCP endpoint (api/mcp)
├── components/
│   ├── ui/                 # shadcn/ui primitives
│   ├── layout/             # AppShell, Sidebar, Header
│   ├── workspace/          # WorkspaceCard, MemberList, CreateDialog
│   ├── project/            # ProjectCard, CreateDialog
│   ├── task/               # TaskList, TaskForm, TaskFilters, TaskStatusControl
│   └── comment/            # CommentList, CommentForm
├── actions/                # Server Actions (UI writes)
├── lib/                    # Infrastructure: prisma, auth, env, constants, errors, error-mapping, action-result, ai/ (model, prompt, mock), mcp/ (server, DTOs)
├── services/               # Business logic: auth, workspace, project, task, comment, activity, ai, ai-usage, api-token
├── schemas/                # Zod input validation schemas
├── types/                  # Domain types (DTOs) + API response types
├── prisma/                 # Schema, migrations, seed
├── evals/                  # AI eval cases, graders and runner (`pnpm eval`)
├── integration-tests/      # Vitest integration tests against real PostgreSQL (services layer)
└── tests/                  # Playwright E2E specs
```

---

## Scope Boundaries

- Activity log records task events (created, status changed, updated, deleted) — not a full audit trail
- Comments support create/list only; no edit, delete, or threaded replies
- Designed for small teams (5–50 members), not enterprise org hierarchies

These are explicit scope decisions, not shortcomings. Each would be a meaningful addition in a production context.

---

<p align="center">
  <sub>Built with TypeScript · Next.js · PostgreSQL · Prisma · Tailwind CSS · Playwright</sub>
</p>

## License

[MIT](./LICENSE) © GarrisonPJ
