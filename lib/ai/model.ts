import { createDeepSeek } from "@ai-sdk/deepseek";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { defaultSettingsMiddleware, wrapLanguageModel, type LanguageModel } from "ai";
import { aiReasoningEffort, env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { createMockDraftModel } from "./mock-model";

export type DraftModel = { model: LanguageModel; modelId: string };

const DEFAULT_MODEL_ID = "deepseek-chat";
const MOCK_MODEL_ID = "mock-draft-model";
/** Latency default: reasoning models think by default, which is too slow for drafting. */
const DEFAULT_OPENAI_COMPATIBLE_EFFORT = "none";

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
    const effort = aiReasoningEffort() ?? DEFAULT_OPENAI_COMPATIBLE_EFFORT;
    const openai = createOpenAICompatible({
      name: "local",
      baseURL: process.env.AI_BASE_URL!.trim(),
      apiKey: process.env.AI_API_KEY || undefined,
      // llama.cpp enforces JSON-schema grammars, so send response_format json_schema.
      supportsStructuredOutputs: true,
    });
    // Embed reasoning effort in the model so every call site (service, evals) gets it.
    const model = wrapLanguageModel({
      model: openai.chatModel(modelId),
      middleware: defaultSettingsMiddleware({
        settings: { providerOptions: { openaiCompatible: { reasoningEffort: effort } } },
      }),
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
