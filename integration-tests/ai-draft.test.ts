import { describe, it, expect, beforeEach, vi } from "vitest";
import { APICallError, simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { prisma } from "@/lib/prisma";
import { AppError, ForbiddenError, NotFoundError, RateLimitError } from "@/lib/errors";
import { admitAiRequest } from "@/services/ai-usage.service";
import { startTaskDraft } from "@/services/ai.service";
import { draftTasksOutputSchema } from "@/schemas/ai.schema";
import { createWorld, expectRejection } from "./helpers/factories";

type World = Awaited<ReturnType<typeof createWorld>>;

const usage = (i: number, o: number) => ({
  inputTokens: { total: i, noCache: i, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: o, text: o, reasoning: undefined },
});
const finish = (i = 12, o = 34) => ({
  type: "finish" as const,
  finishReason: { unified: "stop" as const, raw: undefined },
  usage: usage(i, o),
});

function streamingModel(chunks: string[]) {
  return {
    modelId: "test-model",
    model: new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "text-start" as const, id: "t" },
            ...chunks.map((delta) => ({ type: "text-delta" as const, id: "t", delta })),
            { type: "text-end" as const, id: "t" },
            finish(),
          ],
        }),
      }),
    }),
  };
}

async function readAll(stream: ReadableStream<string>): Promise<string[]> {
  const out: string[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out.push(value);
  }
}

// Relative to now so the AI guard never treats it as a past date.
const DUE = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
const VALID = JSON.stringify({
  tasks: [
    { title: "Write report", priority: "HIGH", dueDate: DUE },
    { title: "Book flights", priority: "MEDIUM", dueDate: null },
  ],
});
const split = (s: string, n = 4) => Array.from({ length: n }, (_, i) => s.slice(Math.floor((i * s.length) / n), Math.floor(((i + 1) * s.length) / n)));

describe("startTaskDraft", () => {
  let w: World;
  beforeEach(async () => {
    w = await createWorld();
  });
  const base = () => ({ userId: w.member.id, projectId: w.project.id, text: "write report; book flights", timeZone: "UTC" });
  const usageRows = (userId = w.member.id) => prisma.aiUsage.findMany({ where: { userId } });

  it("streams valid JSON and completes usage SUCCEEDED with tokens and latency", async () => {
    const model = streamingModel(split(VALID));
    const stream = await startTaskDraft({ ...base(), model });
    const chunks = await readAll(stream);
    expect(chunks.length).toBeGreaterThan(1);
    expect(draftTasksOutputSchema.parse(JSON.parse(chunks.join("")))).toMatchObject({
      tasks: [{ title: "Write report" }, { title: "Book flights" }],
    });
    const prompt = JSON.stringify(model.model.doStreamCalls[0].prompt);
    expect(prompt).toContain("<user_request>");
    expect(prompt).not.toContain(w.project.id); // data minimisation

    const [row] = await usageRows();
    expect(row).toMatchObject({
      status: "SUCCEEDED",
      feature: "draft-tasks",
      model: "test-model",
      projectId: w.project.id,
      inputTokens: 12,
      outputTokens: 34,
      errorCode: null,
    });
    expect(row.latencyMs).toBeGreaterThanOrEqual(0);
    expect(row.completedAt).not.toBeNull();
  });

  it("provider error on the first part throws AppError 503 before any stream; usage FAILED", async () => {
    const model = {
      modelId: "test-model",
      model: new MockLanguageModelV4({
        doStream: async () => {
          throw new APICallError({ message: "overloaded", url: "u", requestBodyValues: {}, statusCode: 529, isRetryable: false });
        },
      }),
    };
    const err = await expectRejection(startTaskDraft({ ...base(), model }));
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: "AI_UNAVAILABLE", statusCode: 503 });
    const [row] = await usageRows();
    expect(row).toMatchObject({ status: "FAILED", errorCode: "AI_UNAVAILABLE" });
  });

  it("schema-invalid output ends the JSON with a terminal error and usage FAILED AI_BAD_OUTPUT", async () => {
    const bad = JSON.stringify({ tasks: [{ title: "", priority: "HIGH" }] });
    const stream = await startTaskDraft({ ...base(), model: streamingModel(split(bad)) });
    const body = JSON.parse((await readAll(stream)).join(""));
    expect(body).toMatchObject({ tasks: [], error: { code: "AI_BAD_OUTPUT" } });
    const [row] = await usageRows();
    expect(row).toMatchObject({ status: "FAILED", errorCode: "AI_BAD_OUTPUT" });
  });

  it("quota exhausted -> RateLimitError and no provider call", async () => {
    await admitAiRequest({ userId: w.member.id, projectId: null, feature: "draft-tasks", model: "m", limits: { perHour: 1, perDay: 10 } });
    vi.stubEnv("AI_REQUESTS_PER_HOUR", "1");
    try {
      const model = streamingModel(split(VALID));
      const err = await expectRejection(startTaskDraft({ ...base(), model }));
      expect(err).toBeInstanceOf(RateLimitError);
      expect(model.model.doStreamCalls).toHaveLength(0);
      expect(await usageRows()).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("non-member -> 404 and no usage row; VIEWER -> 403 and no usage row", async () => {
    const model = streamingModel(split(VALID));
    expect(await expectRejection(startTaskDraft({ ...base(), userId: w.outsider.id, model }))).toBeInstanceOf(NotFoundError);
    expect(await expectRejection(startTaskDraft({ ...base(), userId: w.viewer.id, model }))).toBeInstanceOf(ForbiddenError);
    expect(await prisma.aiUsage.count({ where: { userId: { in: [w.outsider.id, w.viewer.id] } } })).toBe(0);
    expect(model.model.doStreamCalls).toHaveLength(0);
  });

  it("client abort mid-stream marks usage ABORTED", async () => {
    const controller = new AbortController();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const model = {
      modelId: "test-model",
      model: new MockLanguageModelV4({
        doStream: async ({ abortSignal }) => ({
          stream: new ReadableStream({
            async start(c) {
              c.enqueue({ type: "text-start", id: "t" });
              c.enqueue({ type: "text-delta", id: "t", delta: '{"tasks":[' });
              await gate;
              if (abortSignal?.aborted) c.error(abortSignal.reason ?? new DOMException("Aborted", "AbortError"));
              else c.close();
            },
          }),
        }),
      }),
    };
    const stream = await startTaskDraft({ ...base(), model, abortSignal: controller.signal });
    const reader = stream.getReader();
    expect((await reader.read()).value).toBe('{"tasks":[');
    controller.abort();
    release();
    await reader.read().catch(() => undefined);
    await vi.waitFor(async () => {
      const [row] = await usageRows();
      expect(row.status).toBe("ABORTED");
    });
  });

  it("cancelling the returned stream marks usage ABORTED", async () => {
    const model = {
      modelId: "test-model",
      model: new MockLanguageModelV4({
        doStream: async () => ({
          stream: new ReadableStream({
            start(c) {
              c.enqueue({ type: "text-start", id: "t" });
              c.enqueue({ type: "text-delta", id: "t", delta: "{" });
            },
          }),
        }),
      }),
    };
    const stream = await startTaskDraft({ ...base(), model });
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel();
    const [row] = await usageRows();
    expect(row.status).toBe("ABORTED");
  });
});
