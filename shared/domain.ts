import { z } from "zod";

export const grades = ["Стажёр", "Junior", "Middle", "Senior"] as const;
export const difficulties = {
  gentle: "Щадящий",
  medium: "Средний",
  high: "Высокий",
} as const;
export const personas = {
  friendly: "Дружелюбный",
  neutral: "Нейтральный",
  strict: "Строгий",
} as const;
export const skills = [
  { id: "knowledge", title: "Предметные знания" },
  { id: "reasoning", title: "Аргументация" },
  { id: "examples", title: "Практические примеры" },
  { id: "clarity", title: "Ясность ответа" },
  { id: "followups", title: "Работа с уточнениями" },
] as const;
export type SkillId = (typeof skills)[number]["id"];

export const roles = [
  {
    id: "frontend",
    title: "Frontend-разработчик",
    short: "Frontend",
    area: "Разработка",
    topics: [
      "Браузер и JavaScript",
      "Архитектура интерфейса",
      "Производительность",
      "Тестирование",
    ],
  },
  {
    id: "backend",
    title: "Backend-разработчик",
    short: "Backend",
    area: "Разработка",
    topics: ["API и данные", "Надёжность", "Архитектура", "Наблюдаемость"],
  },
  {
    id: "qa",
    title: "QA-инженер",
    short: "QA",
    area: "Качество",
    topics: ["Тест-дизайн", "Риски и приоритеты", "Автоматизация", "Дефекты"],
  },
  {
    id: "product",
    title: "Product Manager",
    short: "Product",
    area: "Продукт",
    topics: ["Проблема пользователя", "Метрики", "Гипотезы", "Приоритеты"],
  },
  {
    id: "design",
    title: "UX/UI-дизайнер",
    short: "UX/UI",
    area: "Дизайн",
    topics: ["Исследования", "Сценарии", "Доступность", "Проверка решения"],
  },
] as const;

export const configSchema = z
  .object({
    role: z.enum(["frontend", "backend", "qa", "product", "design", "custom"]),
    customRole: z.string().trim().max(120).default(""),
    customDescription: z.string().trim().max(2000).default(""),
    grade: z.enum(grades),
    difficulty: z.enum(["gentle", "medium", "high"]),
    persona: z.enum(["friendly", "neutral", "strict"]),
    style: z.enum(["polite", "rough"]),
    roughAccepted: z.boolean().default(false),
    duration: z.union([z.literal(10), z.literal(20), z.literal(30)]),
  })
  .superRefine((value, ctx) => {
    if (
      value.role === "custom" &&
      (value.customRole.length < 2 || value.customDescription.length < 15)
    )
      ctx.addIssue({
        code: "custom",
        message:
          "Укажите должность и опишите основные задачи (от 15 символов).",
        path: ["customRole"],
      });
    if (value.style === "rough" && !value.roughAccepted)
      ctx.addIssue({
        code: "custom",
        message: "Подтвердите выбор грубого стиля.",
        path: ["roughAccepted"],
      });
  });
export type InterviewConfig = z.infer<typeof configSchema>;
export const defaultConfig: InterviewConfig = {
  role: "frontend",
  customRole: "",
  customDescription: "",
  grade: "Junior",
  difficulty: "medium",
  persona: "neutral",
  style: "polite",
  roughAccepted: false,
  duration: 20,
};
export function roleTitle(config: InterviewConfig) {
  return config.role === "custom"
    ? config.customRole
    : roles.find((r) => r.id === config.role)!.title;
}

export function rubricWeights(
  config: InterviewConfig,
): Record<SkillId, number> {
  const weights = {
    Стажёр: {
      knowledge: 30,
      reasoning: 15,
      examples: 20,
      clarity: 25,
      followups: 10,
    },
    Junior: {
      knowledge: 35,
      reasoning: 20,
      examples: 20,
      clarity: 15,
      followups: 10,
    },
    Middle: {
      knowledge: 25,
      reasoning: 30,
      examples: 20,
      clarity: 15,
      followups: 10,
    },
    Senior: {
      knowledge: 20,
      reasoning: 35,
      examples: 20,
      clarity: 10,
      followups: 15,
    },
  }[config.grade];
  if (config.role === "product") {
    weights.knowledge -= 5;
    weights.reasoning += 5;
  }
  if (config.role === "design") {
    weights.knowledge -= 5;
    weights.examples += 5;
  }
  if (config.role === "qa") {
    weights.knowledge += 5;
    weights.reasoning -= 5;
  }
  return weights;
}

export interface Question {
  id: string;
  text: string;
  competency: SkillId;
  parentId?: string;
  reference?: { turnId: string; quote: string };
}
export interface Turn {
  id: string;
  question: Question;
  text: string;
  originalText: string;
  version: number;
  skipped: boolean;
  createdAt: string;
  hintUsed: boolean;
}
export type SessionStatus =
  "ready" | "active" | "paused" | "reviewing" | "completed" | "review_failed";
export interface Annotation {
  id: string;
  kind: "strength" | "gap" | "error" | "uncertain";
  quote: string;
  start: number;
  end: number;
  anchor: "quote" | "answer";
  comment: string;
  action: string;
}
export interface Review {
  turnId: string;
  version: number;
  annotations: Annotation[];
  improved: string | null;
  reference: string;
  assumptions: string[];
  scores: Partial<Record<SkillId, number>>;
  confidence: "low" | "medium" | "high";
}
export interface Report {
  revision: number;
  model: string;
  evaluatorVersion: string;
  rubricVersion: string;
  summary: string;
  reviews: Review[];
  skillScores: { id: SkillId; score: number | null; evidence: number }[];
  coverage: number;
  overall: number | null;
  strengths: string[];
  priorities: string[];
  generatedAt: string;
}
export interface Interview {
  id: string;
  config: InterviewConfig;
  mode: "demo" | "live";
  status: SessionStatus;
  createdAt: string;
  startedAt: string | null;
  activeSince: number | null;
  elapsedMs: number;
  stateVersion: number;
  revision: number;
  generation: number;
  calls: number;
  currentQuestion: Question | null;
  turns: Turn[];
  report: Report | null;
  error?: string;
  retryOf?: { sessionId: string; turnId: string };
  rubricVersion: string;
  model: string;
}
export interface Capabilities {
  mode: "demo" | "live";
  ready: boolean;
  voiceReady: boolean;
  model: string;
  missing: string[];
  storage: string;
}
export function elapsed(session: Interview) {
  return (
    session.elapsedMs +
    (session.status === "active" && session.activeSince
      ? Math.max(0, Date.now() - session.activeSince)
      : 0)
  );
}
export function comparable(a: Interview, b: Interview) {
  return (
    a.mode === b.mode &&
    a.config.role !== "custom" &&
    a.config.role === b.config.role &&
    a.config.grade === b.config.grade &&
    a.config.difficulty === b.config.difficulty &&
    a.rubricVersion === b.rubricVersion &&
    a.report?.evaluatorVersion === b.report?.evaluatorVersion
  );
}
