"use server";

import type { z } from "zod";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { runAction, type ActionResult } from "@/lib/action-result";
import { revalidateApp } from "@/lib/revalidate-app";
import { idSchema } from "@/schemas/common.schema";
import {
  createWorkspaceSchema,
  addWorkspaceMemberSchema,
  updateMemberRoleSchema,
} from "@/schemas/workspace.schema";
import {
  createWorkspace,
  deleteWorkspace,
  addMember,
  removeMember,
  leaveWorkspace,
  updateMemberRole,
} from "@/services/workspace.service";
import type { WorkspaceDTO } from "@/types/domain";

export async function createWorkspaceAction(
  input: z.input<typeof createWorkspaceSchema>
): Promise<ActionResult<WorkspaceDTO>> {
  return runAction(async () => {
    const user = await requireUser();
    const parsed = createWorkspaceSchema.parse(input);
    const workspace = await createWorkspace(parsed, user.id);
    revalidateApp();
    return workspace;
  });
}

export async function deleteWorkspaceAction(
  workspaceId: string
): Promise<ActionResult<null>> {
  // Redirect target is fixed server-side; redirect() must stay outside runAction.
  const result = await runAction(async () => {
    const user = await requireUser();
    const id = idSchema.parse(workspaceId);
    await deleteWorkspace(id, user.id);
    return null;
  });
  if (!result.ok) return result;
  revalidateApp();
  redirect("/dashboard?deleted=workspace");
}

export async function addMemberAction(
  workspaceId: string,
  input: z.input<typeof addWorkspaceMemberSchema>
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    const id = idSchema.parse(workspaceId);
    const parsed = addWorkspaceMemberSchema.parse(input);
    await addMember(id, parsed, user.id);
    revalidateApp();
    return null;
  });
}

export async function removeMemberAction(
  workspaceId: string,
  memberId: string
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    const wsId = idSchema.parse(workspaceId);
    const mId = idSchema.parse(memberId);
    await removeMember(wsId, mId, user.id);
    revalidateApp();
    return null;
  });
}

export async function updateMemberRoleAction(
  workspaceId: string,
  memberId: string,
  input: z.input<typeof updateMemberRoleSchema>
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    const wsId = idSchema.parse(workspaceId);
    const mId = idSchema.parse(memberId);
    const parsed = updateMemberRoleSchema.parse(input);
    await updateMemberRole(wsId, mId, parsed.role, user.id);
    revalidateApp();
    return null;
  });
}

export async function leaveWorkspaceAction(
  workspaceId: string
): Promise<ActionResult<null>> {
  // Redirect target is fixed server-side; redirect() must stay outside runAction.
  const result = await runAction(async () => {
    const user = await requireUser();
    const id = idSchema.parse(workspaceId);
    await leaveWorkspace(id, user.id);
    return null;
  });
  if (!result.ok) return result;
  revalidateApp();
  redirect("/dashboard");
}
