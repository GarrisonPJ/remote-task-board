"use server";

import type { z } from "zod";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { runAction, type ActionResult } from "@/lib/action-result";
import { revalidateApp } from "@/lib/revalidate-app";
import { idSchema } from "@/schemas/common.schema";
import { createProjectSchema } from "@/schemas/project.schema";
import { createProject, deleteProject, getProjectById } from "@/services/project.service";
import type { ProjectDTO } from "@/types/domain";

export async function createProjectAction(
  input: z.input<typeof createProjectSchema>
): Promise<ActionResult<ProjectDTO>> {
  return runAction(async () => {
    const user = await requireUser();
    const parsed = createProjectSchema.parse(input);
    const project = await createProject(parsed, user.id);
    revalidateApp();
    return project;
  });
}

export async function deleteProjectAction(
  projectId: string
): Promise<ActionResult<null>> {
  // Redirect target is computed server-side; redirect() must stay outside runAction.
  const result = await runAction(async () => {
    const user = await requireUser();
    const id = idSchema.parse(projectId);
    const { project } = await getProjectById(id, user.id);
    await deleteProject(id, user.id);
    return `/workspaces/${project.workspaceId}?deleted=project`;
  });
  if (!result.ok) return result;
  revalidateApp();
  redirect(result.data);
}
