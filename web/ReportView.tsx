import { useEffect, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronRight,
  CircleAlert,
  FileText,
  MessageSquare,
  Pencil,
  RotateCcw,
  Target,
  TrendingUp,
} from "lucide-react";
import {
  difficulties,
  roleTitle,
  skills,
  type Annotation,
  type Interview,
  type Review,
} from "../shared/domain.ts";
import { Dialog, Notice, Pill, formatTime } from "./components.tsx";

const kindLabels = {
  strength: "Сильная сторона",
  gap: "Не хватает конкретики",
  error: "Фактическая ошибка",
  uncertain: "Нужно уточнить",
};
function AnnotatedText({
  text,
  annotations,
  onSelect,
  selected,
}: {
  text: string;
  annotations: Annotation[];
  onSelect: (a: Annotation) => void;
  selected: string | null;
}) {
  const sorted = annotations
    .filter(
      (a) => a.anchor === "quote" && text.slice(a.start, a.end) === a.quote,
    )
    .sort((a, b) => a.start - b.start);
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const a of sorted) {
    if (a.start < cursor) continue;
    parts.push(text.slice(cursor, a.start));
    parts.push(
      <button
        key={a.id}
        className={`annotation-mark ${a.kind} ${selected === a.id ? "chosen" : ""}`}
        aria-label={`${kindLabels[a.kind]}: ${a.quote}`}
        onClick={() => onSelect(a)}
      >
        {a.quote}
      </button>,
    );
    cursor = a.end;
  }
  parts.push(text.slice(cursor));
  return <div className="annotated-text">{parts}</div>;
}

