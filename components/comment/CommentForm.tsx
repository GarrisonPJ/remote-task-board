"use client";

import { useState } from "react";
import { toast } from "sonner";
import { createCommentAction } from "@/actions/comment.actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

type Props = {
  taskId: string;
};

export function CommentForm({ taskId }: Props) {
  const [content, setContent] = useState("");
  const [isPending, setIsPending] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const text = content.trim();
    if (!text) return;

    setIsPending(true);
    try {
      const result = await createCommentAction(taskId, { content: text });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      setContent("");
      toast.success("Comment posted");
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setIsPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex gap-2">
      <Input
        aria-label="Comment"
        placeholder="Write a comment..."
        value={content}
        onChange={(e) => setContent(e.target.value)}
        disabled={isPending}
        className="flex-1"
      />
      <Button type="submit" size="sm" disabled={!content.trim() || isPending}>
        {isPending ? <><Spinner className="h-3.5 w-3.5" /> Posting...</> : "Post"}
      </Button>
    </form>
  );
}
