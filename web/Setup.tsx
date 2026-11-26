import { useState } from "react";
import {
  AudioLines,
  Check,
  ChevronDown,
  Clock3,
  Headphones,
  Layers3,
  Mic,
  ShieldCheck,
  SlidersHorizontal,
  Sparkle,
  Target,
  Volume2,
} from "lucide-react";
import {
  difficulties,
  grades,
  personas,
  roles,
  type InterviewConfig,
} from "../shared/domain.ts";
import { Signal, Pill } from "./components.tsx";
import { speakDemo } from "./audio.ts";

const difficultyNotes = {
  gentle: "Время подумать, понятные вопросы и помощь по запросу.",
  medium: "Практические ситуации, уточнения и проверка аргументов.",
  high: "Неопределённость, контрпримеры и сложные компромиссы.",
};
export const personaQuotes = {
  friendly:
    "Вы упомянули интересное решение. Давайте подробнее: как вы проверили, что оно сработало?",
  neutral:
    "Вы назвали результат. Какие показатели сравнивали до и после изменения?",
  strict:
    "«Стало лучше» — слишком общо. Какое измерение подтверждает этот результат?",
};
const personaNotes = {
  friendly: "Поддерживает. Помогает раскрыть мысль.",
  neutral: "Слушает. Уточняет. Держит фокус.",
  strict: "Проверяет. Сомневается. Требует аргументов.",
};

