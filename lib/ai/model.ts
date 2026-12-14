import { createDeepSeek } from "@ai-sdk/deepseek";
import type { LanguageModel } from "ai";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { createMockDraftModel } from "./mock-model";

export type DraftModel = { model: LanguageModel; modelId: string };

const DEFAULT_MODEL_ID = "deepseek-chat";
const MOCK_MODEL_ID = "mock-draft-model";

/** True when a real provider key or the explicit mock provider is configured. */
export function isAiConfigured(): boolean {
  return Boolean(env.DEEPSEEK_API_KEY) || process.env.AI_PROVIDER === "mock";
}

/** Resolves the model used for task drafting. Throws 503 AI_NOT_CONFIGURED when nothing is configured. */
export function getDraftModel(): DraftModel {
  if (env.DEEPSEEK_API_KEY) {
    const modelId = process.env.AI_MODEL || DEFAULT_MODEL_ID;
    const provider = createDeepSeek({ apiKey: env.DEEPSEEK_API_KEY });
    return { model: provider(modelId), modelId };
  }
  if (process.env.AI_PROVIDER === "mock") {
    return { model: createMockDraftModel(), modelId: MOCK_MODEL_ID };
  }
  throw new AppError("AI_NOT_CONFIGURED", "AI task drafting is not configured.", 503);
}
