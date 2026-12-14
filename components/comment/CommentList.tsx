import { formatRelativeTime } from "@/lib/date-utils";
import type { CommentDTO } from "@/types/domain";

type Props = {
  comments: CommentDTO[];
};

/** Presentational comment list; the task page fetches the data on the server. */
export function CommentList({ comments }: Props) {
  if (comments.length === 0) {
    return <p className="text-sm text-muted-foreground">No comments yet.</p>;
  }

  return (
    <div className="space-y-4">
      {comments.map((comment) => (
        <div key={comment.id} className="border-b pb-3 last:border-b-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-sm font-medium">{comment.user.name}</span>
            <span className="text-xs text-muted-foreground">
              {formatRelativeTime(comment.createdAt)}
            </span>
          </div>
          <p className="text-sm text-muted-foreground whitespace-pre-wrap">
            {comment.content}
          </p>
        </div>
      ))}
    </div>
  );
}
