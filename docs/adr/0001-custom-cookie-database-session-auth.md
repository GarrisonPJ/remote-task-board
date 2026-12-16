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

## Amendment (2026-12-16): session tokens hashed at rest

**What changed.** The `session_id` cookie now holds a random token (`crypto.randomBytes(32)`, base64url). `Session.id` stores only `sha256(token)` as hex. Login and register return the raw token for the cookie. `getCurrentUser` and `logout` hash the cookie value and look up by the hash. The cookie name and options are unchanged, and there is no schema change: `Session.id` is still a plain text primary key. The hash helper is `lib/hash.ts`, shared with API tokens (0008).

**Why.** Before, the cookie value and `Session.id` were the same string, so anyone who could read the `Session` table (a leaked backup, SQL injection elsewhere) could use every live session. Now a database read yields only hashes, which cannot be turned back into cookies. This resolves the first "known limitation" above.

**Why sha256 and not bcrypt.** The token is 256 random bits, so it cannot be brute-forced or looked up in a rainbow table, and a slow hash adds nothing. A fast hash also keeps the lookup a single indexed primary-key read on every authenticated request, which bcrypt would not allow because its salted output cannot be queried by value.

**Consequence.** Existing rows hold raw UUIDs, so they no longer match any cookie hash. They expire and are removed by the existing cleanup (0004). Every user logs in once more after the deploy, which is acceptable because the app is not live.
