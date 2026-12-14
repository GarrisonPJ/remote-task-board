# 0006. Server Components for reads, Server Actions for UI writes, REST kept as the public API

- Status: Accepted
- Updated: 2026-12-14 — the AI parse route was replaced by the streaming draft route (0007)
- Date: 2026-12-14

## Context

Before this change the UI fetched data in three coexisting ways: Server Components calling services (dashboard, detail pages), TanStack Query hooks calling `app/api/**` over HTTP (task list, mutations), and ad hoc `fetch` + `router.refresh()` in some components. Problems seen in practice:

- **Stale pages.** Mutations updated the TanStack cache or the server data, but not both consistently, so a page could show old data until a manual reload. A second cause was a Next.js 16.2 client-router bug (vercel/next.js#96109): after a revalidation, the new tree was not committed on routes with a route-level `loading.tsx`.
- **Extra round trips.** A client component rendered, then fetched JSON from a route handler that called the same service a Server Component could have called directly.
- **Divergent error handling.** Each path rendered errors differently, and some failures (invalid JSON, Prisma unique/not-found errors, status races) surfaced as 500s.

## Decision

Reads happen on the server; UI writes are Server Actions; the REST API stays for external clients and the Playwright API tests.

- **Reads.** Pages are Server Components that call `services/*.ts` directly. Task list filters and pagination live in the URL (`app/(app)/tasks/page.tsx` parses search params with the same schema as `GET /api/tasks`). `getUserFromSession` is wrapped in React `cache()` so layout and page share one session lookup per request. TanStack Query was removed.
- **Writes.** Each UI mutation is a Server Action in `actions/*.actions.ts` with a fixed pipeline: `requireUser()` (the actor always comes from the session) -> Zod `parse` of every argument -> one service call -> `revalidateApp()`.
- **One error contract.** Actions return `ActionResult<T>` via `runAction` (`lib/action-result.ts`), which converts anything thrown using `mapError` (`lib/error-mapping.ts`), the same function behind `fail()` for REST. Both transports therefore share codes and messages: Zod -> 400, `P2002` -> 409, `P2025` -> 404, invalid JSON -> 400 (`readJson`), status race -> 409 `ConflictError`, unknown -> generic 500.
- **Revalidation.** `revalidateApp()` calls `revalidatePath("/", "layout")`. Every page is rendered per request (it reads the session cookie) and there is no server-side data cache, so only the client router cache can be stale; invalidating the root layout is sufficient and avoids per-entity tag bookkeeping.
- **Deletes.** Delete actions compute the redirect target on the server (for example the parent project page) and call `redirect()` outside `runAction`, because `redirect()` works by throwing. The target carries `?deleted=task|project|workspace`; `components/common/DeletedToast.tsx` only shows a toast for those whitelisted values and then strips the parameter.
- **Optimistic UI.** Status and priority controls use `useOptimistic` and roll back when the action returns `ok: false`.

## Scope and rules of thumb

- Services remain the only place with business rules and authorization (0005); actions and route handlers never touch Prisma.
- A new UI mutation means: add a service function, add an action with the pipeline above, call it from a client component, and handle `ActionResult` (`ok: false` shows the message in a toast).
- A new external or scripted endpoint means: add a route handler that uses `requireUser()`, `readJson`, a Zod schema and `fail()`.
- `redirect()` and `revalidateApp()` are called only from actions, never inside services.
- Before this change, some components mixed `router.refresh()` with client fetches (`CommentForm`, `TaskForm`, `ProjectDeleteButton`, among others); these now call actions.

## Alternatives considered

- **TanStack Query everywhere.** Good client cache and optimistic helpers, but it duplicates server state on the client, needs a route handler per read, and keeps the stale-cache class of bugs.
- **tRPC.** Typed client/server calls, but it adds a third API surface next to REST and actions, and a public REST API is still wanted.
- **Keep the mix.** No migration cost, but three patterns, three error behaviours and the stale-page bug remain.

## Consequences

Positive:
- A stale page after a mutation is now a bug in one place (`revalidateApp()`), not in every component.
- One read pattern and one write pipeline; no client-side server-state cache to keep in sync.
- Fewer round trips for page loads; filters are shareable URLs.
- Errors have one contract across REST and actions, covered by `unit-tests/error-mapping.test.ts` and `unit-tests/action-result.test.ts`.
- `tests/task-ui.spec.ts` and `tests/workspace-ui.spec.ts` drive the real UI through the actions.

Negative / known limitations:
- Two thin adapters (route handlers and Server Actions) must be kept in step; the shared service layer (0005) limits but does not remove that duplication, and authentication/validation are repeated in each.
- The `ActionResult` envelope differs from the REST `{ success, data | error }` shape, so clients see the same codes in two wrappers.
- Revalidation is coarse: every mutation re-renders the current page tree, which is wasteful on large pages.
- Server Actions are POST-only and serialised by Next.js per client, so they are not a general API; the REST routes remain for that.
- Some client `fetch` calls remain by design: login, register and logout still use `app/api/**`. The AI task-draft dialog also calls a route handler, `app/api/ai/draft-tasks`, because it needs a streamed response and real HTTP statuses (`429` with `Retry-After`, 502/503/504), which a Server Action cannot provide (0007).
- The Next 16.2 router bug cost time to diagnose. It was fixed by upgrading `next` 16.2.4 -> 16.5.1 (reproduced in 15 of 15 production-build runs before, none after), and is guarded by `tests/task-ui.spec.ts`. The app depends on that fix staying in place.
