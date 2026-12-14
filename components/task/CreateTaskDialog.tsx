"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { TaskForm } from "@/components/task/TaskForm";
import type { UserDTO } from "@/types/domain";

type Props = {
  projectId: string;
  members: UserDTO[];
};

export function CreateTaskDialog({ projectId, members }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        + New Task
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create Task</DialogTitle>
        </DialogHeader>
        <TaskForm projectId={projectId} members={members} onSuccessAction={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
