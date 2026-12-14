# 0005. Service layer as the single home of business logic and authorization

- Status: Accepted
- Date: 2026-05-24

## Context

With the Next.js App Router, the same data is needed from two kinds of callers: API route handlers (`app/api/**`) used by client components and the Playwright tests, and Server Components under `app/(app)/**` that render pages directly. Without a rule, business logic and permission checks drift into whichever caller needs them first and then get duplicated or forgotten in the other.

## Decision

All business rules, authorization and database access for domain data live in `services/*.ts` (`auth`, `workspace`, `project`, `task`, `task-list`, `comment`, plus `task-mapper.ts` for DTO mapping). Services take the acting user's id explicitly (`actorId`), enforce membership and role (see 0002), and return DTOs from `types/domain`.

- Route handlers are thin: authenticate with `requireUser()`, parse the body with a Zod schema, call one service function, and wrap the result with `ok()` / `fail()` from `lib/api-response.ts`. Example: `app/api/tasks/[taskId]/status/route.ts`.
- Server Components call the same service functions, for example `getTaskById` in `app/(app)/tasks/[taskId]/page.tsx` and `listTasks`/`getTaskStats` on the dashboard.
- Input schemas live in `schemas/*.ts` (Zod) and are applied at the boundary, in the route handler, before any service is called. Services therefore receive typed input.
- Errors are typed `AppError` subclasses (`lib/errors.ts`) thrown by services and translated to HTTP status codes in one place, `fail()`. `ZodError` maps to 400 and anything unknown to a generic 500 without leaking details.
- Inside `services/task.service.ts`, mutations share one pipeline (`executeTaskMutation`): resolve context and role, authorize, then execute.

## Alternatives considered

- **Logic inside route handlers, with Server Components calling the API over HTTP.** Adds a network hop and duplicates auth handling.
- **Server Actions as the mutation path.** Would give one entry point for forms, but the project also exposes a REST API that tests and clients use.
- **Direct Prisma calls in components.** Fastest to write, but scatters authorization.

## Consequences

Positive:
- One implementation of each rule is reached from pages and API alike, so it is tested once (`unit-tests/*.test.ts`) and exercised end to end by `tests/*.spec.ts`.
- Handlers are short and uniform; errors have a single response shape.
- Services are reusable and independent of HTTP.

Negative / known limitations:
- The rule is a convention, not enforced by tooling (no lint rule or import boundary). `app/api/activity/route.ts` queries Prisma directly and bypasses it.
- Validation sits at the handler, not in services, so a new caller (for example a Server Component) must validate its own input.
- Server Components that call services run on the server without an HTTP boundary, so errors thrown there are handled by `app/(app)/error.tsx` and redirects rather than by `fail()`.
- The `TaskContext` in the task mutation pipeline uses `any` for the task, which weakens type safety there.
- Role helpers are split between `lib/constants.ts` and private functions in some services.
