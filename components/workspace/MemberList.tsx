"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  addMemberAction,
  removeMemberAction,
  updateMemberRoleAction,
} from "@/actions/workspace.actions";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ROLE_LABELS } from "@/lib/constants";
import type { WorkspaceMemberDTO, WorkspaceRole } from "@/types/domain";

const ADD_ROLE_ITEMS = { MEMBER: ROLE_LABELS.MEMBER, VIEWER: ROLE_LABELS.VIEWER };

type Props = {
  workspaceId: string;
  currentUserRole: WorkspaceRole;
  members: WorkspaceMemberDTO[];
};

export function MemberList({ workspaceId, currentUserRole, members }: Props) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<WorkspaceRole>("MEMBER");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleAddMember(e: { preventDefault: () => void }) {
    e.preventDefault();
    setIsSubmitting(true);
    const result = await addMemberAction(workspaceId, {
      email,
      role: role === "VIEWER" ? "VIEWER" : "MEMBER",
    });
    setIsSubmitting(false);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success("Member added!");
    setEmail("");
    setRole("MEMBER");
  }

  async function handleRemoveMember(memberId: string) {
    if (!window.confirm("Are you sure you want to remove this member?")) return;
    const result = await removeMemberAction(workspaceId, memberId);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success("Member removed");
  }

  async function handleUpdateRole(memberId: string, newRole: WorkspaceRole) {
    const result = await updateMemberRoleAction(workspaceId, memberId, { role: newRole });
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success("Role updated");
  }

  const isOwner = currentUserRole === "OWNER";

  return (
    <div className="space-y-4">
      {isOwner && (
        <form onSubmit={handleAddMember} className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[200px]">
            <Input
              placeholder="Email address"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-9"
              required
            />
          </div>
          <Select
            items={ADD_ROLE_ITEMS}
            value={role}
            onValueChange={(v) => v && setRole(v as WorkspaceRole)}
          >
            <SelectTrigger className="w-[130px] h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="MEMBER">Member</SelectItem>
              <SelectItem value="VIEWER">Viewer</SelectItem>
            </SelectContent>
          </Select>
          <Button type="submit" className="h-9" disabled={isSubmitting}>
            {isSubmitting ? "Adding..." : "Add"}
          </Button>
        </form>
      )}

      {members.length === 0 ? (
        <p className="text-sm text-muted-foreground">No members yet.</p>
      ) : (
        <ul className="divide-y">
          {members.map((m) => (
            <li
              key={m.id}
              className="flex items-center justify-between py-3"
            >
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{m.user.name}</p>
                <p className="text-sm text-muted-foreground truncate">
                  {m.user.email}
                </p>
              </div>
              <div className="flex items-center gap-2 ml-4">
                {isOwner ? (
                  <Select
                    items={ROLE_LABELS}
                    value={m.role}
                    onValueChange={(v) => handleUpdateRole(m.id, v as WorkspaceRole)}
                  >
                    <SelectTrigger className="h-8 w-[110px] text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="OWNER">Owner</SelectItem>
                      <SelectItem value="MEMBER">Member</SelectItem>
                      <SelectItem value="VIEWER">Viewer</SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <Badge variant="secondary">
                    {ROLE_LABELS[m.role] ?? m.role}
                  </Badge>
                )}
                {isOwner && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleRemoveMember(m.id)}
                  >
                    Remove
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
