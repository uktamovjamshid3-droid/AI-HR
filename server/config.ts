import "dotenv/config";

export const settings = {
  port: Number(process.env.PORT || 5180),
  origin:
    process.env.APP_ORIGIN || `http://localhost:${process.env.PORT || 5180}`,
  production: process.argv.includes("--production"),
  mode: process.env.AI_MODE === "live" ? ("live" as const) : ("demo" as const),
  provider: process.env.MODEL_PROVIDER === "gateway" ? "gateway" : "google",
  interviewModel: process.env.INTERVIEW_MODEL || "google/gemini-4-hydrogen",
  reportModel: process.env.REPORT_MODEL || "google/gemini-4-hydrogen",
  fallbackModel: process.env.FALLBACK_MODEL || "",
  googleKey: process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY || "",
  gatewayKey: process.env.AI_GATEWAY_API_KEY || "",
  stt: process.env.STT_MODEL || "gemini-3.5-transcribe-live",
  tts: process.env.TTS_MODEL || "gemini-3.8-flash-lite-tts",
  voice: process.env.TTS_VOICE || "Kore",
  retention: Number(process.env.TRANSCRIPT_RETENTION_DAYS || 90),
  maxCalls: Number(process.env.MAX_AI_CALLS_PER_SESSION || 80),
  maxDuration: Number(process.env.MAX_SESSION_MINUTES || 30),
  dataDir: process.env.DATA_DIR || ".data/postgres",
};
export function missingCredentials() {
  return settings.mode === "demo"
    ? []
    : [
        !(settings.provider === "google"
          ? settings.googleKey
          : settings.gatewayKey)
          ? settings.provider === "google"
            ? "GOOGLE_API_KEY"
            : "AI_GATEWAY_API_KEY"
          : "",
      ].filter(Boolean);
}
