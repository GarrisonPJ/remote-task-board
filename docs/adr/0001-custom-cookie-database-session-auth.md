# 0001. Custom cookie + database session auth instead of an auth library

- Status: Accepted
- Updated: 2026-12-14 — `getUserFromSession` is memoised per request; `requireUser` also serves Server Actions (0006)
- Date: 2026-05-24

## Context

The app needs email/password registration, login, logout and a way for both route handlers and Server Components to identify the current user. Requirements are modest: one credential type, no OAuth, no SSO. The project is also a portfolio piece, so being able to explain every moving part of authentication matters.

## Decision

Implement sessions by hand with a server-side `Session` table and an opaque cookie.

- `services/auth.service.ts` owns `register`, `login`, `logout`, `getCurrentUser`. Passwords are hashed with `bcryptjs` at cost 12. A session is a `crypto.randomUUID()` row with a 7-day `expiresAt`.
- The `Session` model in `prisma/schema.prisma` has `onDelete: Cascade` from `User` and an index on `userId`.
- `lib/cookie-options.ts` defines the cookie: `httpOnly`, `secure` in production, `sameSite: "lax"`, `path: "/"`, 7-day `maxAge`. Route handlers under `app/api/auth/` set it on the response.
- `lib/auth.ts` exposes `getUserFromSession()` (returns `null`, used by the `(app)` layout to redirect; wrapped in React `cache()` so layout and page share one lookup per request) and `requireUser()` (throws `UnauthorizedError`, used by API routes and Server Actions). Both delegate to `getCurrentUser`, so there is a single lookup path.
- Login returns the same `INVALID_CREDENTIALS` 401 for an unknown email and a wrong password.

## Alternatives considered

- **Auth.js / NextAuth, Clerk, Lucia-style libraries.** Less code to own and more features (OAuth, CSRF helpers), but they hide the session flow and add configuration and dependency surface for a feature set this small.
- **Stateless JWT in a cookie.** No database read per request, but sessions cannot be revoked server-side (logout is then only a client-side deletion) without extra state, which defeats the benefit.

## Consequences

Positive:
- Logout and expiry are real: deleting or expiring the row invalidates the session immediately.
- The whole auth flow is a few small files and is easy to review and unit test.
- `httpOnly` keeps the token away from page JavaScript; `sameSite: "lax"` gives baseline CSRF protection for state-changing requests.

Negative / known limitations (not yet addressed):
- The cookie value is the raw session ID, and the `Session.id` column stores that same value. A database read leak therefore yields usable sessions. Hashing the stored identifier is planned.
- There is no login rate limiting or lockout, so password guessing is only slowed by bcrypt cost. Nothing in `package.json` provides rate limiting.
- `bcryptjs` is pure JavaScript. It avoids native build issues on serverless platforms but is slower than native bcrypt/argon2, so a cost of 12 costs noticeable CPU per login on a serverless function.
- Every authenticated request does one `Session` lookup joined to `User` (deduplicated within a request by `cache()`).
- Registration reveals whether an email is taken (`EMAIL_TAKEN`, 409).
- No session rotation or "log out everywhere" feature exists.
- No CSRF token beyond `sameSite: "lax"`.
