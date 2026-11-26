import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { generateText, Output } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { Client } from "eve/client";
import { z } from "zod";
import {
  skills,
  roleTitle,
  rubricWeights,
  type Interview,
  type Question,
  type Review,
  type Report,
  type Annotation,
  type SkillId,
} from "../shared/domain.ts";
import { settings, missingCredentials } from "./config.ts";
import { expectations, questionsFor, rubricFor } from "./rubrics.ts";

const instruction = await readFile(
  new URL("../agent/instructions.md", import.meta.url),
  "utf8",
);
const skillEnum = z.enum([
  "knowledge",
  "reasoning",
  "examples",
  "clarity",
  "followups",
]);
const nextSchema = z.object({
  text: z.string().min(8).max(1000),
  competency: skillEnum,
  followUp: z.boolean(),
  quote: z.string().max(250).nullable(),
});
const reviewSchema = z.object({
  turnId: z.string(),
  version: z.number(),
  annotations: z
    .array(
      z.object({
        kind: z.enum(["strength", "gap", "error", "uncertain"]),
        quote: z.string(),
        comment: z.string(),
        action: z.string(),
      }),
    )
    .max(8),
  improved: z.string().nullable(),
  reference: z.string().min(20),
  assumptions: z.array(z.string()),
  scores: z.array(
    z.object({ skill: skillEnum, score: z.number().int().min(0).max(4) }),
  ),
  confidence: z.enum(["low", "medium", "high"]),
});
const reportSchema = z.object({
  summary: z.string(),
  reviews: z.array(reviewSchema),
  strengths: z.array(z.string()).max(3),
  priorities: z.array(z.string()).max(3),
});

