import { reviewEnv } from "@repo/env/review";
import { aiProvider } from "../ai/provider";
import { createBaselineModel } from "./baseline";

export function configuredBaseline(temperature?: number) {
  if (!aiProvider || !reviewEnv.REVIEW_MODEL) return undefined;
  const apiMode = reviewEnv.REVIEW_API_MODE ?? (reviewEnv.OPENAI_BASE_URL ? "chat" : "responses");
  const model =
    apiMode === "chat"
      ? aiProvider.chat(reviewEnv.REVIEW_MODEL)
      : aiProvider.responses(reviewEnv.REVIEW_MODEL);
  const options = {
    apiMode,
    maxOutputTokens: reviewEnv.REVIEW_MAX_OUTPUT_TOKENS,
    timeoutMs: reviewEnv.REVIEW_TIMEOUT_MS,
    temperature,
  };
  return {
    model: createBaselineModel(model, options),
    options,
    tokenBudget: reviewEnv.REVIEW_TOKEN_BUDGET,
  };
}
