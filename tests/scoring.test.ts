import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { aggregate, anchorAnnotations } from "../server/agent.ts";
import {
  configSchema,
  defaultConfig,
  grades,
  type Interview,
  type Review,
} from "../shared/domain.ts";

describe("контракты оценки", () => {
  it("поддерживает 72 независимые комбинации", () => {
    let combinations = 0;
    for (const grade of grades)
      for (const difficulty of ["gentle", "medium", "high"])
        for (const persona of ["friendly", "neutral", "strict"])
          for (const style of ["polite", "rough"]) {
            expect(
              configSchema.safeParse({
                ...defaultConfig,
                grade,
                difficulty,
                persona,
                style,
                roughAccepted: style === "rough",
              }).success,
            ).toBe(true);
            combinations++;
          }
    expect(combinations).toBe(72);
  });
  it("отклоняет выдуманную цитату", () => {
    expect(() =>
      anchorAnnotations(
        {
          turnId: "1",
          version: 1,
          annotations: [
            {
              quote: "ускорил на 40%",
              kind: "strength",
              comment: "Не было сказано",
              action: "",
            },
          ],
          improved: "",
          reference: "Пример",
          assumptions: [],
          scores: [],
          confidence: "low",
        },
        "Я проверил результат.",
      ),
    ).toThrow("INVALID_QUOTE");
  });
  it("ставит пометку недостатка на весь ответ, не выдумывая цитату", () => {
    const annotation = anchorAnnotations(
      {
        turnId: "1",
        version: 1,
        annotations: [
          {
            quote: "",
            kind: "gap",
            comment: "Нет примера",
            action: "Приведите пример",
          },
        ],
        improved: "",
        reference: "Пример",
        assumptions: [],
        scores: [],
        confidence: "low",
      },
      "Короткий ответ.",
    )[0];
    expect(annotation.anchor).toBe("answer");
  });
  it("не увеличивает вес навыка за повтор одной мысли в уточнениях", () => {
    const root = randomUUID();
    const session = {
      revision: 1,
      rubricVersion: "1",
      config: defaultConfig,
      turns: [
        {
          id: "a",
          text: "Достаточно длинное основное объяснение задачи и результата.",
          skipped: false,
          question: { id: root, competency: "knowledge" },
        },
        {
          id: "b",
          text: "Ещё одно длинное объяснение того же подхода и результата.",
          skipped: false,
          question: { id: "next", parentId: root, competency: "knowledge" },
        },
      ],
    } as Interview;
    const reviews = [
      { turnId: "a", scores: { knowledge: 4 } },
      { turnId: "b", scores: { knowledge: 2 } },
    ] as Review[];
    const report = aggregate(session, reviews, "test", "", [], []);
    expect(report.skillScores[0].score).toBe(75);
    expect(report.skillScores[0].evidence).toBe(1);
    expect(report.overall).toBeNull();
    expect(report.coverage).toBe(35);
  });
});
