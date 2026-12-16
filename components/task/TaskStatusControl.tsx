"use client";

import { useOptimistic, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { updateTaskStatusAction } from "@/actions/task.actions";
import { Button } from "@/components/ui/button";
import { VALID_TRANSITIONS, canUpdateTaskStatus, STATUS_LABELS } from "@/lib/constants";
import type { WorkspaceRole, TaskStatus } from "@/lib/constants";

type Props = {
  taskId: string;
  currentStatus: string;
  userId: string;
  assigneeId: string | null;
  userRole: WorkspaceRole;
};

export function TaskStatusControl({ taskId, currentStatus, userId, assigneeId, userRole }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  // Shows the requested status immediately; reverts automatically if the action fails
  // (or settles on the server value once the revalidated page arrives).
  const [status, setOptimisticStatus] = useOptimistic(currentStatus);

  if (!canUpdateTaskStatus(userRole, assigneeId, userId)) return null;

  const targets = VALID_TRANSITIONS[status as TaskStatus];
  if (!targets || targets.length === 0) return null;

  function handleChange(newStatus: TaskStatus) {
    startTransition(async () => {
      setOptimisticStatus(newStatus);
      const result = await updateTaskStatusAction(taskId, {
        status: newStatus,
        // Last server-confirmed status (not the optimistic one): a stale page gets a 409.
        expectedStatus: currentStatus as TaskStatus,
      });
      if (!result.ok) {
        // e.g. 409 when someone else changed the status first: show the server's
        // message and re-fetch so the page reflects the real current status.
        toast.error(result.error.message);
        router.refresh();
      }
    });
  }

  return (
    <div className="flex flex-wrap gap-2 items-center">
      <span className="text-sm text-muted-foreground">
        Move to:
      </span>
      {targets.map((target) => (
        <Button
          key={target}
          variant={target === "CANCELED" ? "destructive" : "default"}
          size="sm"
          disabled={isPending}
          onClick={() => handleChange(target)}
        >
          {STATUS_LABELS[target]}
        </Button>
      ))}
    </div>
  );
}
