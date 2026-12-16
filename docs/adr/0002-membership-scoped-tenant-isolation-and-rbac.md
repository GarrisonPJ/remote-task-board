# 0002. Tenant isolation via membership-scoped queries and role-based permissions

- Status: Accepted
- Updated: 2026-12-14 — activity feed now goes through `services/activity.service.ts` instead of querying Prisma in the route
- Date: 2026-05-26
- Verified by: [integration-tests/tenant-isolation.test.ts](../../integration-tests/tenant-isolation.test.ts) and [integration-tests/rbac.test.ts](../../integration-tests/rbac.test.ts) — membership-scoped access and role checks run against real PostgreSQL

## Context

Data is organised as workspaces, projects and tasks (plus comments and activity). Users belong to workspaces through `WorkspaceMember` with a role of `OWNER`, `MEMBER` or `VIEWER`. Two problems follow: a user must never read or write another workspace's data, and within a workspace, actions must depend on role. Identifiers are `cuid`s, so a guess is unlikely but an identifier leaked in a URL or log must still not grant access.

## Decision

**Isolation.** Every service function that touches tenant data resolves the actor's membership as part of the lookup, and treats "no membership" exactly like "does not exist" by throwing `NotFoundError` (HTTP 404), never `ForbiddenError` (403).

- Task, project and comment lookups include `project -> workspace -> members` filtered by `userId: actorId` (see `getTaskWithPermission` in `services/task.service.ts`, `getMembership` in `services/project.service.ts`, `services/comment.service.ts`). An empty `members` array means 404.
- List and stats queries start from `WorkspaceMember` (`listMyWorkspaces`, `getTaskStats`).
- 404 instead of 403 avoids confirming that a resource exists in someone else's workspace.
- Assignees are validated to be members of the project's workspace (`validateAssigneeInWorkspace`), preventing cross-workspace assignment.

**Roles.** Task and comment permissions are pure functions in `lib/constants.ts` (`canCreateTask`, `canUpdateTask`, `canUpdateTaskPriority`, `canDeleteTask`, `canUpdateTaskStatus`, `canCreateComment`) taking the role and, where needed, creator or assignee. Role failures after membership is established throw `ForbiddenError` (403). Examples: VIEWER is read-only; MEMBER can delete only own tasks and change status only on tasks assigned to them; only OWNER can change priority.

**Tests.** Playwright specs guard the behaviour end to end: `tests/isolation.spec.ts` (user B cannot see A's workspace; unauthenticated gets 401), `tests/api-security.spec.ts` (non-member gets 404 on a workspace and its projects; member cannot delete another's task; validation errors), `tests/permission.spec.ts` (viewer cannot create, member cannot delete others' tasks, owner can). Unit tests in `unit-tests/authorization.test.ts` cover the permission functions.

## Alternatives considered

- **Return 403 for non-members.** Simpler to reason about, but leaks resource existence.
- **Postgres row-level security.** Enforces isolation in the database, but needs per-request session variables, which fit poorly with Prisma's pooled connections and add operational complexity.
- **Central middleware check.** Resource-to-workspace resolution differs per route, so the check is done where the resource is loaded.

## Consequences

Positive:
- Isolation is part of the query, so forgetting a separate check cannot expose data on the covered paths.
- Permission rules are small, testable pure functions.

Negative / known limitations:
- Isolation is a convention enforced by code review and tests, not by the database; a new query that skips the membership join would leak. The same join is repeated in several services.
- Permission helpers are not fully centralised: project and workspace helpers (`canCreateProject`, `canManageWorkspace`, ...) are private to their service files rather than in `lib/constants.ts`.
- The activity feed (`listRecentActivity` in `services/activity.service.ts`, used by the dashboard and `GET /api/activity`) filters via the task relation, so activity rows whose `taskId` was set to null (for example task deletions, see 0003) do not appear in that feed.
- In `updateTask`, the priority permission check runs inside the transaction after the update statement; a failing check rolls the transaction back, but the ordering is unusual.
- Assignee membership is validated before the task write, without a lock. Assigning a task to a member at the very instant that member is removed can leave the task assigned to a former member. The window is milliseconds and an OWNER can reassign the task; accepted for this project.
