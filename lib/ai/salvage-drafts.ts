import { draftTasksResponseSchema, type DraftResponseItem } from "@/schemas/ai.schema";

const itemSchema = draftTasksResponseSchema.shape.tasks.element;

/**
 * Valid draft items out of a partially streamed `tasks` array. While the stream is still open or ended without a
 * clean close, the last item may be cut off yet still parse (itemSchema has defaults, so {title:"Fix lo"} is
 * valid), so only the items before it count as complete.
 */
export function salvageDrafts(items: unknown[] | undefined, streamEndedCleanly: boolean): DraftResponseItem[] {
  const complete = streamEndedCleanly ? (items ?? []) : (items ?? []).slice(0, -1);
  return complete.flatMap((raw) => {
    const parsed = itemSchema.safeParse(raw);
    return parsed.success ? [parsed.data] : [];
  });
}
