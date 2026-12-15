import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDraftModel, isAiConfigured, structuredOutputMode } from "@/lib/ai/model";
import { generateDraftTasks } from "@/lib/ai/draft-tasks";
import { mockDraftJson } from "@/lib/ai/mock-model";
import { aiReasoningEffort, aiTimeoutMs } from "@/lib/env";

const VARS = [
  "AI_PROVIDER",
  "AI_BASE_URL",
  "AI_MODEL",
  "AI_API_KEY",
  "AI_REASONING_EFFORT",
  "AI_TIMEOUT_MS",
  "AI_STRUCTURED_OUTPUT",
  "DEEPSEEK_API_KEY",
];

beforeEach(() => {
  for (const v of VARS) vi.stubEnv(v, "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function localEnv(extra: Record<string, string> = {}) {
  vi.stubEnv("AI_PROVIDER", "openai-compatible");
  vi.stubEnv("AI_BASE_URL", "http://llama.test:8080/v1");
  vi.stubEnv("AI_MODEL", "swift-1.5-27b-iq3xxs");
  for (const [k, v] of Object.entries(extra)) vi.stubEnv(k, v);
}

describe("provider selection", () => {
  it("none configured -> 503 AI_NOT_CONFIGURED", () => {
    expect(isAiConfigured()).toBe(false);
    expect(() => getDraftModel()).toThrowError(expect.objectContaining({ code: "AI_NOT_CONFIGURED", statusCode: 503 }));
  });

  it("mock provider", () => {
    vi.stubEnv("AI_PROVIDER", "mock");
    expect(isAiConfigured()).toBe(true);
    expect(getDraftModel().modelId).toBe("mock-draft-model");
  });

  it("DeepSeek by default when only its key is set", () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "sk-secret");
    expect(isAiConfigured()).toBe(true);
    expect(getDraftModel().modelId).toBe("deepseek-chat");
  });

  it("openai-compatible: complete config reports AI_MODEL as modelId", () => {
    localEnv();
    expect(isAiConfigured()).toBe(true);
    expect(getDraftModel().modelId).toBe("swift-1.5-27b-iq3xxs");
  });

  it.each([
    ["AI_BASE_URL", "AI_BASE_URL"],
    ["AI_MODEL", "AI_MODEL"],
  ])("openai-compatible: missing %s -> 503 naming it", (missing, name) => {
    localEnv({ [missing]: "" });
    expect(isAiConfigured()).toBe(false);
    expect(() => getDraftModel()).toThrowError(expect.objectContaining({ code: "AI_NOT_CONFIGURED", statusCode: 503, message: expect.stringContaining(name) }));
  });

  it("never leaks the API key in errors", () => {
    localEnv({ AI_API_KEY: "sk-topsecret", AI_BASE_URL: "" });
    try {
      getDraftModel();
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toContain("sk-topsecret");
    }
  });

  it("openai-compatible wins over a DeepSeek key", () => {
    localEnv({ DEEPSEEK_API_KEY: "sk-x" });
    expect(getDraftModel().modelId).toBe("swift-1.5-27b-iq3xxs");
  });

  it("mock wins over a DeepSeek key", () => {
    vi.stubEnv("AI_PROVIDER", "mock");
    vi.stubEnv("DEEPSEEK_API_KEY", "sk-x");
    expect(getDraftModel().modelId).toBe("mock-draft-model");
  });

  it("explicit deepseek uses DeepSeek", () => {
    vi.stubEnv("AI_PROVIDER", "deepseek");
    vi.stubEnv("DEEPSEEK_API_KEY", "sk-x");
    expect(getDraftModel().modelId).toBe("deepseek-chat");
  });

  it("unknown AI_PROVIDER -> 503 naming the value, even with a DeepSeek key", () => {
    vi.stubEnv("AI_PROVIDER", "bogus");
    vi.stubEnv("DEEPSEEK_API_KEY", "sk-x");
    expect(isAiConfigured()).toBe(false);
    expect(() => getDraftModel()).toThrowError(
      expect.objectContaining({ code: "AI_NOT_CONFIGURED", statusCode: 503, message: expect.stringContaining("bogus") })
    );
  });
});

describe("reasoning effort", () => {
  it("accepts allowed values and rejects high with a clear message", () => {
    expect(aiReasoningEffort()).toBeUndefined();
    for (const v of ["none", "low", "medium", "xhigh"]) {
      vi.stubEnv("AI_REASONING_EFFORT", v);
      expect(aiReasoningEffort()).toBe(v);
    }
    vi.stubEnv("AI_REASONING_EFFORT", "high");
    expect(() => aiReasoningEffort()).toThrow(/"high" is not supported/);
    vi.stubEnv("AI_REASONING_EFFORT", "bogus");
    expect(() => aiReasoningEffort()).toThrow(/must be one of/);
  });

  it("getDraftModel rejects high", () => {
    localEnv({ AI_REASONING_EFFORT: "high" });
    expect(() => getDraftModel()).toThrow(/"high"/);
  });
});

