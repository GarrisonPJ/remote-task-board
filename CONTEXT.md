# Remote Task Board -- Context

## Project Vision

A full-stack task management platform for remote teams, built as a demonstration
of modern TypeScript full-stack engineering. Covers the complete stack: database
modeling, custom authentication, role-based access control, state machine
enforcement, interactive UI, and automated testing.

## Non-Goals / Scope Boundaries

- Activity log records task events (created, status changed, updated, deleted) -- not a full audit trail.
- No real-time collaboration: pages show server state as of the last navigation or mutation. (Planned / not implemented: live updates via WebSockets or Pusher; there is no such dependency or code.)
- Comments support create/list only; no edit, delete, or threaded replies.
- Designed for small teams (5-50 members), not enterprise org hierarchies.

## Key Constraints

| Constraint | Detail |
|---|---|
| Database | PostgreSQL 16 required (no SQLite fallback) |
| Runtime | Node.js 20+, pnpm (version pinned via the `packageManager` field; run `corepack enable`) |
| ORM | Prisma 7 with `@prisma/adapter-pg` |
| Framework | Next.js 16.5 App Router. Reads: Server Components. UI writes: Server Actions. Public REST API: Route Handlers ([ADR 0006](docs/adr/0006-server-components-reads-server-actions-writes.md)) |
| Auth | Custom session auth in PostgreSQL (no Auth0/NextAuth) |
| UI Framework | Tailwind CSS v4 + shadcn/ui + Base UI primitives (with Next-Themes Dark Mode) |
| Validation | Zod v4 on every Route Handler and Server Action |
| E2E Testing | Playwright with real PostgreSQL (no mocking) |
| Locale | English (code, docs, comments) |

## Domain Language

