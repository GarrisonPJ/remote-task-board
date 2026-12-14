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
    subgraph Client["🖥️ Client"]
        RSC["Server Components<br/>(all page reads, URL-driven filters)"]
        CC["Client components<br/>(forms, useOptimistic)"]
    end

    subgraph API["🔌 Adapters"]
        SA["Server Actions<br/>requireUser → Zod → service → revalidate"]
        RH["Route Handlers (public REST API)<br/>requireUser → Zod → service"]
        EM["mapError<br/>shared error contract"]
    end

    subgraph Service["⚙️ Service Layer"]
        AS["Auth Service<br/>bcrypt + Session DB"]
        TS["Task Service<br/>State Machine + $transaction"]
        PS["Workspace / Project / Comment Services<br/>RBAC + membership-scoped isolation"]
    end

    subgraph DB["🗄️ Data"]
        PG[("PostgreSQL 16<br/>8 tables · 3 enums<br/>cascade deletes")]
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
| Tests | **Playwright** + **Vitest** | 29 E2E (8 spec files) + 78 unit (10 files) + 85 integration (7 files, real PostgreSQL) = 192 tests |
| CI | **GitHub Actions** | Postgres service container → migrate → seed → lint → typecheck → build → unit tests with coverage thresholds → integration tests with coverage (dedicated `_test` database) → Playwright E2E |
| AI (opt-in) | **OpenAI SDK / DeepSeek** | Natural-language task creation. Hidden unless `DEEPSEEK_API_KEY` is set |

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

> Set `DEEPSEEK_API_KEY` in `.env` to enable AI-powered task creation. The feature hides itself when the key is absent.

---

## Testing Strategy

**192 tests**: 29 Playwright E2E tests (8 spec files) run against a real PostgreSQL instance with no mocks, plus 78 Vitest unit tests (10 files) and 85 Vitest integration tests (7 files) that run against a real PostgreSQL database.

```bash
pnpm test:e2e        # Playwright E2E (29 tests, 8 specs)
pnpm test:unit       # Vitest unit tests (78 tests, 10 files)
pnpm test:coverage   # Vitest with coverage report
pnpm test:integration # Vitest integration tests against real PostgreSQL (85 tests, 7 files; needs `docker compose up -d`)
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

### Integration tests

`integration-tests/` (85 tests, 7 files) calls the `services/` layer directly against PostgreSQL, without the HTTP layer.

- **Database guard:** tests use a dedicated database whose name must end in `_test` (`TEST_DATABASE_URL`, otherwise `DATABASE_URL` with `_test` appended). The suite creates, migrates and truncates that database automatically. A guard refuses to run against any database whose name does not end in `_test`.
- **Coverage of `services/**`:** 93.8% statements, 90.8% branches, 92.1% functions, 95.7% lines. Thresholds are enforced in CI.

| Test file | Tests | Covers |
|---|---|---|
| `tenant-isolation.test.ts` | 28 | Membership-scoped data access; non-members are refused ([ADR 0002](docs/adr/0002-membership-scoped-tenant-isolation-and-rbac.md)) |
| `rbac.test.ts` | 24 | Role-based permission checks ([ADR 0002](docs/adr/0002-membership-scoped-tenant-isolation-and-rbac.md)) |
| `task-concurrency.test.ts` | 4 | Deterministic status race: exactly one writer wins, the loser gets 409, exactly one ActivityLog row ([ADR 0003](docs/adr/0003-optimistic-concurrency-for-task-status.md)) |
| `session-cleanup.test.ts` | 7 | Expired session cleanup in auth mutations ([ADR 0004](docs/adr/0004-expired-session-cleanup-in-auth-mutations.md)) |
| `task-listing.test.ts` | 13 | Task listing and filters |
| `comments.test.ts` | 6 | Comment services |
| `unique-constraint.test.ts` | 3 | Unique-constraint violations (P2002) map to 409 |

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
│   └── api/                # Route Handlers: public REST API (auth + Zod validation)
├── components/
│   ├── ui/                 # shadcn/ui primitives
│   ├── layout/             # AppShell, Sidebar, Header
│   ├── workspace/          # WorkspaceCard, MemberList, CreateDialog
│   ├── project/            # ProjectCard, CreateDialog
│   ├── task/               # TaskList, TaskForm, TaskFilters, TaskStatusControl
│   └── comment/            # CommentList, CommentForm
├── actions/                # Server Actions (UI writes)
├── lib/                    # Infrastructure: prisma, auth, env, constants, errors, error-mapping, action-result
├── services/               # Business logic: auth, workspace, project, task, comment, activity
├── schemas/                # Zod input validation schemas
├── types/                  # Domain types (DTOs) + API response types
├── prisma/                 # Schema, migrations, seed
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
