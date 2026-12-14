# 0005. Service layer as the single home of business logic and authorization

- Status: Accepted
- Updated: 2026-12-14 — Server Actions added as a second adapter sharing `mapError`; activity route now uses a service; `TaskContext` is typed
- Date: 2026-05-24

## Context

With the Next.js App Router, the same data is needed from three kinds of callers: API route handlers (`app/api/**`, the public REST API used by external clients and the Playwright API tests), Server Actions (`actions/*.actions.ts`, used by the UI for writes) and Server Components under `app/(app)/**` that render pages directly. Without a rule, business logic and permission checks drift into whichever caller needs them first and then get duplicated or forgotten in the other.

## Decision

All business rules, authorization and database access for domain data live in `services/*.ts` (`auth`, `workspace`, `project`, `task`, `task-list`, `comment`, plus `task-mapper.ts` for DTO mapping). Services take the acting user's id explicitly (`actorId`), enforce membership and role (see 0002), and return DTOs from `types/domain`.

- Route handlers are thin: authenticate with `requireUser()`, parse the body with a Zod schema, call one service function, and wrap the result with `ok()` / `fail()` from `lib/api-response.ts`. Example: `app/api/tasks/[taskId]/status/route.ts`.
- Server Actions are the second thin adapter: `requireUser()`, Zod parse, one service call, `revalidateApp()`, with errors converted by `runAction` through the same `mapError` as `fail()` (see 0006). Example: `actions/task.actions.ts`.
- Server Components call the same service functions, for example `getTaskById` in `app/(app)/tasks/[taskId]/page.tsx` and `listTasks`/`getTaskStats` on the dashboard.
- Input schemas live in `schemas/*.ts` (Zod) and are applied at the boundary, in the route handler, before any service is called. Services therefore receive typed input.
- Errors are typed `AppError` subclasses (`lib/errors.ts`) thrown by services and translated in one place, `mapError` (`lib/error-mapping.ts`), which `fail()` renders as HTTP and `runAction` as an `ActionResult`. `ZodError` and invalid JSON map to 400, Prisma `P2002` to 409, `P2025` to 404, and anything unknown to a generic 500 without leaking details.
- Inside `services/task.service.ts`, mutations share one pipeline (`executeTaskMutation`): resolve context and role, authorize, then execute.

## Alternatives considered

- **Logic inside route handlers, with Server Components calling the API over HTTP.** Adds a network hop and duplicates auth handling.
- **Server Actions as the only mutation path.** Would give one entry point, but the project also exposes a REST API. Both are now kept, as thin adapters over the services (0006).
- **Direct Prisma calls in components.** Fastest to write, but scatters authorization.

## Consequences

Positive:
- One implementation of each rule is reached from pages and API alike, so it is tested once (`unit-tests/*.test.ts`) and exercised end to end by `tests/*.spec.ts`.
- Handlers are short and uniform; errors have a single response shape.
- Services are reusable and independent of HTTP.

Negative / known limitations:
- The rule is a convention, not enforced by tooling (no lint rule or import boundary).
- Validation sits at the adapter (route handler or action), not in services, so a new caller must validate its own input. Authentication and validation are repeated in each of the two adapters.
- Server Components that call services run on the server without an HTTP boundary, so errors thrown there are handled by `app/(app)/error.tsx` and redirects rather than by `fail()` or `runAction`.
- Role helpers are split between `lib/constants.ts` and private functions in some services.