export function Setup({
  config,
  onChange,
  onContinue,
  disabled,
}: {
  config: InterviewConfig;
  onChange: (config: InterviewConfig) => void;
  onContinue: () => void;
  disabled: boolean;
}) {
  const [customConfirmed, setCustomConfirmed] = useState(false);
  const [voiceNote, setVoiceNote] = useState("");
  const update = <K extends keyof InterviewConfig>(
    key: K,
    value: InterviewConfig[K],
  ) => onChange({ ...config, [key]: value });
  const selectedRole = roles.find((r) => r.id === config.role);
  return (
    <>
      <div className="page-intro">
        <div>
          <div className="eyebrow">
            <span className="tiny-rule" /> НОВАЯ ТРЕНИРОВКА
          </div>
          <h1>
            Собеседование.
            <br />
            <span className="muted-title">На ваших условиях.</span>
          </h1>
          <p>Выберите роль и собеседника. Всё остальное — как в жизни.</p>
        </div>
        <div className="intro-meta">
          <Headphones size={18} />
          <span>
            Голосовой формат
            <br />
            <small>Компьютер и телефон</small>
          </span>
        </div>
      </div>
      <div className="setup-grid">
        <form
          className="setup-form"
          onSubmit={(e) => {
            e.preventDefault();
            onContinue();
          }}
        >
          <section className="form-section">
            <div className="section-title">
              <Layers3 size={18} />
              <h2>Ваша следующая роль</h2>
              <span className="section-caption">К чему готовимся</span>
            </div>
            <label className="field-label" htmlFor="role">
              Должность
            </label>
            <div className="select-wrap">
              <select
                id="role"
                value={config.role}
                onChange={(e) =>
                  update("role", e.target.value as InterviewConfig["role"])
                }
              >
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.title}
                  </option>
                ))}
                <option value="custom">Своя должность</option>
              </select>
              <ChevronDown size={17} />
            </div>
            {config.role === "custom" && (
              <div className="custom-fields">
                <label className="field-label" htmlFor="customRole">
                  Название должности
                </label>
                <input
                  id="customRole"
                  required
                  minLength={2}
                  maxLength={120}
                  value={config.customRole}
                  onChange={(e) => update("customRole", e.target.value)}
                  placeholder="Например, аналитик данных"
                />
                <label className="field-label" htmlFor="duties">
                  Основные задачи
                </label>
                <textarea
                  id="duties"
                  required
                  minLength={15}
                  maxLength={2000}
                  value={config.customDescription}
                  onChange={(e) => update("customDescription", e.target.value)}
                  placeholder="Что должен уметь специалист на этой должности?"
                />
                <p className="field-note">
                  Предварительная рубрика: предметные знания, аргументация,
                  примеры, ясность и работа с уточнениями. Вопросы будут
                  учитывать описание задач.
                </p>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={customConfirmed}
                    required
                    onChange={(e) => setCustomConfirmed(e.target.checked)}
                  />
                  Подходят эти направления проверки
                </label>
              </div>
            )}
            <fieldset>
              <legend>Грейд</legend>
              <div className="segments grades">
                {grades.map((grade) => (
                  <button
                    key={grade}
                    type="button"
                    aria-pressed={config.grade === grade}
                    className={config.grade === grade ? "selected" : ""}
                    onClick={() => update("grade", grade)}
                  >
                    {grade}
                  </button>
                ))}
              </div>
            </fieldset>
          </section>
          <section className="form-section">
            <div className="section-title">
              <SlidersHorizontal size={18} />
              <h2>Условия испытания</h2>
            </div>
            <fieldset>
              <legend>
                Сложность <span>Глубина вопросов, а не грубость</span>
              </legend>
              <div className="difficulty-options">
                {(
                  Object.keys(difficulties) as (keyof typeof difficulties)[]
                ).map((difficulty, i) => (
                  <button
                    type="button"
                    key={difficulty}
                    aria-pressed={config.difficulty === difficulty}
                    className={`difficulty-option ${config.difficulty === difficulty ? "selected" : ""}`}
                    onClick={() => update("difficulty", difficulty)}
                  >
                    <span className="difficulty-icon" aria-hidden="true">
                      {[0, 1, 2].map((n) => (
                        <i key={n} className={n <= i ? "on" : ""} />
                      ))}
                    </span>
                    {difficulties[difficulty]}
                    {config.difficulty === difficulty && <Check size={14} />}
                  </button>
                ))}
              </div>
              <p className="field-note">{difficultyNotes[config.difficulty]}</p>
            </fieldset>
            <fieldset>
              <legend>Характер интервьюера</legend>
              <div className="segments personas">
                {(Object.keys(personas) as (keyof typeof personas)[]).map(
                  (persona) => (
                    <button
                      key={persona}
                      type="button"
                      aria-pressed={config.persona === persona}
                      className={config.persona === persona ? "selected" : ""}
                      onClick={() => update("persona", persona)}
                    >
                      {personas[persona]}
                    </button>
                  ),
                )}
              </div>
            </fieldset>
            <div className="style-row">
              <div>
                <label htmlFor="rough" className="field-label">
                  Стресс-режим
                </label>
                <p className="field-note">
                  Резкий тон и колкости в адрес ответа
                </p>
              </div>
              <button
                type="button"
                id="rough"
                role="switch"
                aria-checked={config.style === "rough"}
                aria-label="Грубый стиль общения"
                className={`switch ${config.style === "rough" ? "on" : ""}`}
                onClick={() =>
                  onChange({
                    ...config,
                    style: config.style === "rough" ? "polite" : "rough",
                    roughAccepted: false,
                  })
                }
              >
                <span />
              </button>
            </div>
            {config.style === "rough" && (
              <div className="rough-consent">
                <p>«Пока это вода. Где конкретный пример?»</p>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    required
                    checked={config.roughAccepted}
                    onChange={(e) => update("roughAccepted", e.target.checked)}
                  />
                  Включить грубый стиль. Смогу смягчить тон в любой момент.
                </label>
              </div>
            )}
          </section>
          <section className="form-section duration-section">
            <div>
              <label className="field-label">
                <Clock3 size={16} />
                Длительность
              </label>
              <p className="field-note">Можно закончить раньше</p>
            </div>
            <div className="segments duration">
              {([10, 20, 30] as const).map((duration) => (
                <button
                  type="button"
                  key={duration}
                  aria-pressed={config.duration === duration}
                  className={config.duration === duration ? "selected" : ""}
                  onClick={() => update("duration", duration)}
                >
                  {duration}
                  <small> мин</small>
                </button>
              ))}
            </div>
          </section>
          <div className="form-footer">
            <div>
              <ShieldCheck size={17} />
              <span>
                Без камеры.
                <br />
                <small>Аудиозапись не сохраняется.</small>
              </span>
            </div>
            <button
              className="button primary"
              type="submit"
              disabled={disabled}
            >
              <Mic size={18} />
              Проверить микрофон
            </button>
          </div>
        </form>
        <aside className="setup-aside">
          <section className="interviewer-preview">
            <div className="preview-header">
              <span>ВАШ ИНТЕРВЬЮЕР</span>
              <AudioLines size={18} />
            </div>
            <div className="interviewer-monogram" aria-hidden="true">
              <span>
                {config.persona === "friendly"
                  ? "Д"
                  : config.persona === "strict"
                    ? "С"
                    : "Н"}
              </span>
              <i />
              <i />
            </div>
            <h2>{personas[config.persona]}</h2>
            <p className="persona-note">{personaNotes[config.persona]}</p>
            <Pill>
              {config.style === "rough" ? "Грубый стиль" : "Вежливый стиль"}
            </Pill>
            <div className="preview-quote">
              <span className="quote-mark">“</span>
              <p>{personaQuotes[config.persona]}</p>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  let began = false;
                  speakDemo(
                    personaQuotes[config.persona],
                    () => {
                      began = true;
                      setVoiceNote("Системный голос браузера");
                    },
                    () =>
                      setVoiceNote(
                        began
                          ? ""
                          : "Локальный русский голос недоступен. В live-режиме используется Gemini TTS.",
                      ),
                  );
                }}
              >
                <Volume2 size={15} />
                Послушать пример
              </button>
              {voiceNote && (
                <p className="field-note" role="status">
                  {voiceNote}
                </p>
              )}
            </div>
            <Signal />
            <div className="preview-bottom">
              <span>Подстраивается под ваши ответы</span>
              <span>ИИ</span>
            </div>
          </section>
          <section className="after-session">
            <h3>После разговора — ясность</h3>
            <div>
              <span className="benefit-icon">
                <Target size={17} />
              </span>
              <p>
                Точные пометки
                <small>Сильные стороны и пробелы прямо в ответах</small>
              </p>
            </div>
            <div>
              <span className="benefit-icon">
                <Layers3 size={17} />
              </span>
              <p>
                Сравнение с эталоном
                <small>Ваш ответ, улучшенная версия и пример ИИ</small>
              </p>
            </div>
            <div>
              <span className="benefit-icon">
                <Check size={17} />
              </span>
              <p>
                Понятный следующий шаг
                <small>Что улучшить перед реальным интервью</small>
              </p>
            </div>
          </section>
          <div className="topics">
            <span className="eyebrow">В ФОКУСЕ</span>
            <div>
              {(
                selectedRole?.topics || ["Ваши задачи", "Решения", "Результаты"]
              ).map((topic) => (
                <span key={topic}>{topic}</span>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}
