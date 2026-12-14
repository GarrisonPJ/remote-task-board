import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { createWorld } from "./helpers/factories";

let currentUserId = "";
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: currentUserId }),
}));

// env.DEEPSEEK_API_KEY is captured at import time; force "no key" so the not-configured path is deterministic.
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, env: { ...actual.env, DEEPSEEK_API_KEY: "" } };
});

import { POST } from "@/app/api/ai/draft-tasks/route";

type World = Awaited<ReturnType<typeof createWorld>>;

const call = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/ai/draft-tasks", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    })
  );

describe("POST /api/ai/draft-tasks", () => {
  let w: World;
  beforeEach(async () => {
    w = await createWorld();
    currentUserId = w.member.id;
  });
  afterEach(() => vi.unstubAllEnvs());

  it("503 AI_NOT_CONFIGURED JSON when neither key nor mock provider is set", async () => {
    vi.stubEnv("AI_PROVIDER", "");
    const res = await call({ projectId: w.project.id, text: "do things" });
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("AI_NOT_CONFIGURED");
  });

  it("streams chunked text with the mock provider", async () => {
    vi.stubEnv("AI_PROVIDER", "mock");
    const res = await call({ projectId: w.project.id, text: "first task\nsecond task urgent", timeZone: "Asia/Tokyo" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const chunks: string[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(decoder.decode(value));
    }
    expect(chunks.length).toBeGreaterThan(1);
    const parsed = JSON.parse(chunks.join(""));
    expect(parsed.tasks.map((t: { title: string }) => t.title)).toEqual(["first task", "second task urgent"]);
    expect(parsed.tasks[1].priority).toBe("URGENT");
  });

  it("429 with Retry-After once the hourly quota is used", async () => {
    vi.stubEnv("AI_PROVIDER", "mock");
    vi.stubEnv("AI_REQUESTS_PER_HOUR", "1");
    const body = { projectId: w.project.id, text: "one" };
    const first = await call(body);
    expect(first.status).toBe(200);
    await first.text();
    const second = await call(body);
    expect(second.status).toBe(429);
    expect(Number(second.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await second.json()).error.code).toBe("RATE_LIMITED");
  });

  it("400 on invalid input and 404 for a non-member", async () => {
    vi.stubEnv("AI_PROVIDER", "mock");
    expect((await call({ projectId: w.project.id, text: "   " })).status).toBe(400);
    currentUserId = w.outsider.id;
    expect((await call({ projectId: w.project.id, text: "x" })).status).toBe(404);
  });
});
