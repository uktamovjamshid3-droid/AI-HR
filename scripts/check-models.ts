import { writeFile, mkdir } from "node:fs/promises";
import { generateText, Output } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { z } from "zod";
import { settings } from "../server/config.ts";
import { synthesize } from "../server/voice.ts";

const results: {
  component: string;
  model: string;
  status: string;
  elapsedMs?: number;
}[] = [];
const catalog = (await fetch("https://ai-gateway.vercel.sh/v1/models", {
  signal: AbortSignal.timeout(15000),
})
  .then((r) => r.json())
  .catch(() => ({ data: [] }))) as { data: { id: string }[] };
for (const model of new Set(
  [
    settings.interviewModel,
    settings.reportModel,
    settings.fallbackModel,
  ].filter(Boolean),
)) {
  const key =
    settings.provider === "google" ? settings.googleKey : settings.gatewayKey;
  if (!key) {
    results.push({ component: "agent", model, status: "NO_SERVER_KEY" });
    continue;
  }
  if (
    settings.provider === "gateway" &&
    !catalog.data.some((m) => m.id === model)
  ) {
    results.push({
      component: "agent",
      model,
      status: "NOT_IN_GATEWAY_CATALOG",
    });
    continue;
  }
  const started = performance.now();
  try {
    const result = await generateText({
      model:
        settings.provider === "google"
          ? createGoogleGenerativeAI({ apiKey: settings.googleKey })(
              model.replace(/^google\//, ""),
            )
          : model,
      prompt: "Return ok=true.",
      output: Output.object({ schema: z.object({ ok: z.boolean() }) }),
      abortSignal: AbortSignal.timeout(30000),
      maxOutputTokens: 100,
    });
    results.push({
      component: "agent",
      model,
      status: result.output.ok ? "OK" : "INVALID_OUTPUT",
      elapsedMs: Math.round(performance.now() - started),
    });
  } catch (error) {
    results.push({
      component: "agent",
      model,
      status: error instanceof Error ? error.name : "FAILED",
      elapsedMs: Math.round(performance.now() - started),
    });
  }
}
if (settings.googleKey) {
  const start = performance.now();
  try {
    const audio = await synthesize("Начнём собеседование.", "neutral");
    results.push({
      component: "tts",
      model: settings.tts,
      status: audio.data ? "OK" : "EMPTY",
      elapsedMs: Math.round(performance.now() - start),
    });
  } catch (error) {
    results.push({
      component: "tts",
      model: settings.tts,
      status: error instanceof Error ? error.message : "FAILED",
    });
  }
  // Открытие STT без реальной речи не доказывает качество распознавания.
  results.push({
    component: "stt",
    model: settings.stt,
    status: "REQUIRES_REAL_MICROPHONE_CHECK",
  });
} else
  results.push({
    component: "voice",
    model: `${settings.stt} / ${settings.tts}`,
    status: "NO_SERVER_KEY",
  });
await mkdir(".data", { recursive: true });
await writeFile(
  ".data/model-check.json",
  JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2),
);
console.table(results);
console.log(
  "Ни один API-ключ не включён в отчёт. Голос, задержку и качество необходимо проверить отдельным живым прогоном.",
);
if (results.some((r) => !["OK"].includes(r.status))) process.exitCode = 2;
