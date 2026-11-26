import { defineAgent } from "eve";
import { createGoogleGenerativeAI } from "@ai-sdk/google";

export default defineAgent({
  model:
    process.env.MODEL_PROVIDER !== "gateway"
      ? createGoogleGenerativeAI({
          apiKey: process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY,
        })(
          String(process.env.INTERVIEW_MODEL || "gemini-4-hydrogen").replace(
            /^google\//,
            "",
          ),
        )
      : process.env.INTERVIEW_MODEL || "google/gemini-4-hydrogen",
  reasoning: "low",
  defaultTools: false,
  experimental: { workflow: { retention: 0 } },
  limits: {
    sessionUsage: ({ window }) =>
      window.outputTokens >= 16000 || (window.costUsd ?? 0) >= 1.5,
    sessionTimeoutMs: 10 * 60 * 1000,
  },
});
