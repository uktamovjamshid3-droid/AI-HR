import { useCallback, useEffect, useRef, useState } from "react";
import {
  AudioLines,
  BarChart3,
  Check,
  ChevronRight,
  CircleHelp,
  Clock3,
  FileText,
  History,
  Menu,
  Plus,
  Settings2,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { api, post, ApiError } from "./api.ts";
import {
  comparable,
  configSchema,
  defaultConfig,
  difficulties,
  elapsed,
  personas,
  roleTitle,
  skills,
  type Capabilities,
  type Interview,
  type InterviewConfig,
} from "../shared/domain.ts";
import { Setup } from "./Setup.tsx";
import { Preflight } from "./Preflight.tsx";
import { InterviewRoom } from "./InterviewRoom.tsx";
import { ReportView } from "./ReportView.tsx";
import { Dialog, Notice, Pill, formatTime } from "./components.tsx";

type Page =
  | "setup"
  | "preflight"
  | "interview"
  | "report"
  | "history"
  | "progress"
  | "settings";
const titles: Record<Page, string> = {
  setup: "Новая тренировка",
  preflight: "Проверка связи",
  interview: "Собеседование",
  report: "Разбор",
  history: "История тренировок",
  progress: "Мой прогресс",
  settings: "Данные и подключение",
};
function savedConfig() {
  try {
    return configSchema.parse(
      JSON.parse(localStorage.getItem("kontur-config") || "null"),
    );
  } catch {
    return defaultConfig;
  }
}

export function App() {
  const [page, setPage] = useState<Page>("setup");
  const [config, setConfig] = useState(savedConfig);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [sessions, setSessions] = useState<Interview[]>([]);
  const [session, setSession] = useState<Interview | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [voice, setVoice] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const answerKey = useRef<{ text: string; id: string } | null>(null);
  const createKey = useRef(crypto.randomUUID());

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [page, session?.id]);

  const accept = useCallback((next: Interview) => {
    setSession((previous) =>
      previous?.id === next.id && previous.stateVersion > next.stateVersion
        ? previous
        : next,
    );
    setSessions((previous) =>
      [next, ...previous.filter((s) => s.id !== next.id)].sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      ),
    );
    if (["reviewing", "completed", "review_failed"].includes(next.status)) {
      setPage("report");
      history.replaceState(null, "", `#report/${next.id}`);
    }
  }, []);
  useEffect(() => {
    let disposed = false;
    async function init() {
      try {
        await post("/guest");
        const [caps, history] = await Promise.all([
          api<Capabilities>("/capabilities"),
          api<Interview[]>("/interviews"),
        ]);
        if (disposed) return;
        setCapabilities(caps);
        setSessions(history);
      } catch (e) {
        if (!disposed)
          setError(
            e instanceof Error
              ? e.message
              : "Не удалось подключиться к серверу.",
          );
      } finally {
        if (!disposed) setLoading(false);
      }
    }
    void init();
    return () => {
      disposed = true;
    };
  }, []);
  useEffect(() => {
    if (loading) return;
    const syncRoute = () => {
      const [route, id] = location.hash.replace(/^#/, "").split("/");
      const target = (
        ["history", "progress", "settings", "interview", "report"] as string[]
      ).includes(route)
        ? (route as Page)
        : "setup";
      setPage(target);
      setMenuOpen(false);
      if (id && (target === "interview" || target === "report"))
        void api<Interview>(`/interviews/${id}`)
          .then(accept)
          .catch((e) => {
            setError(e.message);
            setPage("history");
          });
    };
    syncRoute();
    window.addEventListener("hashchange", syncRoute);
    return () => window.removeEventListener("hashchange", syncRoute);
  }, [loading, accept]);
  useEffect(() => {
    if (!session?.id || !["interview", "report"].includes(page)) return;
    const stream = new EventSource(`/api/interviews/${session.id}/events`);
    stream.onmessage = (event) => accept(JSON.parse(event.data));
    stream.addEventListener("deleted", () => {
      stream.close();
      setSession(null);
      setPage("history");
      void api<Interview[]>("/interviews").then(setSessions);
    });
    return () => stream.close();
  }, [session?.id, page, accept]);

  function updateConfig(next: InterviewConfig) {
    setConfig(next);
    localStorage.setItem("kontur-config", JSON.stringify(next));
  }
  async function run(operation: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await operation();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось выполнить действие.",
      );
      if (e instanceof ApiError && e.status === 409 && sessionRef.current)
        await api<Interview>(`/interviews/${sessionRef.current.id}`)
          .then(accept)
          .catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }
  const control = useCallback(
    async (action: "pause" | "resume" | "soften" | "finish") => {
      const current = sessionRef.current;
      if (!current) return;
      await run(async () =>
        accept(
          await post<Interview>(`/interviews/${current.id}/control`, {
            action,
            expectedVersion: current.stateVersion,
          }),
        ),
      );
    },
    [accept],
  );
  async function navigate(target: Page) {
    if (page === "interview" && sessionRef.current?.status === "active")
      await control("pause");
    setPage(target);
    setMenuOpen(false);
    location.hash = target === "setup" ? "" : target;
    if (target === "history" || target === "progress")
      await api<Interview[]>("/interviews")
        .then(setSessions)
        .catch((e) => setError(e.message));
  }
  async function start(wantsVoice: boolean) {
    await run(async () => {
      const created = await post<Interview>("/interviews", config, {
        headers: { "Idempotency-Key": createKey.current },
      });
      accept(created);
      setVoice(wantsVoice);
      const started = await post<Interview>(`/interviews/${created.id}/start`);
      accept(started);
      setPage("interview");
      location.hash = `interview/${created.id}`;
      createKey.current = crypto.randomUUID();
    });
  }
  async function answer(text: string, skipped = false, finish = false) {
    const current = sessionRef.current;
    if (!current) return;
    if (!answerKey.current || answerKey.current.text !== text)
      answerKey.current = { text, id: crypto.randomUUID() };
    await run(async () => {
      let next = await post<Interview>(`/interviews/${current.id}/turns`, {
        text,
        skipped,
        finish,
        clientTurnId: answerKey.current!.id,
        expectedVersion: current.stateVersion,
      });
      answerKey.current = null;
      if (finish && next.status === "active")
        next = await post<Interview>(`/interviews/${next.id}/control`, {
          action: "finish",
          expectedVersion: next.stateVersion,
        });
      accept(next);
    });
  }
  async function openSession(selected: Interview) {
    accept(selected);
    const target = ["ready", "active", "paused"].includes(selected.status)
      ? "interview"
      : "report";
    if (selected.status === "ready")
      await run(async () =>
        accept(await post<Interview>(`/interviews/${selected.id}/start`)),
      );
    setVoice(false);
    setPage(target);
    location.hash = `${target}/${selected.id}`;
  }
  async function remove() {
    if (!deleteId) return;
    await run(async () => {
      await api(deleteId === "all" ? "/history" : `/interviews/${deleteId}`, {
        method: "DELETE",
      });
      setSessions(await api("/interviews"));
      if (session?.id === deleteId || deleteId === "all") setSession(null);
      setDeleteId(null);
    });
  }

  const active = sessions.find((s) =>
    ["ready", "active", "paused"].includes(s.status),
  );
  const closed = sessions.filter((s) => s.status === "completed" && !!s.report);
  return (
    <div className={`app-shell ${page === "interview" ? "room-mode" : ""}`}>
      <a
        href="#main"
        className="skip-link"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main")?.focus();
        }}
      >
        К содержимому
      </a>
      <aside className={`sidebar ${menuOpen ? "open" : ""}`}>
        <a
          href="#"
          className="brand"
          onClick={(e) => {
            e.preventDefault();
            void navigate("setup");
          }}
        >
          <span className="brand-symbol">К</span>
          <span>
            КОНТУР<small>ТРЕНАЖЁР ИНТЕРВЬЮ</small>
          </span>
        </a>
        <div className="workspace-label">ЛИЧНОЕ ПРОСТРАНСТВО</div>
        <nav className="main-nav" aria-label="Основная навигация">
          <button
            className={
              ["setup", "preflight", "interview"].includes(page)
                ? "selected"
                : ""
            }
            onClick={() => void navigate("setup")}
          >
            <Plus size={19} />
            Новая тренировка
            <ChevronRight size={14} />
          </button>
          <button
            className={
              page === "history" || page === "report" ? "selected" : ""
            }
            onClick={() => void navigate("history")}
          >
            <History size={19} />
            История
            {sessions.length > 0 && (
              <span className="nav-count">{sessions.length}</span>
            )}
          </button>
          <button
            className={page === "progress" ? "selected" : ""}
            onClick={() => void navigate("progress")}
          >
            <BarChart3 size={19} />
            Мой прогресс
          </button>
        </nav>
        {active && (
          <button
            className="resume-card"
            onClick={() => void openSession(active)}
          >
            <span>НЕЗАВЕРШЁННАЯ ТРЕНИРОВКА</span>
            <strong>{roleTitle(active.config)}</strong>
            <small>
              {active.config.grade} · {active.turns.length} ответов
            </small>
            <span>
              Продолжить <ChevronRight size={14} />
            </span>
          </button>
        )}
        <div className="sidebar-bottom">
          <div className="sidebar-note">
            <AudioLines size={20} />
            <p>
              Практика меняет
              <br />
              разговор.
            </p>
            <small>Один ответ за раз.</small>
          </div>
          <button
            className={page === "settings" ? "selected" : ""}
            onClick={() => void navigate("settings")}
          >
            <Settings2 size={18} />
            Данные и подключение
          </button>
          <div className="guest-profile">
            <span>ВЫ</span>
            <div>
              Гостевой профиль<small>История в этом браузере</small>
            </div>
            <ShieldCheck size={16} />
          </div>
        </div>
      </aside>
      {menuOpen && (
        <button
          className="sidebar-backdrop"
          onClick={() => setMenuOpen(false)}
          aria-label="Закрыть меню"
        />
      )}
      <div className="main-shell">
        <header className="topbar">
          <div>
            <button
              className="icon-button mobile-menu"
              aria-label="Открыть меню"
              onClick={() => setMenuOpen(!menuOpen)}
            >
              <Menu size={21} />
            </button>
            <span className="breadcrumb-parent">Рабочая среда</span>
            <ChevronRight size={13} />
            <span>{titles[page]}</span>
          </div>
          <div>
            <span className="format-tag">
              <AudioLines size={15} />
              Голосовой тренажёр
            </span>
            <button
              className="icon-button"
              aria-label="Как пользоваться тренажёром"
              onClick={() => setHelp(true)}
            >
              <CircleHelp size={19} />
            </button>
          </div>
        </header>
        {capabilities?.mode === "demo" && (
          <div className="demo-banner">
            <span>
              <span className="demo-indicator" />
              Демо-режим
            </span>
            <p>
              Попробуйте сценарий. Настоящие ответы ИИ и голос появятся после
              подключения модели.
            </p>
            <button onClick={() => void navigate("settings")}>
              Подключение
              <ChevronRight size={13} />
            </button>
          </div>
        )}
        {capabilities && !capabilities.ready && (
          <div className="global-notice">
            <Notice tone="error">
              Модель не подключена. Проверьте серверное подключение в
              настройках. История доступна.
            </Notice>
          </div>
        )}
        <main id="main" tabIndex={-1} className={`main-content page-${page}`}>
          {error && (
            <div className="global-error">
              <Notice tone="error">{error}</Notice>
              <button
                className="icon-button"
                aria-label="Закрыть сообщение"
                onClick={() => setError("")}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {loading ? (
            <div className="loading-screen">
              <span className="loading-spinner" />
              Открываем рабочее пространство…
            </div>
          ) : (
            <>
              {page === "setup" && (
                <Setup
                  config={config}
                  onChange={updateConfig}
                  onContinue={() => setPage("preflight")}
                  disabled={busy || !capabilities?.ready}
                />
              )}
              {page === "preflight" && capabilities && (
                <Preflight
                  config={config}
                  capabilities={capabilities}
                  busy={busy}
                  onStart={(voice) => void start(voice)}
                  onBack={() => setPage("setup")}
                />
              )}
              {page === "interview" && session && (
                <InterviewRoom
                  session={session}
                  busy={busy}
                  voice={voice}
                  onAnswer={answer}
                  onControl={control}
                  onNext={() =>
                    run(async () =>
                      accept(await post(`/interviews/${session.id}/next`)),
                    )
                  }
                />
              )}
              {page === "report" && session && (
                <ReportView
                  session={session}
                  busy={busy}
                  onNew={() => void navigate("setup")}
                  onEdit={(turnId, text) =>
                    run(async () =>
                      accept(
                        await api<Interview>(
                          `/interviews/${session.id}/turns/${turnId}/transcript`,
                          {
                            method: "PATCH",
                            body: JSON.stringify({
                              text,
                              expectedVersion: session.stateVersion,
                            }),
                          },
                        ),
                      ),
                    )
                  }
                  onRetry={(turnId) =>
                    run(async () => {
                      const next = await post<Interview>(
                        `/interviews/${session.id}/retries`,
                        { turnId },
                      );
                      accept(next);
                      setPage("interview");
                      setVoice(false);
                      location.hash = `interview/${next.id}`;
                    })
                  }
                  onRetryReport={() =>
                    run(async () =>
                      accept(
                        await post(`/interviews/${session.id}/report/retry`),
                      ),
                    )
                  }
                />
              )}
              {page === "history" && (
                <>
                  <div className="list-heading">
                    <div>
                      <div className="eyebrow">ВАША ПРАКТИКА</div>
                      <h1>Каждый разговор — опыт.</h1>
                      <p>Возвращайтесь к ответам и замечайте, что меняется.</p>
                    </div>
                    <button
                      className="button primary"
                      onClick={() => void navigate("setup")}
                    >
                      <Plus size={17} />
                      Новая тренировка
                    </button>
                  </div>
                  {!sessions.length ? (
                    <Empty
                      icon={<History size={30} />}
                      title="Здесь появятся ваши тренировки"
                      description="Первое собеседование — точка отсчёта. Выберите роль и попробуйте."
                      action={() => void navigate("setup")}
                    />
                  ) : (
                    <div className="history-list">
                      {sessions.map((item) => (
                        <article key={item.id}>
                          <button
                            className="history-open"
                            onClick={() => void openSession(item)}
                          >
                            <div className="history-icon">
                              <FileText size={21} />
                            </div>
                            <div>
                              <h2>
                                {roleTitle(item.config)}{" "}
                                <span>/ {item.config.grade}</span>
                              </h2>
                              <p>
                                {new Date(item.createdAt).toLocaleDateString(
                                  "ru-RU",
                                  { day: "numeric", month: "long" },
                                )}{" "}
                                · {difficulties[item.config.difficulty]} ·{" "}
                                {personas[item.config.persona]}
                                {item.retryOf ? " · Повтор вопроса" : ""}
                              </p>
                            </div>
                            <div className="history-status">
                              <Pill>
                                {item.mode === "demo" ? "Демо · " : ""}
                                {item.status === "completed"
                                  ? "Разбор готов"
                                  : item.status === "reviewing"
                                    ? "Формируется разбор"
                                    : item.status === "review_failed"
                                      ? "Ошибка разбора"
                                      : "Продолжить"}
                              </Pill>
                              <span>
                                {item.turns.length} ответов ·{" "}
                                {formatTime(elapsed(item))}
                              </span>
                            </div>
                            <ChevronRight size={17} />
                          </button>
                          <button
                            className="icon-button delete-button"
                            aria-label={`Удалить тренировку ${roleTitle(item.config)}`}
                            onClick={() => setDeleteId(item.id)}
                          >
                            <Trash2 size={16} />
                          </button>
                        </article>
                      ))}
                    </div>
                  )}
                </>
              )}
              {page === "progress" && (
                <>
                  <div className="list-heading">
                    <div>
                      <div className="eyebrow">ОТ ОТВЕТА К НАВЫКУ</div>
                      <h1>Прогресс с основанием.</h1>
                      <p>
                        Сравниваем одинаковые роли, грейды, сложность и рубрику.
                      </p>
                    </div>
                  </div>
                  {closed.length ? (
                    <div className="progress-content">
                      {closed[0].mode === "demo" && (
                        <Notice>
                          Демо-сессии не оцениваются и не создают искусственный
                          прогресс.
                        </Notice>
                      )}
                      <div className="progress-label">
                        <h2>
                          {roleTitle(closed[0].config)} /{" "}
                          {closed[0].config.grade}
                        </h2>
                        <Pill>{difficulties[closed[0].config.difficulty]}</Pill>
                      </div>
                      {skills.map((skill) => {
                        const recent = closed[0];
                        const previous = closed
                          .slice(1)
                          .find((s) => comparable(s, recent));
                        const currentScore = recent.report!.skillScores.find(
                          (s) => s.id === skill.id,
                        )?.score;
                        const previousScore =
                          previous?.report!.skillScores.find(
                            (s) => s.id === skill.id,
                          )?.score;
                        return (
                          <div className="progress-skill" key={skill.id}>
                            <div>
                              <h3>{skill.title}</h3>
                              <p>
                                {currentScore == null
                                  ? "Навык ещё не оценён"
                                  : previousScore == null
                                    ? "Пока нет второй сопоставимой оценки"
                                    : `Было ${previousScore} · Сейчас ${currentScore}`}
                              </p>
                            </div>
                            <div className="progress-bars">
                              <div
                                style={{ width: `${previousScore || 0}%` }}
                              />
                              <div style={{ width: `${currentScore || 0}%` }} />
                            </div>
                            <strong>{currentScore ?? "—"}</strong>
                          </div>
                        );
                      })}
                      <button
                        className="button secondary"
                        onClick={() => void openSession(closed[0])}
                      >
                        Ответы, на которых основан разбор
                      </button>
                    </div>
                  ) : (
                    <Empty
                      icon={<BarChart3 size={30} />}
                      title="Сначала — первая тренировка"
                      description="После собеседования здесь появятся проверенные навыки. Для динамики нужны две сопоставимые оценки."
                      action={() => void navigate("setup")}
                    />
                  )}
                </>
              )}
              {page === "settings" && (
                <>
                  <div className="list-heading">
                    <div>
                      <div className="eyebrow">ПОД ВАШИМ КОНТРОЛЕМ</div>
                      <h1>Данные и подключение.</h1>
                      <p>
                        Что работает сейчас и что сохраняется после разговора.
                      </p>
                    </div>
                  </div>
                  <section className="settings-card">
                    <h2>Интервьюер</h2>
                    <div className="settings-line">
                      <span>Режим</span>
                      <Pill
                        tone={capabilities?.mode === "live" ? "accent" : ""}
                      >
                        {capabilities?.mode === "live"
                          ? "Настоящая модель"
                          : "Демонстрационный сценарий"}
                      </Pill>
                    </div>
                    <div className="settings-line">
                      <span>Модель</span>
                      <strong>{capabilities?.model}</strong>
                    </div>
                    <div className="settings-line">
                      <span>Потоковый голос</span>
                      <strong>
                        {capabilities?.voiceReady
                          ? "Настроен · требуется проверка вызовом"
                          : "Не подключён"}
                      </strong>
                    </div>
                    <p className="field-note">
                      Настройка серверного подключения описана в README проекта.
                      API-ключи вводятся только в серверном файле окружения;
                      браузер их не получает.
                    </p>
                    {capabilities?.missing.length ? (
                      <Notice tone="error">
                        Не настроено: {capabilities.missing.join(", ")}
                      </Notice>
                    ) : null}
                  </section>
                  <section className="settings-card">
                    <h2>Ваши данные</h2>
                    <p>
                      Аудиозапись не сохраняется. На сервере хранятся
                      расшифровки, параметры и разборы до 90 дней. В live-режиме
                      голос и текст передаются внешним ИИ-провайдерам.
                    </p>
                    <p className="field-note">
                      Гостевая история привязана к этому браузеру. Очистка
                      cookie лишит доступа к ней. Синхронизация между
                      устройствами пока недоступна.
                    </p>
                    <div className="settings-line">
                      <span>Сохранено тренировок</span>
                      <strong>{sessions.length}</strong>
                    </div>
                    <button
                      className="button danger"
                      disabled={!sessions.length || busy}
                      onClick={() => setDeleteId("all")}
                    >
                      <Trash2 size={16} />
                      Удалить всю историю
                    </button>
                  </section>
                </>
              )}
            </>
          )}
        </main>
        <footer className="app-footer">
          <span>
            КОНТУР <i />
            Практика перед важным разговором
          </span>
          <span>Один ответ за раз.</span>
        </footer>
      </div>
      {deleteId && (
        <Dialog
          title={
            deleteId === "all" ? "Удалить всю историю?" : "Удалить тренировку?"
          }
          onClose={() => setDeleteId(null)}
        >
          <p>
            Будут удалены ответы, разборы и связанные оценки. Восстановить их не
            получится.
          </p>
          <div className="dialog-actions">
            <button
              className="button danger"
              disabled={busy}
              onClick={() => void remove()}
            >
              <Trash2 size={16} />
              Удалить
            </button>
            <button
              className="button secondary"
              onClick={() => setDeleteId(null)}
            >
              Оставить
            </button>
          </div>
        </Dialog>
      )}
      {help && (
        <Dialog
          title="Практика, похожая на собеседование"
          onClose={() => setHelp(false)}
        >
          <ol className="help-list">
            <li>Выберите должность, грейд и характер интервьюера.</li>
            <li>
              Отвечайте вслух в live-режиме или используйте текстовый ввод.
            </li>
            <li>Интервьюер уточняет детали ваших ответов.</li>
            <li>
              Завершите разговор, изучите пометки и повторите слабый ответ.
            </li>
          </ol>
          <p>
            Сложность определяет глубину вопросов, характер — подачу,
            стресс-режим — резкость формулировок. Оценка относится к ответам в
            тренировке.
          </p>
        </Dialog>
      )}
    </div>
  );
}
function Empty({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action: () => void;
}) {
  return (
    <div className="empty-state">
      {icon}
      <h2>{title}</h2>
      <p>{description}</p>
      <button className="button primary" onClick={action}>
        Начать тренировку
      </button>
    </div>
  );
}
