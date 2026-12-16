import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { createWorld } from "./helpers/factories";
import { MOCK_BAD_OUTPUT_MARKER } from "@/lib/ai/mock-model";
import { draftTasksResponseSchema } from "@/schemas/ai.schema";

let currentUserId = "";
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: currentUserId }),
}));

import { POST } from "@/app/api/ai/draft-tasks/route";

describe("POST /api/ai/draft-tasks when the model fails after streaming started", () => {
  beforeEach(() => vi.stubEnv("AI_PROVIDER", "mock"));
  afterEach(() => vi.unstubAllEnvs());

  it("answers 200 and closes the JSON with a terminal error, keeping the tasks streamed so far", async () => {
    const w = await createWorld();
    currentUserId = w.member.id;
    const res = await POST(
      new NextRequest("http://localhost/api/ai/draft-tasks", {
        method: "POST",
        body: JSON.stringify({ projectId: w.project.id, text: `draft it ${MOCK_BAD_OUTPUT_MARKER}` }),
        headers: { "content-type": "application/json" },
      })
    );
    expect(res.status).toBe(200);
    const body = draftTasksResponseSchema.parse(JSON.parse(await res.text()));
    expect(body.tasks.map((t) => t.title)).toEqual(["Valid task"]);
    expect(body.error).toMatchObject({ code: "AI_BAD_OUTPUT" });
  });
});
