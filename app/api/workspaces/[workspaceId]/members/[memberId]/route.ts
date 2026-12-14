import { readJson } from "@/lib/read-json";
import { NextRequest } from "next/server";
import { ok, fail } from "@/lib/api-response";
import { requireUser } from "@/lib/auth";
import { removeMember, updateMemberRole } from "@/services/workspace.service";
import { updateMemberRoleSchema } from "@/schemas/workspace.schema";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ workspaceId: string; memberId: string }> }
) {
  try {
    const user = await requireUser();
    const { workspaceId, memberId } = await params;
    const { role } = updateMemberRoleSchema.parse(await readJson(req));
    await updateMemberRole(workspaceId, memberId, role, user.id);
    return ok(null);
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ workspaceId: string; memberId: string }> }
) {
  try {
    const user = await requireUser();
    const { workspaceId, memberId } = await params;
    await removeMember(workspaceId, memberId, user.id);
    return ok(null);
  } catch (error) {
    return fail(error);
  }
}
