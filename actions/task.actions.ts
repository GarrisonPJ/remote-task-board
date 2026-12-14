"use server";

import type { z } from "zod";
import { requireUser } from "@/lib/auth";
import { runAction, type ActionResult } from "@/lib/action-result";
import { revalidateApp } from "@/lib/revalidate-app";
import { idSchema } from "@/schemas/common.schema";
import {
  createTaskSchema,
  updateTaskSchema,
  updateTaskStatusSchema,
  updateTaskPrioritySchema,
} from "@/schemas/task.schema";
import {
  createTask,
  updateTask,
  updateTaskStatus,
  deleteTask,
} from "@/services/task.service";
import type { TaskDTO } from "@/types/domain";

// Every action: authenticate -> validate ALL arguments -> call the service
// (which enforces membership/roles) -> revalidate. The actor always comes from
// the session, never from client-supplied arguments.

export async function createTaskAction(
  input: z.input<typeof createTaskSchema>
): Promise<ActionResult<TaskDTO>> {
  return runAction(async () => {
    const user = await requireUser();
    const parsed = createTaskSchema.parse(input);
    const task = await createTask(parsed, user.id);
    revalidateApp();
    return task;
  });
}

export async function updateTaskAction(
  taskId: string,
  input: z.input<typeof updateTaskSchema>
): Promise<ActionResult<TaskDTO>> {
  return runAction(async () => {
    const user = await requireUser();
    const id = idSchema.parse(taskId);
    const parsed = updateTaskSchema.parse(input);
    const task = await updateTask(id, parsed, user.id);
    revalidateApp();
    return task;
  });
}

export async function updateTaskStatusAction(
  taskId: string,
  input: z.input<typeof updateTaskStatusSchema>
): Promise<ActionResult<TaskDTO>> {
  return runAction(async () => {
    const user = await requireUser();
    const id = idSchema.parse(taskId);
    const parsed = updateTaskStatusSchema.parse(input);
    const task = await updateTaskStatus(id, parsed, user.id);
    revalidateApp();
    return task;
  });
}

export async function updateTaskPriorityAction(
  taskId: string,
  input: z.input<typeof updateTaskPrioritySchema>
): Promise<ActionResult<TaskDTO>> {
  return runAction(async () => {
    const user = await requireUser();
    const id = idSchema.parse(taskId);
    const parsed = updateTaskPrioritySchema.parse(input);
    const task = await updateTask(id, parsed, user.id);
    revalidateApp();
    return task;
  });
}

export async function deleteTaskAction(
  taskId: string
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    const id = idSchema.parse(taskId);
    await deleteTask(id, user.id);
    revalidateApp();
    return null;
  });
}