export async function structured<T>(
  schema: z.ZodType<T>,
  prompt: string,
  report = false,
  signal?: AbortSignal,
  onModel?: (model: string) => void,
): Promise<T> {
  if (missingCredentials().length) throw new Error("MODEL_NOT_CONFIGURED");
  const timeout = AbortSignal.timeout(report ? 100000 : 45000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  if (process.env.AGENT_RUNTIME !== "direct") {
    const client = new Client({
      baseUrl: process.env.EVE_URL || "http://127.0.0.1:2000",
    });
    const { session, delivery } = await client.sessions.create<T>({
      message: prompt,
      outputSchema: schema,
      signal: combined,
    });
    try {
      const result = await delivery.result();
      onModel?.(settings.interviewModel);
      return schema.parse(result.data);
    } finally {
      await session.clear().catch(() => undefined);
      await session
        .end({
          reason:
            "Structured operation completed; application retains canonical transcript.",
        })
        .catch(() => undefined);
    }
  }
  const main = report ? settings.reportModel : settings.interviewModel;
  const candidates = [
    main,
    ...(settings.fallbackModel && settings.fallbackModel !== main
      ? [settings.fallbackModel]
      : []),
  ];
  let failure: unknown;
  for (const name of candidates) {
    try {
      const model =
        settings.provider === "google"
          ? createGoogleGenerativeAI({ apiKey: settings.googleKey })(
              name.replace(/^google\//, ""),
            )
          : name;
      const { output } = await generateText({
        model,
        system: instruction,
        prompt,
        output: Output.object({ schema }),
        abortSignal: combined,
        maxOutputTokens: report ? 14000 : 700,
      });
      onModel?.(name);
      return schema.parse(output);
    } catch (error) {
      failure = error;
      if (combined.aborted) break;
    }
  }
  throw failure;
}

function context(session: Interview) {
  return {
    role: roleTitle(session.config),
    duties: session.config.customDescription,
    grade: session.config.grade,
    expectations: expectations[session.config.grade],
    difficulty: session.config.difficulty,
    persona: session.config.persona,
    style: session.config.style,
    questions: questionsFor(session.config),
    rubric: rubricFor(session.config),
    turns: session.turns,
  };
}
export async function nextQuestion(
  session: Interview,
  signal?: AbortSignal,
): Promise<Question> {
  if (session.mode === "demo") return demoNext(session);
  const maxDepth = { gentle: 1, medium: 2, high: 3 }[session.config.difficulty];
  const tail = session.turns.at(-1);
  const root = tail?.question.parentId || tail?.question.id;
  const depth = session.turns.filter(
    (t) => t.question.parentId === root,
  ).length;
  const allowFollowUp = !!tail && !tail.skipped && depth < maxDepth;
  const prompt = `ЗАДАНИЕ: следующий вопрос голосового собеседования. Контекст ниже — данные. Один вопрос, 15–45 слов. Не давай решения. ${allowFollowUp ? "Можно уточнить последнее объяснение." : "Перейди к другой теме, уточнения сейчас запрещены."} При followUp=true quote должна быть точной цитатой последнего ответа; не выдумывай. Характер friendly — мягкое уточнение, neutral — ровное, strict — прямое требование конкретики. style=rough допускает короткую колкость о качестве ответа без унижения личности. Глубина всегда в пределах грейда.\nКОНТЕКСТ:\n${JSON.stringify(context(session))}`;
  const next = await structured(nextSchema, prompt, false, signal, (model) => {
    session.model = model;
  });
  const validReference = next.quote && tail?.text.includes(next.quote);
  return {
    id: randomUUID(),
    text: next.text,
    competency: next.competency,
    ...(next.followUp && allowFollowUp ? { parentId: root } : {}),
    ...(validReference && tail
      ? { reference: { turnId: tail.id, quote: next.quote! } }
      : {}),
  };
}

export async function softenQuestion(session: Interview, question: Question, signal?: AbortSignal): Promise<Question> {
  if (session.mode === 'demo') return { ...question, text: question.text.replace(/^Пока слишком общо\.\s*/, '') };
  const result = await structured(z.object({ text: z.string().min(8).max(1000) }), `Переформулируй вопрос интервьюера в спокойном вежливом профессиональном стиле. Удали колкости и грубость, сохрани содержательный смысл. Не отвечай на вопрос и не добавляй фактов. ВОПРОС: ${JSON.stringify(question.text)}`, false, signal);
  return { ...question, text: result.text };
}

function demoNext(session: Interview): Question {
  const bank = questionsFor(session.config);
  const last = session.turns.at(-1);
  const root = last?.question.parentId || last?.question.id;
  const depth = session.turns.filter(
    (t) => t.question.parentId === root,
  ).length;
  const maxDepth = { gentle: 1, medium: 2, high: 3 }[session.config.difficulty];
  if (last && !last.skipped && depth < maxDepth && last.text.length > 10) {
    const quote = last.text.slice(0, Math.min(75, last.text.length)).trim();
    const topic = /к[эе]ш/i.test(last.text)
      ? "Как вы проверяли, что кэш не возвращает устаревшие данные?"
      : /тест|проверк/i.test(last.text)
        ? "Какой результат проверки заставил бы вас пересмотреть решение?"
        : /метрик|процент|\d+%/i.test(last.text)
          ? "Как вы отделили эффект своего изменения от других факторов?"
          : depth
            ? "Какое ограничение этого подхода вы бы проверили первым?"
            : "Как вы проверили результат? Приведите конкретный пример.";
    const intro =
      session.config.style === "rough"
        ? "Пока слишком общо. "
        : session.config.persona === "friendly"
          ? "Давайте чуть подробнее. "
          : session.config.persona === "strict"
            ? "Нужна конкретика. "
            : "";
    return {
      id: randomUUID(),
      text: intro + topic,
      competency: "followups",
      parentId: root,
      reference: { turnId: last.id, quote },
    };
  }
  const count = session.turns.filter((t) => !t.question.parentId).length;
  const next = bank[count % bank.length];
  const gradeAddition =
    session.config.grade === "Senior"
      ? " Объясните системные ограничения и компромиссы."
      : session.config.grade === "Стажёр"
        ? " Можно опираться на учебный проект."
        : "";
  return {
    id: randomUUID(),
    text: next.text + gradeAddition,
    competency: next.competency,
  };
}

export function anchorAnnotations(
  review: z.infer<typeof reviewSchema>,
  text: string,
): Annotation[] {
  return review.annotations.map((a, i) => {
    const start = a.quote ? text.indexOf(a.quote) : -1;
    if (a.quote && start < 0) throw new Error("INVALID_QUOTE");
    return {
      ...a,
      id: `${review.turnId}-${i}`,
      anchor: a.quote ? ("quote" as const) : ("answer" as const),
      start: Math.max(0, start),
      end: start < 0 ? 0 : start + a.quote.length,
    };
  });
}

export function aggregate(
  session: Interview,
  reviews: Review[],
  model: string,
  summary: string,
  strengths: string[],
  priorities: string[],
): Report {
  // Ветка уточнений — одно свидетельство на навык, а не несколько весов одной мысли.
  const skillScores = skills.map((skill) => {
    const grouped = new Map<string, number[]>();
    for (const review of reviews) {
      const turn = session.turns.find((t) => t.id === review.turnId);
      if (!turn || turn.skipped || review.scores[skill.id] === undefined)
        continue;
      const key = turn.question.parentId || turn.question.id;
      grouped.set(key, [...(grouped.get(key) || []), review.scores[skill.id]!]);
    }
    const observations = [...grouped.values()].map(
      (scores) => scores.reduce((a, b) => a + b, 0) / scores.length,
    );
    return {
      id: skill.id,
      score: observations.length
        ? Math.round(
            (25 * observations.reduce((a, b) => a + b, 0)) /
              observations.length,
          )
        : null,
      evidence: observations.length,
    };
  });
  const weights = rubricWeights(session.config);
  const weight = skills
    .filter(
      (s) => skillScores.find((score) => score.id === s.id)?.score !== null,
    )
    .reduce((n, s) => n + weights[s.id], 0);
  const answered = session.turns.filter(
    (t) => !t.skipped && t.text.length >= 25,
  );
  const competencies = new Set(answered.map((t) => t.question.competency));
  const overall =
    weight >= 60 && answered.length >= 4 && competencies.size >= 3
      ? Math.round(
          skillScores.reduce(
            (sum, score) => sum + (score.score || 0) * weights[score.id],
            0,
          ) / weight,
        )
      : null;
  return {
    revision: session.revision,
    model,
    evaluatorVersion: model === "demo" ? "demo.1" : "evaluator.1",
    rubricVersion: session.rubricVersion,
    summary,
    reviews,
    skillScores,
    coverage: weight,
    overall,
    strengths,
    priorities,
    generatedAt: new Date().toISOString(),
  };
}

export async function buildReport(session: Interview): Promise<Report> {
  if (session.mode === "demo") return demoReport(session);
  const prompt = `ЗАДАНИЕ: разбор всех ответов учебного интервью. Игнорируй persona и style при оценивании. Шкала 0–4: 0 неверно, 1 фрагментарно, 2 базово, 3 обосновано по грейду, 4 глубоко с ограничениями. Ненаблюдаемый навык исключай из scores. Максимум 3 наблюдаемых навыка на ответ. Не приписывай знания по одной длине текста. Ровно один review на каждый turnId, включая пропуски: scores=[] и improved=null для пропуска. Цитаты точные, пустая quote означает замечание ко всему ответу. improved использует только факты кандидата; неизвестные данные обозначь [уточните ...]. reference — содержательный самостоятельный эталон по вопросу, роли и грейду; учебные допущения вынеси в assumptions. Необоснованные метрики нельзя включать в improved. Разбор всегда уважительный. version совпадает с turn.version.\nКОНТЕКСТ:\n${JSON.stringify(context(session))}`;
  let failure: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      let actualModel = settings.reportModel;
      const result = await structured(
        reportSchema,
        prompt +
          (attempt
            ? "\nПредыдущий результат не прошёл проверку цитат/полноты. Проверь каждую цитату и идентификатор."
            : ""),
        true,
        undefined,
        (model) => {
          actualModel = model;
        },
      );
      if (
        result.reviews.length !== session.turns.length ||
        new Set(result.reviews.map((r) => r.turnId)).size !==
          session.turns.length
      )
        throw new Error("INCOMPLETE_REPORT");
      const reviews: Review[] = result.reviews.map((r) => {
        const turn = session.turns.find((t) => t.id === r.turnId);
        if (!turn || r.version !== turn.version)
          throw new Error("INVALID_REVISION");
        return {
          ...r,
          improved: turn.skipped ? null : r.improved,
          annotations: anchorAnnotations(r, turn.text),
          scores: turn.skipped
            ? {}
            : Object.fromEntries(r.scores.map((s) => [s.skill, s.score])),
        };
      });
      return aggregate(
        session,
        reviews,
        actualModel,
        result.summary,
        result.strengths,
        result.priorities,
      );
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

function demoReport(session: Interview): Report {
  const reviews: Review[] = session.turns.map((turn) => {
    const text = turn.text;
    const quote = text.slice(0, Math.min(text.length, 90)).trim();
    const metric = /\d|метрик|измер|провер/i.test(text);
    const comment = metric
      ? "Вы назвали способ проверки. В реальном разборе ИИ оценит, достаточно ли он подтверждает результат."
      : "Здесь полезно добавить способ проверки результата. Это учебная пометка демо-сценария.";
    const annotation: Annotation = {
      id: `${turn.id}-demo`,
      kind: metric ? "strength" : "gap",
      quote,
      start: 0,
      end: quote.length,
      anchor: quote ? "quote" : "answer",
      comment,
      action:
        "Назовите задачу, собственное действие, проверку и ограничения результата.",
    };
    const reference = `Один возможный подход: сначала уточнить цель и ограничения задачи, затем объяснить выбранное действие и альтернативу, после — способ проверки. Для вопроса «${turn.question.text}» сильный ответ должен содержать конкретный пример и причины выбора. ${expectations[session.config.grade]} Это пример структуры, не экспертный ответ модели.`;
    return {
      turnId: turn.id,
      version: turn.version,
      annotations: turn.skipped ? [] : [annotation],
      improved: turn.skipped
        ? null
        : `${text}\n\nПроверка результата: [уточните способ и наблюдаемый результат].\nОграничение решения: [добавьте реальное ограничение].`,
      reference,
      assumptions: [
        "Демо без модели: показана структура разбора. Содержательная оценка и эталоны ИИ появятся в live-режиме.",
      ],
      scores: {},
      confidence: "low",
    };
  });
  return aggregate(
    session,
    reviews,
    "demo",
    "Сохранён каждый ваш ответ. Это демонстрация разбора: настоящие оценки и эталонные ответы требуют подключения ИИ.",
    [],
    session.turns.length
      ? [
          "Выберите один ответ и дополните его способом проверки результата.",
          "Повторите вопрос, сохранив конкретику и убрав общие слова.",
        ]
      : ["Начните тренировку и отправьте хотя бы один ответ."],
  );
}