| Term | Definition |
|---|---|
| **Workspace** | Top-level tenant. Users must be members (via `WorkspaceMember`) to access anything inside. |
| **Project** | A grouping of tasks within a workspace. Owned by the workspace. |
| **Task** | The core unit of work. Has a title, description, status, priority, assignee, and creator. Lives inside a project. |
| **Creator** | The Member who originally created a Task. A Task always has exactly one Creator. The Creator retains delete permission regardless of whether they are still the Assignee. _Avoid_: Author, originator |
| **Status** | One of `TODO`, `IN_PROGRESS`, `IN_REVIEW`, `DONE`, `CANCELED`. Transition rules are enforced server-side as a state machine. |
| **Priority** | One of `LOW`, `MEDIUM`, `HIGH`, `URGENT`. |
| **WorkspaceMember** | Join table linking a user to a workspace with a role. Uses a composite unique key `(workspaceId, userId)`. |
| **Role** | The permission level of a WorkspaceMember: OWNER, MEMBER, or VIEWER. Determines which actions the member can perform. |
| **OWNER** | Full permissions: create/edit/delete any resource, manage member roles (invite/remove/change role), modify task priority, view Activity Log, delete workspace and projects. |
| **MEMBER** | Can create and edit tasks and projects. Can delete tasks they created. Can change status on tasks they are assigned to. Cannot manage members. |
| **VIEWER** | Read-only access. Can see the Board and all Tasks but cannot create, update, or delete anything. Cannot manage members. _Avoid_: Observer, read-only user, spectator |
| **Authorization Policy** | The set of rules that determines which actions each Role can perform. Implemented as pure functions (`canDeleteTask(role, creatorId, actorId)`, ...) in `lib/constants.ts` for task and comment rules, plus private helpers in the project and workspace services. Enforced in services, not in route handlers or actions. _Avoid_: Permission rules, ACL, access matrix |
| **ActivityLog** | Records task events: `CREATED`, `STATUS_CHANGED`, `UPDATED`, `DELETED` (actor, action, from/to status where relevant, timestamp). Survives task deletion and stays in the activity feeds, attributed through its project (see ADR 0003). Tasks created in a batch (from AI drafts) log one `CREATED` each. |
| **AI draft** | A proposed task (title, description, priority, optional due date) generated from free text by the model. Untrusted until validated; nothing exists as a Task until the user edits, selects and confirms, and then 1..8 drafts are created in one transaction (ADR 0007). _Avoid_: AI task, suggestion |
| **Draft tool** | One of two read-only functions the model may call while drafting: `find_members` (at most 5 `{id, name}` of the project's workspace members, never emails) and `search_tasks` (at most 10 open `{id, title, status}` of the same project). Supplied through an injected `DraftContext`; budget 4 steps / 6 calls; no tool is offered without a context (ADR 0009). _Avoid_: plugin, function call |
| **Guard / adjustment** | A deterministic server check run on every streamed draft: a past due date, an assignee outside the workspace, or a duplicate pointer outside the project is set to null. Each change is reported as an adjustment `{taskIndex, field, reason}` with reason `PAST_DUE_DATE`, `UNKNOWN_ASSIGNEE` or `UNKNOWN_TASK` (ADR 0009). _Avoid_: filter, sanitizer |
| **API token (PAT)** | A personal access token (`rtb_` + 32 random bytes, base64url) owned by a User for non-browser clients. Only its SHA-256 hash and a display prefix are stored; the plaintext is shown once. Access is `READ_ONLY` (default) or `READ_WRITE`, expiry is mandatory (7/30/90/365 days), it can be revoked, and a user has at most 10 active tokens. Accepted only at `/api/mcp`, never on other routes (ADR 0008). _Avoid_: API key, session |
| **MCP tool** | An operation exposed by the MCP server at `/api/mcp` (`list_workspaces`, `list_projects`, `list_tasks`, `get_task`, `list_recent_activity`; write: `create_task`, `update_task`, `change_task_status`, `add_comment`). Each tool calls the existing services as the token's user, so effective permission = token access ∩ workspace role; write tools are not registered for `READ_ONLY` tokens; there are no delete tools (ADR 0008). |
| **AI usage / quota** | `AiUsage` rows record each admitted AI request (metadata only, never prompt text). Per-user hourly and daily limits (`AI_REQUESTS_PER_HOUR` 20, `AI_REQUESTS_PER_DAY` 100) are checked after authorization; every admitted attempt counts, including failed ones; over the limit returns `429` with `Retry-After` (ADR 0007). |
| **Session** | Server-side session record with 7-day expiry, linked to `User` via `userId`. The `session_id` cookie holds a random token; `Session.id` stores only its SHA-256 hash (0001 amendment). |

## Example Dialogues

### Core Workflow

> **Dev**: "When a user creates a task, what happens?"
>
> **Domain Expert**: "The task is created in the project. Any Member can create a task in any project they have access to."
>
> **Dev**: "Can anyone move any card?"
>
> **Domain Expert**: "A Member can update a Task's Status if they are the Assignee, and OWNERs can update any Task's status. The OWNER Role also controls Member management — inviting and removing Members."
>
> **Dev**: "What if two people edit the same task at once?"
>
> **Domain Expert**: "For status, the write is conditional on the status the server last read, so a lost race returns 409 Conflict and the user refreshes (ADR 0003). For other fields (title, description, assignee, priority) it is last write wins. Conflicts are rare in practice."

### Permissions & Resilience

> **Dev**: "A Member wants to delete a Task they didn't create. Can they?"
>
> **Domain Expert**: "No. Only the Creator of a Task or an OWNER can delete it. A Member can edit task details, but deletion is restricted to the Creator, and status changes to the Assignee (OWNERs can do both)."
>
> **Dev**: "What about Viewers?"
>
> **Domain Expert**: "Viewers can see everything — Tasks, Members, Priority, Status — but they can't change anything. They're stakeholders who need visibility."
>
> **Dev**: "Where can I see what happened on the Board yesterday?"
>
> **Domain Expert**: "The Activity Log. It's only visible to OWNERs. Shows who changed which Task's status, and when."

## Architecture Decisions

Full records are in [docs/adr/](docs/adr/).

| Decision | Summary | ADR |
|---|---|---|
| Custom session auth | bcryptjs + httpOnly cookie with a random token + `Session` table (sha256 of the token). No JWT, no third-party auth. Logout is immediate (row deleted). | [0001](docs/adr/0001-custom-cookie-database-session-auth.md) |
| Membership-scoped isolation and RBAC | Tenant isolation via Prisma relation filters (Task -> Project -> Workspace -> WorkspaceMember); non-members get 404. Role rules are pure functions. No RLS. | [0002](docs/adr/0002-membership-scoped-tenant-isolation-and-rbac.md) |
| Optimistic concurrency for status | Conditional update plus activity log in one `$transaction`; lost race -> 409. Logs survive task deletion. | [0003](docs/adr/0003-optimistic-concurrency-for-task-status.md) |
| Session cleanup in auth mutations | Expired sessions are deleted on login/register, not on every request. | [0004](docs/adr/0004-expired-session-cleanup-in-auth-mutations.md) |
| Service layer | Business rules and authorization live in `services/*.ts`; route handlers and Server Actions are thin adapters. | [0005](docs/adr/0005-service-layer-as-single-home-of-business-logic.md) |
| Server Components + Server Actions | Reads in Server Components, UI writes as Server Actions (`ActionResult`/`runAction`), REST kept as the public API, one shared `mapError`. TanStack Query removed. | [0006](docs/adr/0006-server-components-reads-server-actions-writes.md) |
| AI task drafting | Streamed structured drafts via the AI SDK; authz before quota; model output validated twice; Postgres per-user quota with an advisory lock; code-graded evals. | [0007](docs/adr/0007-ai-task-drafting.md) |
| Tool-augmented drafting | Two read-only project-scoped draft tools via an injected context; deterministic guards with adjustments on every streamed draft; assignee and duplicate hints from the database; evals grade raw vs guarded output. | [0009](docs/adr/0009-tool-augmented-drafting.md) |
| MCP server + API tokens | Stateless Streamable HTTP endpoint `/api/mcp`; Bearer-only personal access tokens (hashed, expiring, revocable, read-only default); tools reuse services; no delete tools. | [0008](docs/adr/0008-mcp-server.md) |
| Task state machine | Transition map `VALID_TRANSITIONS` in `lib/constants.ts`, shared by services and the status control UI. | (in code) |

## Testing Philosophy

- **E2E tests** (Playwright) run against a real PostgreSQL instance via GitHub
  Actions service container. No mocking of the database.
- **Unit tests** (Vitest, 197 tests in 18 files) cover service layer logic, Zod schema
  validation, permission/state-machine constants, the error contract and Server Action wrappers.
- **E2E tests** (34 tests in 10 specs) include API-level specs and browser-driven UI specs
  (`tests/task-ui.spec.ts`, `tests/workspace-ui.spec.ts`, `tests/ai-draft.spec.ts`). The AI flow runs against the mock model (`AI_PROVIDER=mock`).
- **Integration tests** (Vitest, 149 tests in 15 files) call services against a dedicated `_test` PostgreSQL database.
- **AI evals** (`pnpm eval`, 67 code-graded cases in 10 categories, graded on raw and guarded output) need a live key; the harness is unit-tested offline.
- Tests use the same `test` accounts (`alice@test.com` / `bob@test.com`)
  seeded by `prisma/seed.ts`.
- CI pipeline: Postgres service -> migrate -> seed -> lint -> typecheck -> build -> unit tests with coverage thresholds -> Playwright.

## Key Files

| File | What it covers |
|---|---|
| [docs/adr/](docs/adr/) | Architecture Decision Records for major tradeoffs |
| [lib/constants.ts](lib/constants.ts) | State machine transition map and task/comment permission helpers |
| [lib/error-mapping.ts](lib/error-mapping.ts) | `mapError`: single error contract for REST and Server Actions |
| [lib/action-result.ts](lib/action-result.ts) | `ActionResult` / `runAction` for Server Actions |
| [actions/](actions/) | Server Actions (UI writes) |
| [services/](services/) | Business logic and authorization |
| [prisma/schema.prisma](prisma/schema.prisma) | Data model: 10 tables, 5 enums, relations |
| [tests/](tests/) | Playwright E2E test specs |
