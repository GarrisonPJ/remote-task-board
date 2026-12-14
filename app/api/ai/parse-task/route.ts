import { readJson } from "@/lib/read-json";
import { NextRequest } from "next/server";
import { ok, fail } from "@/lib/api-response";
import { requireUser } from "@/lib/auth";
import { parseTaskSchema, taskParseResultSchema } from "@/schemas/ai.schema";
import { parseTask } from "@/lib/ai";

export async function POST(req: NextRequest) {
  try {
    await requireUser();
    const body = await readJson(req);
    const input = parseTaskSchema.parse(body);
    const result = await parseTask(input.text);
    const validated = taskParseResultSchema.parse(result);
    return ok({
      ...validated,
      dueDate: validated.dueDate ? validated.dueDate.slice(0, 10) : validated.dueDate,
    });
  } catch (error) {
    return fail(error);
  }
}
