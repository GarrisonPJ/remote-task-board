"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import { createTaskAction, updateTaskAction } from "@/actions/task.actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { TaskDTO, TaskPriority, UserDTO } from "@/types/domain";

const UNASSIGNED_VALUE = "__UNASSIGNED__";

type TaskFormProps = {
  projectId: string;
  task?: TaskDTO;
  /** Workspace members offered as assignees; fetched on the server by the page. */
  members: UserDTO[];
  onSuccessAction?: () => void;
};

import { PRIORITY_LABELS } from "@/lib/constants";

export function TaskForm({ projectId, task, members, onSuccessAction }: TaskFormProps) {
  const isEdit = !!task;
  const id = useId();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [title, setTitle] = useState(task?.title ?? "");
  const [description, setDescription] = useState(task?.description ?? "");
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? "MEDIUM");
  const [assigneeId, setAssigneeId] = useState<string>(task?.assignee?.id ?? "");
  const [dueDate, setDueDate] = useState(task?.dueDate?.slice(0, 10) ?? "");

  async function handleSubmit(e: { preventDefault(): void }) {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      const result = isEdit
        ? await updateTaskAction(task.id, {
            title,
            description: description || null,
            priority,
            assigneeId: assigneeId || null,
            dueDate: dueDate || null,
          })
        : await createTaskAction({
            projectId,
            title,
            description: description || undefined,
            priority,
            assigneeId: assigneeId || undefined,
            dueDate: dueDate || undefined,
          });

      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }

      toast.success(isEdit ? "Task updated!" : "Task created!");

      if (!isEdit) {
        setTitle("");
        setDescription("");
        setPriority("MEDIUM");
        setAssigneeId("");
        setDueDate("");
      }

      onSuccessAction?.();
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor={`${id}-title`} className="text-sm font-medium">Title *</label>
        <Input
          id={`${id}-title`}
          required
          placeholder="Enter task title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>

      <div>
        <label htmlFor={`${id}-description`} className="text-sm font-medium">Description</label>
        <textarea
          id={`${id}-description`}
          className="flex min-h-[80px] w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 mt-1 dark:bg-input/30 dark:hover:bg-input/50"
          placeholder="Enter description (optional)"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      {!isEdit && (
        <div>
          <label id={`${id}-priority-label`} className="text-sm font-medium">Priority</label>
          <Select items={PRIORITY_LABELS} value={priority} onValueChange={(v) => setPriority(v as TaskPriority)}>
            <SelectTrigger className="min-w-[130px]" aria-labelledby={`${id}-priority-label`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="LOW">Low</SelectItem>
              <SelectItem value="MEDIUM">Medium</SelectItem>
              <SelectItem value="HIGH">High</SelectItem>
              <SelectItem value="URGENT">Urgent</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {members.length > 0 && (
        <div>
          <label id={`${id}-assignee-label`} className="text-sm font-medium">Assignee</label>
          <Select
            items={{
              [UNASSIGNED_VALUE]: "Unassigned",
              ...Object.fromEntries(members.map((m) => [m.id, m.name])),
            }}
            value={assigneeId || UNASSIGNED_VALUE}
            onValueChange={(v) => setAssigneeId(v === UNASSIGNED_VALUE ? "" : v ?? "")}
          >
            <SelectTrigger className="min-w-[140px]" aria-labelledby={`${id}-assignee-label`}>
              <SelectValue placeholder="Unassigned" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNASSIGNED_VALUE}>Unassigned</SelectItem>
              {members.map((m) => (
                <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div>
        <label htmlFor={`${id}-due-date`} className="text-sm font-medium">Due Date</label>
        <Input
          id={`${id}-due-date`}
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className="accent-primary"
        />
      </div>

      <Button type="submit" disabled={isSubmitting} className="w-full">
        {isSubmitting
          ? (isEdit ? "Updating..." : "Creating...")
          : (isEdit ? "Update Task" : "Create Task")}
      </Button>
    </form>
  );
}
