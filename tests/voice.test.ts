import { describe, it, expect, vi, afterEach } from "vitest";
import { synthesize } from "../server/voice.ts";
import { settings } from "../server/config.ts";

const originalKey = settings.googleKey;
afterEach(() => {
  vi.restoreAllMocks();
  settings.googleKey = originalKey;
});
describe("адаптер озвучки Google", () => {
  it("отделяет текст реплики от инструкций подачи и не возвращает ключ", async () => {
    settings.googleKey = "test-only-not-a-real-key";
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            output_audio: { data: "UklGRg==", mime_type: "audio/wav" },
          }),
          { status: 200 },
        ),
      );
    const result = await synthesize("Как вы проверили результат?", "strict");
    const body = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(body.input[0].content[0].text).toBe("Как вы проверили результат?");
    expect(body.input[0].content[0].annotations[0].type).toBe(
      "speech_metadata",
    );
    expect(result).toEqual({ data: "UklGRg==", mime: "audio/wav" });
    expect(JSON.stringify(result)).not.toContain("test-only");
  });
  it("не выдаёт ошибку провайдера за успешную озвучку", async () => {
    settings.googleKey = "test-only-not-a-real-key";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("quota error", { status: 429 }),
    );
    await expect(synthesize("Вопрос", "neutral")).rejects.toThrow("TTS_429");
  });
});
