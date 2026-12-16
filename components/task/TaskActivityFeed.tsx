/**
 * TaskActivityFeed — admin-visible activity feed (presentational).
 *
 * Receives recent activity logs (create, update, status change, delete) from the
 * dashboard Server Component and renders them as a timeline.
 */

import Link from "next/link";
import { formatRelativeTime } from "@/lib/date-utils";
import { STATUS_LABELS } from "@/lib/constants";
import type { ActivityFeedItem } from "@/types/domain";

type Props = {
  items: ActivityFeedItem[];
};

export function TaskActivityFeed({ items }: Props) {
  if (items.length === 0) {
    return (
      <section>
        <h2 className="text-lg font-semibold mb-3">Recent Activity</h2>
        <p className="text-sm text-muted-foreground">No recent activity.</p>
      </section>
    );
  }

  return (
    <section>
      <h2 className="text-lg font-semibold mb-3">Recent Activity</h2>
      <div className="space-y-0">
        {items.map((item, i) => (
          <div key={item.id} className="flex gap-3 text-sm">
            <div className="flex flex-col items-center pt-1.5">
              <div
                className={`w-2 h-2 rounded-full border-2 ${
                  i === 0
                    ? "bg-primary border-primary"
                    : "bg-muted-foreground/20 border-border"
                }`}
              />
              {i < items.length - 1 && <div className="w-px flex-1 bg-border" />}
            </div>
            <div className="pb-4">
              <p className="leading-snug">
                <span className="font-medium">{item.actor.name}</span>{" "}
                {renderAction(item)}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {formatRelativeTime(item.createdAt)}
              </p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function renderAction(item: ActivityFeedItem) {
  const { action, taskId, taskTitle, fromStatus, toStatus } = item;

  switch (action) {
    case "CREATED":
      return (
        <>
          created task{" "}
          <TaskLink taskId={taskId} title={taskTitle} />
        </>
      );
    case "UPDATED":
      return (
        <>
          updated task{" "}
          <TaskLink taskId={taskId} title={taskTitle} />
        </>
      );
    case "DELETED":
      return (
        <>
          deleted task{" "}
          <span className="font-medium">{taskTitle}</span>
        </>
      );
    case "STATUS_CHANGED":
      return (
        <>
          moved task{" "}
          <TaskLink taskId={taskId} title={taskTitle} />{" "}
          {fromStatus ? (
            <>
              from{" "}
              <StatusBadge label={STATUS_LABELS[fromStatus] || fromStatus} variant="secondary" />{" "}
              to{" "}
              <StatusBadge
                label={STATUS_LABELS[toStatus ?? ""] || toStatus || ""}
                variant="primary"
              />
            </>
          ) : (
            <>
              to{" "}
              <StatusBadge
                label={STATUS_LABELS[toStatus ?? ""] || toStatus || ""}
                variant="primary"
              />
            </>
          )}
        </>
      );
    default:
      return (
        <>
          performed {action.toLowerCase()} on task{" "}
          <TaskLink taskId={taskId} title={taskTitle} />
        </>
      );
  }
}

function TaskLink({ taskId, title }: { taskId: string | null; title: string }) {
  // Logs of deleted tasks keep no task reference.
  if (!taskId) return <span className="font-medium">{title}</span>;
  return (
    <Link
      href={`/tasks/${taskId}`}
      className="font-medium hover:underline"
    >
      {title}
    </Link>
  );
}

function StatusBadge({
  label,
  variant,
}: {
  label: string;
  variant: "primary" | "secondary";
}) {
  const baseClass =
    "inline-block px-1.5 py-0.5 text-xs rounded border";
  const variantClass =
    variant === "primary"
      ? "bg-primary/10 text-primary border-primary/20"
      : "bg-secondary text-secondary-foreground border-border";
  return (
    <span className={`${baseClass} ${variantClass}`}>{label}</span>
  );
}
