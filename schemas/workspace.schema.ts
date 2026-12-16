import { z } from "zod";
import { emailSchema } from "./common.schema";

export const createWorkspaceSchema = z.object({
  name: z.string().min(1).max(80),
});

export const updateWorkspaceSchema = z.object({
  name: z.string().min(1).max(80),
});

export const addWorkspaceMemberSchema = z.object({
  email: emailSchema,
  role: z.enum(["MEMBER", "VIEWER"]).default("MEMBER"),
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(["OWNER", "MEMBER", "VIEWER"]),
});

export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;
export type AddWorkspaceMemberInput = z.infer<typeof addWorkspaceMemberSchema>;
