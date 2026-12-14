"use client";

import { useOptimistic, useTransition } from "react";
import { toast } from "sonner";
import { updateTaskPriorityAction } from "@/actions/task.actions";
import { Button } from "@/components/ui/button";
import { canUpdateTaskPriority } from "@/lib/constants";
import type { WorkspaceRole } from "@/lib/constants";
import type { TaskPriority } from "@/types/domain";

const PRIORITIES: TaskPriority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];

type Props = {
  taskId: string;
  currentPriority: string;
  userRole: WorkspaceRole;
};

export function TaskPriorityControl({ taskId, currentPriority, userRole }: Props) {
  const [isPending, startTransition] = useTransition();
  const [priority, setOptimisticPriority] = useOptimistic(currentPriority);

  if (!canUpdateTaskPriority(userRole)) return null;

  function handleChange(newPriority: TaskPriority) {
    startTransition(async () => {
      setOptimisticPriority(newPriority);
      const result = await updateTaskPriorityAction(taskId, { priority: newPriority });
      if (result.ok) {
        toast.success("Priority updated");
      } else {
        toast.error(result.error.message);
      }
    });
  }

  return (
    <div className="flex flex-wrap gap-2 items-center">
      <span className="text-sm text-muted-foreground">
        Move to:
      </span>
      {PRIORITIES.map((p) => {
        if (p === priority) return null;
        return (
          <Button
            key={p}
            variant={p === "URGENT" ? "destructive" : "outline"}
            size="sm"
            disabled={isPending}
            onClick={() => handleChange(p)}
          >
            {p}
          </Button>
        );
      })}
    </div>
  );
}
