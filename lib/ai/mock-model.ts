import type { LanguageModel } from "ai";

/**
 * Deterministic offline model. Only used when AI_PROVIDER=mock (e2e / local dev without a key).
 * Splits the request into up to 8 drafts and streams the JSON in several delayed chunks.
 */

type PromptPart = { type: string; text?: string };
type PromptMessage = { role: string; content: string | PromptPart[] };

const CHUNK_DELAY_MS = 40;
const USER_REQUEST = /<user_request>\s*([\s\S]*?)\s*<\/user_request>/;

function messageText(content: string | PromptPart[]): string {
  if (typeof content === "string") return content;
  return content.map((p) => (p.type === "text" ? (p.text ?? "") : "")).join("");
}

export function extractRequestText(prompt: PromptMessage[]): string {
  const user = [...prompt].reverse().find((m) => m.role === "user");
  const text = user ? messageText(user.content) : "";
  return USER_REQUEST.exec(text)?.[1] ?? text;
}

export function mockDraftJson(requestText: string): string {
  const segments = requestText
    .split(/[\n;；]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
  const tasks = (segments.length ? segments : ["Untitled task"]).map((segment) => ({
    title: segment.slice(0, 120).trim(),
    priority: /urgent|紧急/i.test(segment) ? "URGENT" : "MEDIUM",
    dueDate: null,
  }));
  return JSON.stringify({ tasks });
}

function chunkify(json: string): string[] {
  // Split at task boundaries first, then in small slices so even one task arrives in several chunks.
  const size = Math.max(8, Math.ceil(json.length / 6));
  const chunks: string[] = [];
  for (let i = 0; i < json.length; i += size) chunks.push(json.slice(i, i + size));
  return chunks;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

const usageFor = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: output, text: output, reasoning: undefined },
});

export function createMockDraftModel(): LanguageModel {
  return {
    specificationVersion: "v4",
    provider: "mock",
    modelId: "mock-draft-model",
    supportedUrls: {},
    async doGenerate(options: { prompt: PromptMessage[] }) {
      const text = mockDraftJson(extractRequestText(options.prompt));
      return {
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: undefined },
        usage: usageFor(10, Math.ceil(text.length / 4)),
        warnings: [],
      };
    },
    async doStream(options: { prompt: PromptMessage[]; abortSignal?: AbortSignal }) {
      const text = mockDraftJson(extractRequestText(options.prompt));
      const chunks = chunkify(text);
      const signal = options.abortSignal;
      const stream = new ReadableStream({
        async start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "t1" });
          for (const delta of chunks) {
            await sleep(CHUNK_DELAY_MS, signal);
            if (signal?.aborted) {
              controller.error(signal.reason ?? new DOMException("Aborted", "AbortError"));
              return;
            }
            controller.enqueue({ type: "text-delta", id: "t1", delta });
          }
          controller.enqueue({ type: "text-end", id: "t1" });
          controller.enqueue({
            type: "finish",
            finishReason: { unified: "stop", raw: undefined },
            usage: usageFor(10, Math.ceil(text.length / 4)),
          });
          controller.close();
        },
      });
      return { stream };
    },
  } as unknown as LanguageModel;
}
