"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";

const MESSAGES: Record<string, string> = {
  task: "Task deleted!",
  project: "Project deleted!",
  workspace: "Workspace deleted!",
};

/**
 * Delete actions redirect server-side, so the client never receives a success result.
 * The redirect target carries `?deleted=<kind>` (set by the server, never the client);
 * this component reports it once, then strips the param from the URL.
 */
export function DeletedToast() {
  const searchParams = useSearchParams();
  const kind = searchParams.get("deleted");

  useEffect(() => {
    if (!kind || !Object.hasOwn(MESSAGES, kind)) return;
    toast.success(MESSAGES[kind]);
    const url = new URL(window.location.href);
    url.searchParams.delete("deleted");
    window.history.replaceState(window.history.state, "", url);
  }, [kind]);

  return null;
}
