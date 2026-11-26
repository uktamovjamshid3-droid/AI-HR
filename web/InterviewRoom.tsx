import { useCallback, useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Check,
  ChevronDown,
  Keyboard,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  difficulties,
  elapsed,
  personas,
  roleTitle,
  type Interview,
} from "../shared/domain.ts";
import { post } from "./api.ts";
import { Microphone, playAudio, speakDemo } from "./audio.ts";
import { Dialog, Notice, Pill, Signal, formatTime } from "./components.tsx";

interface Props {
  session: Interview;
  busy: boolean;
  voice: boolean;
  onAnswer: (
    text: string,
    skipped?: boolean,
    finish?: boolean,
  ) => Promise<void>;
  onControl: (
    action: "pause" | "resume" | "soften" | "finish",
  ) => Promise<void>;
  onNext: () => Promise<void>;
}
export function InterviewRoom({
  session,
  busy,
  voice,
  onAnswer,
  onControl,
  onNext,
}: Props) {
  const [draft, setDraft] = useState("");
  const [textOpen, setTextOpen] = useState(!voice);
  const [micOn, setMicOn] = useState(voice);
  const [level, setLevel] = useState(0);
  const [outputLevel, setOutputLevel] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [audioError, setAudioError] = useState("");
  const [finishOpen, setFinishOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [readyMic, setReadyMic] = useState(false);
  const state = useRef({ draft, session, busy, speaking });
  state.current = { draft, session, busy, speaking };
  const mic = useRef<Microphone | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const playback = useRef<AbortController | null>(null);
  const cancelDemo = useRef<(() => void) | null>(null);
  const submitRef = useRef(onAnswer);
  submitRef.current = onAnswer;
  const lastSpeech = useRef(0);
  const sentAuto = useRef(false);
  const interrupted = useRef(false);
  const lastQuestionId = useRef<string | null>(null);
  const stopSound = useCallback(() => {
    playback.current?.abort();
    cancelDemo.current?.();
    setSpeaking(false);
    setOutputLevel(0);
  }, []);
  const stopMic = useCallback(() => {
    mic.current?.stop();
    mic.current = null;
    socket.current?.close();
    socket.current = null;
    setReadyMic(false);
    setLevel(0);
  }, []);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  useEffect(
    () => () => {
      stopSound();
      stopMic();
    },
    [stopMic, stopSound],
  );
  useEffect(() => {
    const hidden = () => {
      if (document.hidden && state.current.session.status === "active") {
        stopMic();
        stopSound();
        void onControl("pause");
      }
    };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, [onControl, stopMic, stopSound]);
  useEffect(() => {
    const questionId = session.currentQuestion?.id;
    if (questionId && lastQuestionId.current !== questionId) {
      lastQuestionId.current = questionId;
      setDraft(""); sentAuto.current = false; interrupted.current = false;
    }
  }, [session.currentQuestion?.id]);
  const speak = useCallback(async () => {
    stopSound();
    if (
      !audioEnabled ||
      session.status !== "active" ||
      !session.currentQuestion
    )
      return;
    if (session.mode === "demo") {
      cancelDemo.current = speakDemo(
        session.currentQuestion.text,
        () => setSpeaking(true),
        () => setSpeaking(false),
      );
      return;
    }
    const abort = new AbortController();
    playback.current = abort;
    try {
      const audio = await post<{ data: string; mime: string }>(
        `/interviews/${session.id}/speech`,
        { generation: session.generation },
        { signal: abort.signal },
      );
      if (abort.signal.aborted) return;
      setSpeaking(true);
      await playAudio(audio.data, abort.signal, setOutputLevel);
    } catch {
      if (!abort.signal.aborted)
        setAudioError(
          "Озвучка недоступна. Вопрос виден на экране; можно продолжить текстом.",
        );
    } finally {
      if (!abort.signal.aborted) setSpeaking(false);
    }
  }, [
    audioEnabled,
    session.id,
    session.status,
    session.currentQuestion?.id,
    session.generation,
    stopSound,
  ]);
  useEffect(() => {
    void speak();
    return stopSound;
  }, [speak, stopSound]);

  useEffect(() => {
    if (!micOn || !voice || session.status !== "active") {
      stopMic();
      return;
    }
    let disposed = false;
    const device = new Microphone();
    mic.current = device;
    async function open() {
      try {
        const { ticket } = await post<{ ticket: string }>(
          `/interviews/${session.id}/voice-ticket`,
        );
        if (disposed) return;
        const ws = new WebSocket(
          `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/voice/interviews/${session.id}`,
          ["kontur", ticket],
        );
        socket.current = ws;
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            ws.close();
            reject(new Error("timeout"));
          }, 12000);
          ws.onerror = () => {
            clearTimeout(timeout);
            reject(new Error("socket"));
          };
          ws.onmessage = (event) => {
            const message = JSON.parse(event.data);
            if (message.type === "ready") {
              clearTimeout(timeout);
              resolve();
            }
            if (message.type === "transcript") {
              setDraft((previous) => previous + message.text);
              sentAuto.current = false;
            }
            if (message.type === "error") {
              clearTimeout(timeout);
              setAudioError(message.message);
              reject(new Error("stt"));
            }
          };
        });
        if (disposed) {
          ws.close();
          return;
        }
        setReadyMic(true);
        ws.onclose = () => {
          if (!disposed) {
            device.stop();
            setReadyMic(false);
            setMicOn(false);
            setTextOpen(true);
            setAudioError(
              "Распознавание отключилось. Текст ответа сохранён на экране; продолжите текстом.",
            );
          }
        };
        await device.open((pcm, inputLevel) => {
          if (disposed) return;
          setLevel(inputLevel);
          if (inputLevel > 0.025) {
            lastSpeech.current = Date.now();
            if (
              (state.current.speaking ||
                (playback.current && !playback.current.signal.aborted)) &&
              inputLevel > 0.08 &&
              !interrupted.current
            ) {
              interrupted.current = true;
              stopSound();
            }
          }
          if (
            ws.readyState === WebSocket.OPEN &&
            state.current.session.currentQuestion &&
            !state.current.busy
          )
            ws.send(pcm);
          const silence =
            state.current.session.config.difficulty === "gentle" ? 1600 : 1200;
          if (
            !state.current.speaking &&
            !state.current.busy &&
            state.current.draft.trim().length > 1 &&
            lastSpeech.current &&
            Date.now() - lastSpeech.current > silence &&
            !sentAuto.current
          ) {
            sentAuto.current = true;
            ws.send(JSON.stringify({ type: "flush" }));
            const text = state.current.draft.trim();
            stopSound();
            void submitRef.current(text);
          }
        });
      } catch {
        if (!disposed) {
          setAudioError(
            "Не удалось запустить распознавание. Можно продолжить текстом.",
          );
          setMicOn(false);
          setTextOpen(true);
          stopMic();
        }
      }
    }
    void open();
    return () => {
      disposed = true;
      device.stop();
      socket.current?.close();
      socket.current = null;
      setReadyMic(false);
      setLevel(0);
    };
  }, [micOn, voice, session.status, session.id, stopMic, stopSound]);

  const running = session.status === "active";
  const elapsedMs = elapsed(session);
  void now;
  const remaining = session.config.duration * 60000 - elapsedMs;
  useEffect(() => {
    if (remaining <= 0 && running && !busy) {
      stopMic();
      stopSound();
      void onControl("finish");
    }
  }, [remaining, running, busy, onControl, stopMic, stopSound]);
  const label = !running
    ? "На паузе"
    : busy || !session.currentQuestion
      ? "Обрабатывает ответ"
      : speaking
        ? "Интервьюер говорит"
        : readyMic
          ? "Слушает"
          : "Ваш ответ";
  async function send() {
    const text = draft.trim();
    if (!text || busy) return;
    stopSound();
    await onAnswer(text);
  }
  return (
    <div className="interview-room">
      <div className="room-top">
        <div>
          <Pill tone="accent">
            {session.retryOf
              ? "ПОВТОР ВОПРОСА"
              : session.mode === "demo"
                ? "ДЕМО-СЕССИЯ"
                : "СОБЕСЕДОВАНИЕ"}
          </Pill>
          <span>
            {roleTitle(session.config)} <b>/</b> {session.config.grade}
          </span>
        </div>
        <button
          className="button quiet small"
          onClick={() => setFinishOpen(true)}
        >
          <Square size={13} />
          Завершить
        </button>
      </div>
      <div className="room-stage">
        <div className="room-settings">
          {personas[session.config.persona]}
          <span />
          {difficulties[session.config.difficulty]}
          <span />
          {formatTime(remaining)} осталось
        </div>
        {session.status === "paused" ? (
          <div className="pause-content">
            <Pause size={32} />
            <h1>Можно выдохнуть.</h1>
            <p>Микрофон выключен, время остановлено.</p>
            <button
              className="button primary"
              disabled={busy}
              onClick={() => void onControl("resume")}
            >
              <Play size={17} />
              Продолжить
            </button>
          </div>
        ) : (
          <>
            <div className="question-wrap">
              <span className="eyebrow">
                {session.currentQuestion?.parentId
                  ? "УТОЧНЯЮЩИЙ ВОПРОС"
                  : "ВОПРОС ИНТЕРВЬЮЕРА"}
              </span>
              <h1>
                {session.currentQuestion?.text ||
                  "Интервьюер готовит следующий вопрос…"}
              </h1>
              {session.currentQuestion?.reference && (
                <p className="reference-quote">
                  Вы упомянули: «{session.currentQuestion.reference.quote}»
                </p>
              )}
            </div>
            <Signal
              level={speaking ? outputLevel : level}
              state={speaking ? "speaking" : readyMic ? "listening" : "idle"}
              large
            />
            <div className="voice-status" role="status">
              <span
                className={busy ? "thinking-dot" : readyMic ? "live-dot" : ""}
              />
              {label}
            </div>
          </>
        )}
        {session.config.style === "rough" && (
          <button
            className="soften-button"
            onClick={() => {
              stopSound();
              void onControl("soften");
            }}
          >
            <ShieldCheck size={16} />
            Смягчить тон
          </button>
        )}
      </div>
      {session.error && (
        <div className="room-notice">
          <Notice tone="error">
            {session.error}
            <button
              className="text-button"
              disabled={busy}
              onClick={() => void onNext()}
            >
              Повторить запрос
            </button>
          </Notice>
        </div>
      )}
      {audioError && (
        <div className="room-notice">
          <Notice>{audioError}</Notice>
        </div>
      )}
      {running && (
        <div className="room-bottom">
          <div className="voice-controls">
            <button
              className={`mic-control ${readyMic ? "active" : ""}`}
              aria-label={readyMic ? "Выключить микрофон" : "Включить микрофон"}
              disabled={!voice}
              onClick={() => setMicOn(!micOn)}
            >
              {readyMic ? <Mic size={23} /> : <MicOff size={23} />}
            </button>
            <button
              className="round-control"
              aria-label="Пауза"
              onClick={() => {
                stopSound();
                stopMic();
                void onControl("pause");
              }}
            >
              <Pause size={21} />
            </button>
            <button
              className="round-control"
              aria-label={
                audioEnabled ? "Выключить озвучку" : "Включить озвучку"
              }
              onClick={() => {
                stopSound();
                setAudioEnabled(!audioEnabled);
              }}
            >
              {audioEnabled ? <Volume2 size={21} /> : <VolumeX size={21} />}
            </button>
            <button
              className="button secondary"
              disabled={busy || !draft.trim()}
              onClick={() => void send()}
            >
              <Check size={17} />Я закончил
            </button>
          </div>
          <div className="room-secondary">
            <button
              className="text-button"
              disabled={!session.currentQuestion || busy}
              onClick={() => void speak()}
            >
              <RotateCcw size={14} />
              Повторить вопрос
            </button>
            <button
              className="text-button"
              onClick={() => setTextOpen(!textOpen)}
            >
              <Keyboard size={15} />
              {textOpen ? "Скрыть ввод" : "Ответить текстом"}
            </button>
            <button
              className="text-button"
              disabled={busy || !session.currentQuestion}
              onClick={() => {
                stopSound();
                void onAnswer("", true);
              }}
            >
              Пропустить
            </button>
          </div>
          {session.mode === "demo" && (
            <p className="room-demo-note">
              Демо работает текстом. Для голосового интервью нужен live-режим.
            </p>
          )}
          {(textOpen || (readyMic && draft)) && (
            <form
              className="answer-composer"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <label htmlFor="answer" className="sr-only">
                Ваш ответ
              </label>
              <textarea
                id="answer"
                value={draft}
                maxLength={12000}
                disabled={busy || !session.currentQuestion}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Расскажите о задаче, своём решении и результате…"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    void send();
                  }
                }}
              />
              <div>
                <span>
                  {busy
                    ? "Отправляем ответ…"
                    : draft
                      ? "Ctrl + Enter — отправить"
                      : "Ваш ответ сохранится после отправки"}
                </span>
                <button
                  className="send-button"
                  type="submit"
                  disabled={busy || !draft.trim() || !session.currentQuestion}
                  aria-label="Отправить ответ"
                >
                  <Send size={18} />
                </button>
              </div>
            </form>
          )}
          <div className="room-footnote">
            <ShieldCheck size={13} />
            Аудиозапись не сохраняется
            <span>Ответов сохранено: {session.turns.length}</span>
          </div>
        </div>
      )}
      {finishOpen && (
        <Dialog
          title="Завершить собеседование?"
          onClose={() => setFinishOpen(false)}
        >
          <p>
            Перейдём к разбору{" "}
            {session.turns.length ? "сохранённых ответов" : "сессии"}. Оценки по
            непроверенным навыкам выставляться не будут.
          </p>
          {draft.trim() && (
            <Notice>На экране есть неотправленный ответ.</Notice>
          )}
          <div className="dialog-actions">
            {draft.trim() && (
              <button
                className="button primary"
                disabled={busy}
                onClick={async () => {
                  stopSound();
                  stopMic();
                  await onAnswer(draft, false, true);
                  setFinishOpen(false);
                }}
              >
                Сохранить ответ и завершить
              </button>
            )}
            <button
              className="button secondary"
              disabled={busy}
              onClick={async () => {
                stopSound();
                stopMic();
                await onControl("finish");
                setFinishOpen(false);
              }}
            >
              {draft.trim() ? "Завершить без черновика" : "Открыть разбор"}
            </button>
            <button
              className="text-button"
              onClick={() => setFinishOpen(false)}
            >
              Продолжить разговор
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