export function ReportView({
  session,
  busy,
  onEdit,
  onRetry,
  onRetryReport,
  onNew,
}: {
  session: Interview;
  busy: boolean;
  onEdit: (turnId: string, text: string) => Promise<void>;
  onRetry: (turnId: string) => Promise<void>;
  onRetryReport: () => Promise<void>;
  onNew: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [tab, setTab] = useState<"mine" | "improved" | "reference">("mine");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const [compare, setCompare] = useState(false);
  const report = session.report;
  const stale = !!report && report.revision !== session.revision;
  const turn = session.turns[index];
  const review = report?.reviews.find((r) => r.turnId === turn?.id);
  const selected =
    review?.annotations.find((a) => a.id === selectedId) ||
    review?.annotations[0];
  useEffect(() => {
    setIndex(0);
    setTab("mine");
    setSelectedId(null);
  }, [session.id]);
  useEffect(() => {
    setSelectedId(null);
    setCompare(false);
    setTab("mine");
  }, [index]);
  const processing = session.status === "reviewing";
  return (
    <div className="report-page">
      <div className="report-heading">
        <div>
          <div className="eyebrow">ПОСЛЕ РАЗГОВОРА</div>
          <h1>Теперь — по существу.</h1>
          <p>
            {roleTitle(session.config)} · {session.config.grade} ·{" "}
            {difficulties[session.config.difficulty]}
          </p>
        </div>
        <button className="button secondary" onClick={onNew}>
          Новая тренировка
        </button>
      </div>
      {session.mode === "demo" && (
        <Notice>
          Это демонстрация структуры разбора. Оценки не выставляются,
          содержательные эталоны ИИ доступны после подключения модели.
        </Notice>
      )}
      {processing && (
        <Notice>
          <span className="loading-spinner" />
          {stale
            ? "Обновляем разбор после исправления. Предыдущие пометки временно недоступны."
            : "Формируем разбор сохранённых ответов. Можно оставить эту страницу — отчёт останется в истории."}
        </Notice>
      )}
      {session.status === "review_failed" && (
        <Notice tone="error">
          {session.error}
          <button
            className="text-button"
            disabled={busy}
            onClick={() => void onRetryReport()}
          >
            Повторить разбор
          </button>
        </Notice>
      )}
      {!processing && report && !stale && (
        <>
          <div className="report-overview">
            <div className="report-summary">
              <Pill tone="accent">
                {report.overall === null ? "ЧАСТИЧНЫЙ РАЗБОР" : "РАЗБОР ГОТОВ"}
              </Pill>
              <h2>{report.summary}</h2>
              <div className="report-facts">
                <span>
                  <MessageSquare size={15} />
                  {session.turns.filter((t) => !t.skipped).length} ответов
                </span>
                <span>
                  <FileText size={15} />
                  Покрытие {report.coverage}%
                </span>
                <span>{formatTime(session.elapsedMs)} в разговоре</span>
              </div>
            </div>
            <div className="overall-score">
              {report.overall !== null ? (
                <>
                  <strong>{report.overall}</strong>
                  <span>из 100</span>
                </>
              ) : (
                <>
                  <Target size={28} />
                  <strong className="no-score">Данных пока мало</strong>
                  <span>
                    {session.mode === "demo"
                      ? "В демо оценки отключены"
                      : "Недостаточно ответов для общей оценки"}
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="report-skills">
            {report.skillScores.map((score) => (
              <div key={score.id}>
                <span>{skills.find((s) => s.id === score.id)!.title}</span>
                <strong>
                  {score.score ?? "—"}
                  {score.score !== null && <small> / 100</small>}
                </strong>
                <div className="skill-track">
                  <i style={{ width: `${score.score || 0}%` }} />
                </div>
                <small>
                  {score.score === null
                    ? "Не оценено"
                    : `${score.evidence} наблюдений`}
                </small>
              </div>
            ))}
          </div>
          {!!report.priorities.length && (
            <section className="priorities">
              <div>
                <Target size={19} />
                <h2>На чём сосредоточиться</h2>
              </div>
              <ul>
                {report.priorities.map((priority, i) => (
                  <li key={i}>
                    <span>{i + 1}</span>
                    {priority}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      <section className="transcript-section">
        <div className="transcript-title">
          <h2>Разбор по ответам</h2>
          <span>
            {session.turns.length}{" "}
            {session.turns.length === 1 ? "вопрос" : "вопросов"}
          </span>
        </div>
        {!turn ? (
          <div className="empty-state">
            <MessageSquare size={30} />
            <h2>Пока нет ответов</h2>
            <p>
              Сессия завершена до первого ответа. Начните новую тренировку,
              чтобы получить разбор.
            </p>
            <button className="button primary" onClick={onNew}>
              Начать тренировку
            </button>
          </div>
        ) : (
          <div className="transcript-layout">
            <nav className="question-nav" aria-label="Вопросы собеседования">
              {session.turns.map((t, i) => (
                <button
                  key={t.id}
                  className={index === i ? "selected" : ""}
                  onClick={() => setIndex(i)}
                  aria-current={index === i ? "true" : undefined}
                >
                  <span>{String(i + 1).padStart(2, "0")}</span>
                  <div>
                    {t.question.parentId
                      ? "Уточнение"
                      : skills.find((s) => s.id === t.question.competency)
                          ?.title}
                    <small>{t.skipped ? "Пропущен" : t.question.text}</small>
                  </div>
                  <ChevronRight size={14} />
                </button>
              ))}
            </nav>
            <div className="answer-panel">
              <div className="answer-question">
                <span className="eyebrow">
                  ВОПРОС {index + 1}
                  {turn.question.parentId ? " · УТОЧНЕНИЕ" : ""}
                </span>
                <h3>{turn.question.text}</h3>
              </div>
              <div
                className="answer-tabs"
                role="tablist"
                aria-label="Варианты ответа"
              >
                {(
                  [
                    { key: "mine", title: "Мой ответ" },
                    { key: "improved", title: "Улучшенный" },
                    { key: "reference", title: "Эталон ИИ" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    role="tab"
                    id={`tab-${item.key}`}
                    aria-controls="answer-tabpanel"
                    aria-selected={tab === item.key}
                    disabled={item.key !== "mine" && (!review || stale)}
                    onClick={() => {
                      setTab(item.key);
                      setCompare(false);
                    }}
                  >
                    {item.title}
                  </button>
                ))}
              </div>
              <div
                id="answer-tabpanel"
                role="tabpanel"
                aria-labelledby={`tab-${tab}`}
                className="answer-content"
              >
                {tab === "mine" ? (
                  <>
                    {turn.skipped ? (
                      <p className="muted">
                        Вопрос пропущен. Ответ не оценивается.
                      </p>
                    ) : (
                      <AnnotatedText
                        text={turn.text}
                        annotations={stale ? [] : review?.annotations || []}
                        selected={selected?.id || null}
                        onSelect={(a) => setSelectedId(a.id)}
                      />
                    )}
                    {!turn.skipped && (
                      <button
                        className="text-button edit-button"
                        disabled={busy || processing}
                        onClick={() => {
                          setEditText(turn.text);
                          setEditing(true);
                        }}
                      >
                        <Pencil size={14} />
                        Исправить расшифровку
                      </button>
                    )}
                    {turn.version > 1 && (
                      <details className="original-transcript">
                        <summary>
                          Исходная расшифровка · исправлено {turn.version - 1}{" "}
                          раз
                        </summary>
                        <p>{turn.originalText}</p>
                      </details>
                    )}
                    {!stale && review?.annotations.length ? (
                      <div className="annotation-legend">
                        <span className="gap">Есть что улучшить</span>
                        <span className="strength">Сильный фрагмент</span>
                      </div>
                    ) : null}
                  </>
                ) : tab === "improved" ? (
                  <>
                    <Pill>НА ОСНОВЕ ВАШИХ ФАКТОВ</Pill>
                    <p className="response-text">
                      {review?.improved ||
                        "Улучшенный вариант недоступен: ответ на вопрос не был отправлен."}
                    </p>
                    <p className="field-note">
                      Заполнители в квадратных скобках нужно заменить реальными
                      фактами.
                    </p>
                  </>
                ) : (
                  <>
                    <Pill>ПРИМЕР ОЖИДАЕМОЙ ГЛУБИНЫ</Pill>
                    <p className="response-text">{review?.reference}</p>
                    <p className="field-note">
                      Это один возможный сильный ответ. Другие обоснованные
                      подходы тоже допустимы.
                    </p>
                    {review?.assumptions.length ? (
                      <div className="reference-assumptions">
                        <strong>Допущения примера</strong>
                        <ul>
                          {review.assumptions.map((assumption, i) => (
                            <li key={i}>{assumption}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
              {review && !stale && (
                <div className="answer-actions">
                  <button
                    className="button secondary small"
                    disabled={busy || processing}
                    onClick={() => void onRetry(turn.id)}
                  >
                    <RotateCcw size={15} />
                    Ответить ещё раз
                  </button>
                  <button
                    className="text-button"
                    onClick={() => setCompare(!compare)}
                  >
                    <BookOpen size={15} />
                    {compare ? "Скрыть сравнение" : "Сравнить ответы"}
                  </button>
                </div>
              )}
              {compare && review && (
                <div className="comparison">
                  <div>
                    <h4>Мой ответ</h4>
                    <p>{turn.text || "Пропущен"}</p>
                  </div>
                  <div>
                    <h4>Эталон ИИ</h4>
                    <p>{review.reference}</p>
                  </div>
                </div>
              )}
            </div>
            <aside className="annotation-panel">
              {selected && !stale ? (
                <>
                  <span className={`annotation-badge ${selected.kind}`}>
                    {selected.kind === "strength" ? (
                      <Check size={15} />
                    ) : (
                      <CircleAlert size={15} />
                    )}
                    {kindLabels[selected.kind]}
                  </span>
                  {selected.quote && (
                    <blockquote>«{selected.quote}»</blockquote>
                  )}
                  <p>{selected.comment}</p>
                  <div className="next-action">
                    <Target size={17} />
                    <div>
                      <strong>Что попробовать</strong>
                      <p>{selected.action}</p>
                    </div>
                  </div>
                  <button
                    className="text-button"
                    onClick={() => setTab("improved")}
                  >
                    Посмотреть улучшенный ответ
                  </button>
                  {(review?.annotations.length || 0) > 1 && (
                    <div className="all-annotations">
                      {review!.annotations.map((a) => (
                        <button
                          key={a.id}
                          className={selected.id === a.id ? "selected" : ""}
                          onClick={() => setSelectedId(a.id)}
                        >
                          {kindLabels[a.kind]}
                        </button>
                      ))}
                    </div>
                  )}
                  <small>
                    Уверенность:{" "}
                    {review?.confidence === "high"
                      ? "высокая"
                      : review?.confidence === "medium"
                        ? "средняя"
                        : "низкая"}
                  </small>
                </>
              ) : (
                <div className="annotation-empty">
                  <FileText size={25} />
                  <p>
                    {processing
                      ? "Пометки появятся после проверки ответов."
                      : turn.skipped
                        ? "Нет ответа для анализа. Эталон доступен во вкладке."
                        : "Выберите пометку в ответе, чтобы открыть объяснение."}
                  </p>
                </div>
              )}
            </aside>
          </div>
        )}
      </section>
      {report && (
        <div className="report-provenance">
          <ShieldCheckIcon />
          Рубрика {report.rubricVersion} ·{" "}
          {report.model === "demo" ? "Демо без ИИ" : report.model} · Разбор от{" "}
          {new Date(report.generatedAt).toLocaleString("ru-RU")}
        </div>
      )}
      {editing && turn && (
        <Dialog title="Исправить расшифровку" onClose={() => setEditing(false)}>
          <p>
            Исправьте ошибку распознавания. Исходный текст сохранится, а
            замечания и оценки будут пересчитаны.
          </p>
          <label className="sr-only" htmlFor="transcript-edit">
            Исправленный ответ
          </label>
          <textarea
            id="transcript-edit"
            className="edit-transcript"
            value={editText}
            maxLength={12000}
            onChange={(e) => setEditText(e.target.value)}
          />
          <div className="dialog-actions">
            <button
              className="button primary"
              disabled={busy || editText.trim().length < 2}
              onClick={async () => {
                await onEdit(turn.id, editText);
                setEditing(false);
              }}
            >
              Сохранить и пересчитать
            </button>
            <button className="text-button" onClick={() => setEditing(false)}>
              Отмена
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
function ShieldCheckIcon() {
  return <Check size={14} />;
}
