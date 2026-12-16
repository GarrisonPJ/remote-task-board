"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { createWorkspaceAction } from "@/actions/workspace.actions";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export function CreateWorkspaceDialog({ variant = "sidebar" }: { variant?: "sidebar" | "inline" }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const result = await createWorkspaceAction({ name });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success("Workspace created!");
      setOpen(false);
      setName("");
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <button className={variant === "sidebar"
            ? "flex items-center gap-3 w-full py-2 rounded-lg text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-all duration-150 active:scale-95"
            : "inline-flex items-center justify-center rounded-lg border bg-primary text-primary-foreground text-sm font-medium h-9 px-4 gap-2 hover:bg-primary/80 transition-all duration-150 active:scale-95 cursor-pointer"}
          />
        }
      >
        <Plus className="h-4 w-4" />
        New Workspace
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create Workspace</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            aria-label="Workspace name"
            placeholder="Workspace name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Button type="submit" disabled={isSubmitting} className="w-full">
            {isSubmitting ? <><Spinner className="h-4 w-4" /> Creating...</> : "Create"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
