import type { LanguageModel } from "ai";

/**
 * Deterministic offline model. Only used when AI_PROVIDER=mock (e2e / local dev without a key).
 * Splits the request into up to 8 drafts and streams the JSON in several delayed chunks.
 *
 * Failure path: a request containing MOCK_BAD_OUTPUT_MARKER streams one valid and one invalid task (e2e / tests).
 *
 * Tool path: when the call offers find_members and the request names a person ("assign to Bob", "@Bob"),
 * the first step is a find_members tool call per distinct name; once the results are in the prompt, the
 * answer carries assigneeId for names that matched exactly one member. Otherwise behaviour is unchanged.
 */

type PromptPart = { type: string; text?: string; toolCallId?: string; output?: { type?: string; value?: unknown } };
type PromptMessage = { role: string; content: string | PromptPart[] };
type ToolDef = { name?: string };
type CallOptions = { prompt: PromptMessage[]; tools?: ToolDef[]; abortSignal?: AbortSignal };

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

const MENTION = /(?:assign(?:ed)?\s+to|@)\s*([\p{L}\p{N}_-]+)/giu;
const MAX_MENTIONS = 3;

/** Distinct names mentioned as "assign to <Name>" or "@<Name>" (first word only), in order of appearance. */
export function mentionedNames(requestText: string): string[] {
  const seen = new Map<string, string>();
  for (const match of requestText.matchAll(MENTION)) {
    const key = match[1].toLowerCase();
    if (!seen.has(key)) seen.set(key, match[1]);
  }
  return [...seen.values()].slice(0, MAX_MENTIONS);
}

const toolCallId = (index: number) => `mock-find-${index}`;

/** lower-cased name -> member id, for names whose find_members result had exactly one match. */
function resolvedAssignees(prompt: PromptMessage[], names: string[]): Map<string, string> | null {
  const byCall = new Map<string, unknown>();
  for (const message of prompt) {
    if (message.role !== "tool" || typeof message.content === "string") continue;
    for (const part of message.content) {
      if (part.type !== "tool-result" || !part.toolCallId) continue;
      const out = part.output;
      let value: unknown = out?.value;
      if (out?.type === "text" && typeof value === "string") {
        try {
          value = JSON.parse(value);
        } catch {
          value = undefined;
        }
      }
      byCall.set(part.toolCallId, value);
    }
  }
  if (byCall.size === 0) return null;
  const out = new Map<string, string>();
  names.forEach((name, i) => {
    const members = (byCall.get(toolCallId(i)) as { members?: { id?: string }[] } | undefined)?.members;
    if (members?.length === 1 && members[0].id) out.set(name.toLowerCase(), members[0].id);
  });
  return out;
}

/** Put this in the request to get a first valid task followed by an invalid one: the stream starts, then fails validation. */
export const MOCK_BAD_OUTPUT_MARKER = "[mock:bad-output]";

export function mockDraftJson(requestText: string, assignees?: Map<string, string>): string {
  const segments = requestText
    .split(/[\n;；]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
  const tasks = (segments.length ? segments : ["Untitled task"]).map((segment) => {
    const task: Record<string, unknown> = {
      title: segment.slice(0, 120).trim(),
      priority: /urgent|紧急/i.test(segment) ? "URGENT" : "MEDIUM",
      dueDate: null,
    };
    const name = assignees && mentionedNames(segment)[0];
    const id = name ? assignees.get(name.toLowerCase()) : undefined;
    if (id) task.assigneeId = id;
    return task;
  });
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

type Plan = { kind: "tool-calls"; names: string[] } | { kind: "answer"; text: string };

function plan(options: CallOptions): Plan {
  const requestText = extractRequestText(options.prompt);
  if (requestText.includes(MOCK_BAD_OUTPUT_MARKER)) {
    const task = { title: "Valid task", priority: "MEDIUM", dueDate: null };
    return { kind: "answer", text: JSON.stringify({ tasks: [task, { ...task, title: "" }] }) };
  }
  const names = options.tools?.some((t) => t.name === "find_members") ? mentionedNames(requestText) : [];
  if (names.length === 0) return { kind: "answer", text: mockDraftJson(requestText) };
  const assignees = resolvedAssignees(options.prompt, names);
  return assignees ? { kind: "answer", text: mockDraftJson(requestText, assignees) } : { kind: "tool-calls", names };
}

const toolCallParts = (names: string[]) =>
  names.map((name, i) => ({
    type: "tool-call",
    toolCallId: toolCallId(i),
    toolName: "find_members",
    input: JSON.stringify({ query: name }),
  }));

export function createMockDraftModel(): LanguageModel {
  return {
    specificationVersion: "v4",
    provider: "mock",
    modelId: "mock-draft-model",
    supportedUrls: {},
    async doGenerate(options: CallOptions) {
      const step = plan(options);
      if (step.kind === "tool-calls") {
        return {
          content: toolCallParts(step.names),
          finishReason: { unified: "tool-calls", raw: undefined },
          usage: usageFor(10, 10),
          warnings: [],
        };
      }
      return {
        content: [{ type: "text", text: step.text }],
        finishReason: { unified: "stop", raw: undefined },
        usage: usageFor(10, Math.ceil(step.text.length / 4)),
        warnings: [],
      };
    },
    async doStream(options: CallOptions) {
      const step = plan(options);
      if (step.kind === "tool-calls") {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            for (const part of toolCallParts(step.names)) controller.enqueue(part);
            controller.enqueue({ type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage: usageFor(10, 10) });
            controller.close();
          },
        });
        return { stream };
      }
      const text = step.text;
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
