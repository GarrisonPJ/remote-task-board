# Architecture Decision Records

These ADRs document design decisions that are already implemented in this codebase: what problem each one addressed, what was chosen, which alternatives were considered, and what it costs. They are written to be honest about trade-offs and known limitations rather than to sell the design. Each record references concrete files so claims can be checked against the code. Dates are taken from the git history of the relevant change.

| # | Title | Status |
|---|-------|--------|
| [0001](0001-custom-cookie-database-session-auth.md) | Custom cookie + database session auth instead of an auth library | Accepted |
| [0002](0002-membership-scoped-tenant-isolation-and-rbac.md) | Tenant isolation via membership-scoped queries (404 for non-members) and role-based permissions | Accepted |
| [0003](0003-optimistic-concurrency-for-task-status.md) | Optimistic concurrency for task status changes; activity logs are not cascade-deleted | Accepted |
| [0004](0004-expired-session-cleanup-in-auth-mutations.md) | Expired-session cleanup moved from per-request middleware into auth mutations | Accepted |
| [0005](0005-service-layer-as-single-home-of-business-logic.md) | Service layer as the single home of business logic and authorization | Accepted |
| [0006](0006-server-components-reads-server-actions-writes.md) | Server Components for reads, Server Actions for UI writes, REST kept as the public API | Accepted |
| [0007](0007-ai-task-drafting.md) | AI task drafting: streamed structured output, human-in-the-loop, per-user quota | Accepted |
| [0008](0008-mcp-server.md) | Remote MCP server over the service layer with personal access tokens | Accepted |
| [0009](0009-tool-augmented-drafting.md) | Tool-augmented AI drafting: project-scoped read tools, deterministic guards, graded evals | Accepted |
| [0010](0010-auth-hardening-for-a-public-demo.md) | Auth hardening for a public demo: Postgres rate limits, uniform login cost, request size caps | Accepted |