describe("AI_TIMEOUT_MS", () => {
  it.each([
    ["", 30_000],
    ["abc", 30_000],
    ["100", 5_000],
    ["60000", 60_000],
    ["999999", 180_000],
  ])("%j -> %d", (raw, expected) => {
    vi.stubEnv("AI_TIMEOUT_MS", raw);
    expect(aiTimeoutMs()).toBe(expected);
  });
});

describe("openai-compatible request wiring (stubbed fetch, no network)", () => {
  function stubFetch(message: Record<string, unknown>) {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init: { body: string; headers: Record<string, string> }) => {
        bodies.push(JSON.parse(init.body));
        return new Response(
          JSON.stringify({
            id: "x",
            created: 0,
            model: "m",
            choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: "stop" }],
            usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      })
    );
    return bodies;
  }
  const now = new Date("2026-12-14T00:00:00Z");

  it("defaults reasoning_effort to none and sends a json_schema response_format", async () => {
    localEnv({ AI_API_KEY: "k" });
    const bodies = stubFetch({ content: mockDraftJson("one task") });
    const { model } = getDraftModel();
    await generateDraftTasks({ text: "one task", now, model });
    expect(bodies[0].reasoning_effort).toBe("none");
    expect(bodies[0].model).toBe("swift-1.5-27b-iq3xxs");
    expect((bodies[0].response_format as { type: string }).type).toBe("json_schema");
  });

  it("passes AI_REASONING_EFFORT through providerOptions", async () => {
    localEnv({ AI_REASONING_EFFORT: "medium" });
    const bodies = stubFetch({ content: mockDraftJson("one task") });
    await generateDraftTasks({ text: "one task", now, model: getDraftModel().model });
    expect(bodies[0].reasoning_effort).toBe("medium");
  });

  it("reasoning_content does not break Output.object parsing", async () => {
    localEnv();
    stubFetch({ reasoning_content: "Let me think { not json }", content: mockDraftJson("one task") });
    const r = await generateDraftTasks({ text: "one task", now, model: getDraftModel().model });
    expect(r.object.tasks.length).toBeGreaterThan(0);
  });

  describe("AI_STRUCTURED_OUTPUT", () => {
    const context = { findMembers: async () => [], searchTasks: async () => [] };
    async function body(withTools: boolean) {
      const bodies = stubFetch({ content: mockDraftJson("one task") });
      await generateDraftTasks({
        text: "one task",
        now,
        model: getDraftModel().model,
        ...(withTools ? { context } : {}),
      });
      return bodies[0] as { response_format?: { type: string }; tools?: unknown[]; messages: { role: string; content: string }[] };
    }

    it("default is auto: json_schema without tools, schema-in-prompt (no response_format) with tools", async () => {
      localEnv();
      expect(structuredOutputMode()).toBe("auto");
      expect((await body(false)).response_format?.type).toBe("json_schema");
      const withTools = await body(true);
      expect(withTools.tools?.length).toBeGreaterThan(0);
      expect(withTools.response_format).toBeUndefined();
      expect(withTools.messages[0].role).toBe("system");
      expect(withTools.messages[0].content).toContain("JSON Schema");
      expect(withTools.messages[0].content).toContain("tasks");
    });

    it("json_schema forces response_format even with tools", async () => {
      localEnv({ AI_STRUCTURED_OUTPUT: "json_schema" });
      const b = await body(true);
      expect(b.response_format?.type).toBe("json_schema");
      expect(b.tools?.length).toBeGreaterThan(0);
    });

    it("json_object sends json_object with and without tools", async () => {
      localEnv({ AI_STRUCTURED_OUTPUT: "json_object" });
      expect((await body(false)).response_format?.type).toBe("json_object");
      expect((await body(true)).response_format?.type).toBe("json_object");
    });

    it("prompt never sends response_format, even without tools", async () => {
      localEnv({ AI_STRUCTURED_OUTPUT: "prompt" });
      const b = await body(false);
      expect(b.response_format).toBeUndefined();
      expect(b.messages[0].content).toContain("JSON Schema");
    });

    it("rejects an unknown value with 503", () => {
      localEnv({ AI_STRUCTURED_OUTPUT: "bogus" });
      expect(() => getDraftModel()).toThrowError(expect.objectContaining({ code: "AI_NOT_CONFIGURED", statusCode: 503 }));
    });

    it("DeepSeek path ignores AI_STRUCTURED_OUTPUT", () => {
      vi.stubEnv("DEEPSEEK_API_KEY", "sk-x");
      vi.stubEnv("AI_STRUCTURED_OUTPUT", "bogus");
      expect(getDraftModel().modelId).toBe("deepseek-chat");
    });
  });
});
