"use client";

import { useState } from "react";
import { toast } from "sonner";
import { leaveWorkspaceAction } from "@/actions/workspace.actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

type WorkspaceLeaveButtonProps = {
  workspaceId: string;
};

export function WorkspaceLeaveButton({ workspaceId }: WorkspaceLeaveButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);

  async function handleLeave() {
    setIsLeaving(true);
    try {
      // On success the action redirects server-side to /dashboard (no value comes back).
      const result = await leaveWorkspaceAction(workspaceId);
      if (!result.ok) {
        setIsLeaving(false);
        toast.error(result.error.message);
      }
    } catch {
      setIsLeaving(false);
      toast.error("Network error. Please try again.");
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        Leave Workspace
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Leave Workspace</DialogTitle>
          <DialogDescription>
            Are you sure you want to leave this workspace? Tasks assigned to you here will become unassigned, and an owner will need to add you again to rejoin.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-4">
          <Button variant="outline" onClick={() => setIsOpen(false)} disabled={isLeaving}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={handleLeave} disabled={isLeaving}>
            {isLeaving ? "Leaving..." : "Leave Workspace"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
