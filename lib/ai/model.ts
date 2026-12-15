import { createDeepSeek } from "@ai-sdk/deepseek";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { defaultSettingsMiddleware, wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware } from "ai";
import { aiReasoningEffort, env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { createMockDraftModel } from "./mock-model";

export type DraftModel = { model: LanguageModel; modelId: string };

const DEFAULT_MODEL_ID = "deepseek-chat";
const MOCK_MODEL_ID = "mock-draft-model";
/** Latency default: reasoning models think by default, which is too slow for drafting. */
const DEFAULT_OPENAI_COMPATIBLE_EFFORT = "none";

export const STRUCTURED_OUTPUT_MODES = ["auto", "json_schema", "json_object", "prompt"] as const;
export type StructuredOutputMode = (typeof STRUCTURED_OUTPUT_MODES)[number];

/**
 * How openai-compatible requests ask for structured output (AI_STRUCTURED_OUTPUT).
 * auto (default): json_schema without tools, prompt when tools are offered (llama.cpp cannot combine
 * tools with any response_format: "failed to parse grammar"). json_schema / json_object / prompt force one mode.
 */
export function structuredOutputMode(): StructuredOutputMode {
  const raw = process.env.AI_STRUCTURED_OUTPUT?.trim();
  if (!raw) return "auto";
  if ((STRUCTURED_OUTPUT_MODES as readonly string[]).includes(raw)) return raw as StructuredOutputMode;
  throw new AppError(
    "AI_NOT_CONFIGURED",
    `AI_STRUCTURED_OUTPUT must be one of ${STRUCTURED_OUTPUT_MODES.join(", ")}.`,
    503
  );
}

/** Rewrites response_format per mode. "prompt" drops it and describes the JSON schema in the system prompt instead. */
function structuredOutputMiddleware(mode: StructuredOutputMode): LanguageModelMiddleware {
  return {
    specificationVersion: "v4",
    transformParams: async ({ params }) => {
      const rf = params.responseFormat;
      if (!rf || rf.type !== "json") return params;
      const effective = mode === "auto" ? (params.tools?.length ? "prompt" : "json_schema") : mode;
      if (effective === "json_schema") return params;
      if (effective === "json_object") return { ...params, responseFormat: { type: "json" } };
      const hint = `\n\nRespond with ONLY a JSON object (no markdown, no prose) that matches this JSON Schema:\n${JSON.stringify(rf.schema ?? {})}`;
      const [first, ...rest] = params.prompt;
      const prompt =
        first?.role === "system"
          ? [{ ...first, content: first.content + hint }, ...rest]
          : [{ role: "system" as const, content: hint.trim() }, ...params.prompt];
      return { ...params, prompt, responseFormat: undefined };
    },
  };
}

const provider = () => process.env.AI_PROVIDER?.trim();

function missingOpenAICompatibleVars(): string[] {
  return [
    process.env.AI_BASE_URL?.trim() ? "" : "AI_BASE_URL",
    process.env.AI_MODEL?.trim() ? "" : "AI_MODEL",
  ].filter(Boolean);
}

/** True when a usable provider (mock, complete openai-compatible config, or DeepSeek key) is configured. */
export function isAiConfigured(): boolean {
  const p = provider();
  if (p === "mock") return true;
  if (p === "openai-compatible") return missingOpenAICompatibleVars().length === 0;
  if (!p || p === "deepseek") return Boolean(env.DEEPSEEK_API_KEY);
  return false;
}

/** Resolves the model used for task drafting. An explicit AI_PROVIDER always wins; DeepSeek only when it is unset or "deepseek". Throws 503 AI_NOT_CONFIGURED when nothing is configured. */
export function getDraftModel(): DraftModel {
  const p = provider();
  if (p === "mock") {
    return { model: createMockDraftModel(), modelId: MOCK_MODEL_ID };
  }
  if (p === "openai-compatible") {
    const missing = missingOpenAICompatibleVars();
    if (missing.length > 0) {
      throw new AppError(
        "AI_NOT_CONFIGURED",
        `AI_PROVIDER=openai-compatible requires ${missing.join(" and ")} to be set.`,
        503
      );
    }
    const modelId = process.env.AI_MODEL!.trim();
    const mode = structuredOutputMode();
    const effort = aiReasoningEffort() ?? DEFAULT_OPENAI_COMPATIBLE_EFFORT;
    const openai = createOpenAICompatible({
      name: "local",
      baseURL: process.env.AI_BASE_URL!.trim(),
      apiKey: process.env.AI_API_KEY || undefined,
      // Lets the SDK emit json_schema; structuredOutputMiddleware downgrades it per AI_STRUCTURED_OUTPUT.
      supportsStructuredOutputs: true,
    });
    // Embed reasoning effort in the model so every call site (service, evals) gets it.
    const model = wrapLanguageModel({
      model: openai.chatModel(modelId),
      middleware: [
        defaultSettingsMiddleware({
          settings: { providerOptions: { openaiCompatible: { reasoningEffort: effort } } },
        }),
        structuredOutputMiddleware(mode),
      ],
    });
    return { model, modelId };
  }
  if (p && p !== "deepseek") {
    throw new AppError(
      "AI_NOT_CONFIGURED",
      `Unknown AI_PROVIDER "${p}". Use "mock", "openai-compatible" or "deepseek" (or leave it unset).`,
      503
    );
  }
  if (env.DEEPSEEK_API_KEY) {
    const modelId = process.env.AI_MODEL || DEFAULT_MODEL_ID;
    const deepseek = createDeepSeek({ apiKey: env.DEEPSEEK_API_KEY });
    return { model: deepseek(modelId), modelId };
  }
  throw new AppError("AI_NOT_CONFIGURED", "AI task drafting is not configured.", 503);
}
