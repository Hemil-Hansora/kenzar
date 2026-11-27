import { createOpenAI } from "@ai-sdk/openai";
import { reviewEnv } from "@repo/env/review";

export const aiProvider = reviewEnv.OPENAI_API_KEY
  ? createOpenAI({
      apiKey: reviewEnv.OPENAI_API_KEY,
      baseURL: reviewEnv.OPENAI_BASE_URL,
    })
  : undefined;
