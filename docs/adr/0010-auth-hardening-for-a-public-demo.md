# 0010. Auth hardening for a public demo: Postgres rate limits, uniform login cost, request size caps

- Status: Accepted
- Date: 2026-12-16
- Verified by: [`integration-tests/auth-hardening.test.ts`](../../integration-tests/auth-hardening.test.ts), [`unit-tests/rate-limit.test.ts`](../../unit-tests/rate-limit.test.ts), [`unit-tests/client-ip.test.ts`](../../unit-tests/client-ip.test.ts), [`unit-tests/read-json.test.ts`](../../unit-tests/read-json.test.ts), [`unit-tests/security-headers.test.ts`](../../unit-tests/security-headers.test.ts)

## Context

The app is deployed on Vercel for recruiters to try with demo accounts, so login, registration and the MCP endpoint (0008) are open to anyone on the internet. It runs on several serverless instances and the stack has no Redis. The shared demo account's password is public by design.

## Decision

- **Rate limits in Postgres.** A `RateLimit` table (`key`, `windowStart`, `count`) holds fixed-window counters. `hitRateLimit` increments with one `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` statement, so concurrent instances cannot lose updates, and throws `RATE_LIMITED` (429) with `Retry-After` once the count exceeds the limit. `peekRateLimit` checks without counting. Limits are constants in `lib/constants.ts`: 5 failed logins per email+IP per 15 minutes, 100 login requests per IP per 15 minutes, 10 registrations per IP per hour, 120 MCP requests per API token per minute. Rows older than a day are deleted by the expired-session cleanup (0004), not on every request.
- **Failures only, no per-email limit.** Only failed logins count against email+IP, and successful ones never do. There is deliberately no per-email-only limit: the demo password is public, so such a limit would let anyone lock the demo account for everybody else. The per-IP limits still bound a single client.
- **Uniform login cost.** An unknown email is compared against a constant cost-12 bcrypt hash, so it takes as long as a wrong password and does not reveal which emails exist.
- **Normalized emails.** Register, login and add-member parse emails as trimmed lowercase, and a migration lowercases existing rows (it fails if two accounts differ only by case, which needs a manual decision). Passwords over 72 bytes are rejected because bcrypt ignores the rest.
- **Size caps.** JSON bodies over 64 KB get 413 (`Content-Length`, and the text itself since chunked requests have no length); `/api/mcp` rejects a declared length over 256 KB.
- **Security headers** on all routes: `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, CSP `frame-ancestors 'none'`, and a Permissions-Policy that disables camera, microphone and geolocation.
- **E2E switch.** `RATE_LIMIT_DISABLED=1` turns every limit off. It is set only in the Playwright `webServer` env, because the e2e suite logs in many times from one IP. It is the only new environment variable.

## Alternatives considered

- **In-memory counters.** Each serverless instance would count separately, so the limit would be a multiple of the intended one and reset on every cold start.
- **Redis or an edge rate-limit product.** Correct, but a new service for a demo.
- **Sliding window or token bucket.** More accurate at window edges (a client can send up to twice the limit across a boundary), but more state and SQL for no benefit here.

## Not done on purpose

- **CSRF Origin checks.** `SameSite=Lax` cookies and Next's own Origin check for Server Actions cover the demo.
- **A full CSP.** It needs per-request nonces, which makes every page dynamic.
- **Streaming body limits.** Vercel already caps request bodies at 4.5 MB; the 64 KB and 256 KB caps only trim what the platform lets through.

## Consequences

Negative / known limitations:
- The client IP comes from `x-forwarded-for` (first entry), then `x-real-ip`, else `"unknown"`. Route handlers have no socket address. On Vercel the platform sets these headers; behind any other setup a client can spoof them to dodge or share limits, and all clients without headers share one bucket.
- Fixed windows allow a burst of up to twice the limit across a window boundary.
- Every login and MCP request costs one extra database write.
- Session ids are still stored as plain values in `Session.id`; whether to hash them is a pending decision (0001).
