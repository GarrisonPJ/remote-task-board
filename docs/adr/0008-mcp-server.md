# 0008. Remote MCP server with personal access tokens

- Status: Accepted
- Date: 2026-12-14
- Verified by: [`integration-tests/api-token.test.ts`](../../integration-tests/api-token.test.ts), [`integration-tests/mcp-tools.test.ts`](../../integration-tests/mcp-tools.test.ts), [`integration-tests/mcp-route.test.ts`](../../integration-tests/mcp-route.test.ts), [`tests/api-tokens.spec.ts`](../../tests/api-tokens.spec.ts)

## Context

The goal is to make the app usable by AI agents and clients such as Claude Code through the Model Context Protocol (MCP), without weakening the guarantees of [ADR 0002](0002-membership-scoped-tenant-isolation-and-rbac.md) (membership-scoped isolation, roles) and [ADR 0005](0005-service-layer-as-single-home-of-business-logic.md) (business rules and authorization live in `services/`). The existing authentication is a browser session cookie ([ADR 0001](0001-custom-cookie-database-session-auth.md)), which is not suitable for a non-browser client and would give an MCP endpoint ambient browser authority.

## Decision

- **T1 Endpoint inside the app.** `app/api/mcp/route.ts` serves MCP over Streamable HTTP with the official `@modelcontextprotocol/sdk` and its web-standard transport. It is stateless: a fresh server and transport per request, no session ids, JSON responses. `GET` and `DELETE` return 405.
- **T2 Personal access tokens (PATs).** Format `rtb_` + base64url of 32 random bytes. Only the SHA-256 hash (unique index) and a display prefix are stored; the plaintext is shown once at creation. Access is `READ_ONLY` (default) or `READ_WRITE`. Expiry is mandatory (7, 30, 90 or 365 days). Tokens can be revoked, `lastUsedAt` is written at most once per minute, and a user may hold at most 10 active tokens. Tokens are managed at `/settings/tokens`.
- **T3 Trust boundary.** `/api/mcp` accepts only `Authorization: Bearer rtb_...`; session cookies play no role there, so there is no ambient authority or CSRF surface, and PATs are not accepted by any other route. Missing, invalid, revoked or expired tokens and deleted users all get `401` with `WWW-Authenticate: Bearer realm="remote-task-board"`. A present `Origin` header that differs from the app's origin gets `403` (DNS-rebinding guidance of the MCP spec). Effective permission is token access intersected with the user's workspace role: a `READ_WRITE` token of a VIEWER still cannot write, and a non-member gets NOT_FOUND. Errors other than `UnauthorizedError` during authentication are not mapped to 401; they surface as server errors.
- **T4 Tools.** Inputs are validated with zod; tools declare an output schema, `structuredContent` and annotations. Write tools are not registered for `READ_ONLY` tokens (and are re-checked anyway). There are no delete tools. Page sizes are at most 50. DTOs are minimal (ids, names and task fields; no password hashes, tokens or other users' emails). The server sends a short `instructions` primer (workspaces, projects, tasks, statuses, priorities).

| Tool | Kind | Description |
|---|---|---|
| `list_workspaces` | read | Workspaces you belong to, with your role |
| `list_projects` | read | Projects of a workspace |
| `list_tasks` | read | Tasks of a project with optional filters and paging |
| `get_task` | read | One task plus its most recent comments (up to 20) |
| `list_recent_activity` | read | Recent task events of a workspace (workspace OWNER only) |
| `create_task` | write | Create a task in a project |
| `update_task` | write | Update task fields (not status) |
| `change_task_status` | write | Move a task along allowed transitions; optional `expectedStatus` yields `CONFLICT` with the current status |
| `add_comment` | write | Comment on a task |

- **T5 Errors.** An `AppError` becomes a tool result with `isError: true` and text `CODE: message`. Unknown errors become `INTERNAL_ERROR: Unexpected error.` and are logged server-side; no stack or SQL is returned. Invalid arguments are rejected by SDK validation.
- **T6 Reuse.** Every tool calls the existing services with the token's user id; there is no Prisma access in `lib/mcp` or the route. Small service additions were made where a read was missing (optional `expectedStatus` on `updateTaskStatus`, optional `limit` on `listComments`, `listWorkspaceActivity`).

## Alternatives considered

- **Local stdio server.** It would need database credentials on the client machine and would bypass the app's authorization boundary.
- **OAuth 2.1 per the MCP authorization spec.** The right choice for public multi-tenant servers and third-party clients, but it needs an authorization server and dynamic client registration. PATs were chosen for this scope; OAuth is the upgrade path.
- **Session-cookie authentication.** Ambient browser authority and CSRF exposure.
- **`mcp-handler` adapter.** Unnecessary, since the SDK ships a web-standard transport.
- **Delete tools.** Rejected: destructive actions stay behind human confirmation in the UI.

## Consequences

Positive:
- Authorization is the same code path as the UI and REST API, so isolation and roles apply unchanged.
- A leaked token is limited by read-only default, mandatory expiry, revocation and the user's own role; only a hash is stored.
- Stateless handling needs no session storage and works with several instances.

Negative / known limitations:
- The Origin check compares with the request URL's origin; behind a proxy that rewrites the host, configure a public origin.
- There is no per-token rate limit on MCP calls yet.
- Actions made through MCP are attributed to the token's user in `ActivityLog` but are not marked as coming from MCP.
- A leaked token acts as its user until revoked or expired (mitigated by hashing, mandatory expiry, read-only default, revocation and `lastUsedAt`).
