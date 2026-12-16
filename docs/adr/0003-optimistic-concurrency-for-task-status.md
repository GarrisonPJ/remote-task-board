# 0003. Optimistic concurrency for task status changes; activity logs are not cascade-deleted

- Status: Accepted
- Updated: 2026-12-14 — conflict contract is shared by REST and Server Actions; activity feed reference points to the service
- Date: 2026-05-31
- Verified by: [integration-tests/task-concurrency.test.ts](../../integration-tests/task-concurrency.test.ts) — deterministic race: exactly one writer wins, the loser gets 409, one ActivityLog row

## Context

Task status follows a state machine (`VALID_TRANSITIONS` in `lib/constants.ts`) and every change writes an `ActivityLog` row. `updateTaskStatus` in `services/task.service.ts` first reads the task, validates the transition and permission against that read, then writes. Between the read and the write another request can change the status, so the validated transition may no longer be legal (a time-of-check/time-of-use race), and the audit log would record a wrong `fromStatus`. Separately, the original schema made `ActivityLog.taskId` required with `onDelete: Cascade`, so deleting a task deleted its audit trail.

## Decision

Commit `5e0c78b` made two changes.

1. **Conditional update.** The write is `task.update({ where: { id: taskId, status: ctx.task.status }, ... })`, i.e. it only succeeds if the status is still the one that was read and validated. It runs in a single `prisma.$transaction([...])` together with the `activityLog.create` that records `fromStatus` and `toStatus`, so the status change and its audit row commit or roll back together. If the conditional update matches no row, Prisma throws and the transaction is aborted, so no log row is written for a change that did not happen.
2. **Logs outlive tasks.** `ActivityLog.taskId` became nullable with `onDelete: SetNull`, and a nullable `projectId` was added with `onDelete: Cascade` (migration `prisma/migrations/20260531120000_fix_ghost_bug`). `deleteTask` writes a `DELETED` log with `taskId: null` and the title in `details`, then deletes the task. Logs now disappear only when their project is deleted. The activity feeds (`services/activity.service.ts`) filter through `ActivityLog.project` rather than `task`, so every event of a deleted task (including its earlier `CREATED`, `STATUS_CHANGED` and `UPDATED` rows, whose `taskId` became null) stays visible; migration `20261216090000_activity_log_project_backfill` backfilled `projectId` on older rows.

**Contract:** a lost race is reported to the client as HTTP 409 Conflict (`CONFLICT`, "Task status was changed by someone else. Refresh and try again."), so the client can refetch and retry. The 409 is rendered identically by REST (`fail()`) and Server Actions (`runAction`), both via `mapError` (0006). `updateTaskStatus` catches the Prisma `P2025` (record not found) raised by the conditional update and throws a `ConflictError` (`lib/errors.ts`); `mapError` in `lib/error-mapping.ts` renders it as 409. A generic `P2025` from anywhere else maps to 404.

## Alternatives considered

- **Pessimistic locking (`SELECT ... FOR UPDATE`).** Correct, but Prisma needs raw SQL for it and it holds row locks; contention here is low.
- **Version column.** More general (covers all fields) but needs a schema change and plumbing; the status itself already acts as the version for this one operation.
- **Serializable transactions.** Heavier and needs retry handling.
- **Keep cascade deletion of logs.** Rejected because it silently erases the audit trail.

## Consequences

Positive:
- No lost update on status and no misleading `fromStatus`; no extra column or lock.
- Status change and audit entry are atomic.
- Audit history survives task deletion.

Negative / known limitations:
- Clients must handle 409 on status changes by refetching; the conflict is detected only for status, and the user sees an error rather than an automatic retry.
- The protection covers only status changes; `updateTask` (title, description, assignee, priority) is last-write-wins.
- Logs of a deleted task have `taskId` null and keep a `projectId` only, so consumers must filter by `projectId`, not through the task relation. The feeds show the title from `details` for `DELETED` rows; other orphaned rows show "Unknown task".
- Legacy rows with neither `taskId` nor `projectId` cannot be attributed to a workspace and never appear in a feed.
- Authorization uses the pre-write read, so a role or assignee change in the same window is not re-checked.

## Amendment (2026-12-16): `expectedStatus` on every entry point

The guard is no longer MCP-only. The REST status endpoint (`/api/tasks/[taskId]/status`) and the status server action accept an optional `expectedStatus`, and the web UI always sends the last server-confirmed status rather than the optimistic one. A mismatch returns 409 `CONFLICT` naming the current status; the UI shows that message and refreshes. The field stays optional so existing REST clients keep working, but a client that omits it gets no protection against lost updates.
