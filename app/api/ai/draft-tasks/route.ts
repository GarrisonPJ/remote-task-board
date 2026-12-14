import { createTextStreamResponse } from "ai";
import { NextRequest } from "next/server";
import { fail } from "@/lib/api-response";
import { requireUser } from "@/lib/auth";
import { readJson } from "@/lib/read-json";
import { draftTasksInputSchema } from "@/schemas/ai.schema";
import { startTaskDraft } from "@/services/ai.service";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    const user = await requireUser();
    const input = draftTasksInputSchema.parse(await readJson(request));
    const stream = await startTaskDraft({ ...input, userId: user.id, abortSignal: request.signal });
    return createTextStreamResponse({ stream, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}
