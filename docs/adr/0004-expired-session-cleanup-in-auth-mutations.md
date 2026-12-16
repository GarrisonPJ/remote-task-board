# 0004. Expired-session cleanup moved from per-request middleware into auth mutations

- Status: Accepted
- Updated: 2026-12-14 — removed a stale note about an unused import in `lib/auth.ts`
- Updated: 2026-12-16 — the same cleanup also deletes rate-limit counters older than a day (0010)
- Date: 2026-06-03
- Verified by: [integration-tests/session-cleanup.test.ts](../../integration-tests/session-cleanup.test.ts) — expired-session cleanup on login and register

## Context

Sessions expire after 7 days (see 0001), but expired rows are never read again, so they must be deleted somewhere. The first approach, committed in `235b26e` as a time-based throttle, called `cleanupExpiredSessions()` fire-and-forget from `getUserFromSession()` in `lib/auth.ts`, i.e. on every authenticated request. The throttle is a module-level variable (`lastCleanup`, one-hour interval) in `services/auth.service.ts`. On a serverless platform each cold or concurrent instance has its own copy of that variable, so many instances can each run a `deleteMany` over `Session`, a "query storm" on the hot path of every request.

## Decision

Commit `64b4d30` removed the call from `getUserFromSession()` and instead calls `cleanupExpiredSessions().catch(() => {})` at the start of `register()` and `login()` in `services/auth.service.ts`. The hourly in-memory throttle is kept as a secondary guard. Cleanup now runs only when someone signs in or registers, which is far rarer than page loads and API calls, and the authenticated read path (`getCurrentUser`) does no maintenance work. Expired sessions are still rejected at read time (`session.expiresAt < new Date()`), so correctness does not depend on cleanup.

## Alternatives considered

- **Scheduled job (Vercel Cron or `pg_cron`).** The right long-term answer: one runner, independent of traffic. Not adopted yet to avoid extra infrastructure for a demo project.
- **Database TTL.** Postgres has no native row TTL; it would also need a job.
- **Delete on read of an expired session.** Only removes rows that are presented again, and adds a write to the read path.
- **Keep it in the request path.** Rejected for the storm described above.

## Consequences

Positive:
- The common request path no longer issues cleanup queries.
- Failures in cleanup never break login or registration (errors are swallowed).

Negative / known limitations:
- The promise is fire-and-forget and not awaited. On serverless runtimes the function may be frozen or terminated once the response is sent, so the delete may be interrupted. Since the throttle timestamp is set before the delete runs, an interrupted run also delays the next attempt on that instance by up to an hour.
- The throttle is per process, so it limits but does not eliminate concurrent cleanups across instances.
- If nobody logs in, nothing is cleaned; expired rows accumulate (harmless for correctness, only storage).
- Errors are swallowed silently, so a persistently failing cleanup would go unnoticed.
- A scheduled job is the long-term fix.
