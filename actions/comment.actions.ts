"use server";

import type { z } from "zod";
import { requireUser } from "@/lib/auth";
import { runAction, type ActionResult } from "@/lib/action-result";
import { revalidateApp } from "@/lib/revalidate-app";
import { idSchema } from "@/schemas/common.schema";
import { createCommentSchema } from "@/schemas/comment.schema";
import { createComment } from "@/services/comment.service";
import type { CommentDTO } from "@/types/domain";

export async function createCommentAction(
  taskId: string,
  input: z.input<typeof createCommentSchema>
): Promise<ActionResult<CommentDTO>> {
  return runAction(async () => {
    const user = await requireUser();
    const id = idSchema.parse(taskId);
    const parsed = createCommentSchema.parse(input);
    const comment = await createComment(id, parsed.content, user.id);
    revalidateApp();
    return comment;
  });
}
