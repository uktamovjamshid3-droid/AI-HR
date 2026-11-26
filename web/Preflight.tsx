import { useEffect, useRef, useState } from "react";
import { Check, Keyboard, Mic, Volume2 } from "lucide-react";
import { Microphone, speakDemo, unlockAudio } from "./audio.ts";
import { Signal, Notice } from "./components.tsx";
import type { Capabilities, InterviewConfig } from "../shared/domain.ts";
import { roleTitle, personas, difficulties } from "../shared/domain.ts";

export function Preflight({
  config,
  capabilities,
  busy,
  onStart,
  onBack,
}: {
  config: InterviewConfig;
  capabilities: Capabilities;
  busy: boolean;
  onStart: (voice: boolean) => void;
  onBack: () => void;
}) {
  const [level, setLevel] = useState(0);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState("");
  const mic = useRef<Microphone | null>(null);
  useEffect(() => () => mic.current?.stop(), []);
  async function test() {
    mic.current?.stop();
    const device = new Microphone();
    mic.current = device;
    setChecking(true);
    setError("");
    try {
      await device.open((_pcm, n) => {
        setLevel(n);
        if (n > 0.01) setChecked(true);
      });
    } catch {
      setError(
        "Нет доступа к микрофону. Разрешите доступ в браузере или продолжите текстом.",
      );
      setChecking(false);
      device.stop();
    }
  }
  const begin = (voice: boolean) => {
    mic.current?.stop();
    setChecking(false);
    void unlockAudio().catch(() => undefined);
    onStart(voice);
  };
  return (
    <div className="preflight">
      <div className="eyebrow">ПЕРЕД НАЧАЛОМ</div>
      <h1>Проверим связь.</h1>
      <p className="page-description">
        Пара слов — и можно начинать. Это не часть оценки.
      </p>
      <div className="preflight-card">
        <div className="mic-ring">
          <Mic size={30} />
        </div>
        <h2>
          {checked
            ? "Микрофон вас слышит"
            : checking
              ? "Скажите пару слов"
              : "Всё начинается с голоса"}
        </h2>
        <Signal level={level} large state={checking ? "listening" : "idle"} />
        <button className="button secondary" disabled={checking} onClick={test}>
          {checked ? <Check size={17} /> : <Mic size={17} />}
          {checking ? "Проверка включена" : "Проверить микрофон"}
        </button>
        {checking && (
          <button
            className="text-button"
            onClick={() => {
              mic.current?.stop();
              setChecking(false);
              setLevel(0);
            }}
          >
            Остановить проверку
          </button>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </div>
      <div className="preflight-summary">
        <span>
          {roleTitle(config)} · {config.grade}
        </span>
        <span>
          {difficulties[config.difficulty]} · {personas[config.persona]} ·{" "}
          {config.duration} минут
        </span>
      </div>
      {capabilities.mode === "demo" && (
        <Notice>
          Демо без ИИ: вопросы и пометки задаются учебным сценарием. Ответы
          вводятся текстом; проверка микрофона работает локально. Оценки не
          выставляются.
        </Notice>
      )}
      {capabilities.mode === "live" && !capabilities.voiceReady && (
        <Notice>
          Голосовой провайдер не настроен. Можно пройти собеседование текстом.
        </Notice>
      )}
      <p className="privacy-copy">
        В live-режиме голос и ответы обрабатываются ИИ-провайдерами. Аудиозапись
        не сохраняется. Расшифровка хранится до 90 дней; её можно удалить
        раньше. История доступна в этом браузере.
      </p>
      <div className="preflight-actions">
        <button
          className="button primary"
          disabled={
            busy ||
            !capabilities.ready ||
            (capabilities.mode === "live" &&
              capabilities.voiceReady &&
              !checked)
          }
          onClick={() =>
            begin(capabilities.mode === "live" && capabilities.voiceReady)
          }
        >
          <Mic size={18} />
          {busy
            ? "Подключаем интервьюера…"
            : capabilities.mode === "demo"
              ? "Начать демо"
              : "Начать собеседование"}
        </button>
        <button
          className="text-button"
          disabled={busy || !capabilities.ready}
          onClick={() => begin(false)}
        >
          <Keyboard size={17} />
          Продолжить текстом
        </button>
        <button className="text-button" disabled={busy} onClick={onBack}>
          К настройкам
        </button>
      </div>
    </div>
  );
}
