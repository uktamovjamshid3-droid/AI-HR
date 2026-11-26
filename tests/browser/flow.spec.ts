import { test, expect } from "@playwright/test";

test("настройка → ответ → разбор → исправление → повтор → удаление", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /На ваших условиях/ }),
  ).toBeVisible();
  await expect(page.getByText("Демо-режим", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: `artifacts/setup-${test.info().project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "Senior", exact: true }).click();
  await page.getByRole("button", { name: "Высокий", exact: true }).click();
  await page.getByRole("button", { name: "Строгий", exact: true }).click();
  await page.getByRole("switch", { name: "Грубый стиль общения" }).click();
  await page.getByRole("checkbox", { name: /Включить грубый стиль/ }).check();
  await page
    .getByRole("button", { name: "Проверить микрофон", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Продолжить текстом", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: /Расскажите об интерфейсе/ }),
  ).toBeVisible();
  await page
    .getByLabel("Ваш ответ", { exact: true })
    .fill(
      "Я разработал форму оформления заказа, добавил кэш запросов и проверил корректность на тестовых данных.",
    );
  await page
    .getByRole("button", { name: "Отправить ответ", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: /кэш не возвращает/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Смягчить тон", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Смягчить тон", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Пока слишком общо/ })).toHaveCount(0);
  await page.screenshot({
    path: `artifacts/interview-${test.info().project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "Пауза", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Можно выдохнуть." }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Продолжить", exact: true }).click();
  await page.getByRole("button", { name: "Завершить", exact: true }).click();
  await page
    .getByRole("button", { name: "Открыть разбор", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Теперь — по существу." }),
  ).toBeVisible();
  await expect(
    page.getByText("Данных пока мало", { exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Эталон ИИ" }).click();
  await expect(page.getByText(/Один возможный подход:/)).toBeVisible();
  await page.getByRole("tab", { name: "Мой ответ" }).click();
  await page
    .getByRole("button", { name: "Исправить расшифровку", exact: true })
    .click();
  await page
    .getByLabel("Исправленный ответ")
    .fill(
      "Я разработал форму заказа, добавил кэш и проверил срок его актуальности на тестовых данных.",
    );
  await page
    .getByRole("button", { name: "Сохранить и пересчитать", exact: true })
    .click();
  await expect(
    page.getByText("Исходная расшифровка · исправлено 1 раз"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Ответить ещё раз", exact: true }),
  ).toBeEnabled();
  await page.screenshot({
    path: `artifacts/report-${test.info().project.name}.png`,
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: "Ответить ещё раз", exact: true })
    .click();
  await expect(page.getByText("ПОВТОР ВОПРОСА", { exact: true })).toBeVisible();
  await page
    .getByLabel("Ваш ответ", { exact: true })
    .fill(
      "Я уточнил требования, реализовал форму и проверил корректность кэша на изменённых данных.",
    );
  await page
    .getByRole("button", { name: "Отправить ответ", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Теперь — по существу." }),
  ).toBeVisible();
  if (test.info().project.name === "mobile")
    await page.getByRole("button", { name: "Открыть меню" }).click();
  await page
    .getByRole("button", { name: "Данные и подключение", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Удалить всю историю", exact: true })
    .click();
  await page.getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Удалить всю историю", exact: true }),
  ).toBeDisabled();
  expect(errors).toEqual([]);
});
