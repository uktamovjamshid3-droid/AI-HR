import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { Store } from "../server/store.ts";
import { createApplication } from "../server/app.ts";
import { defaultConfig, type Interview } from "../shared/domain.ts";
import * as agent from "../server/agent.ts";

const store = new Store("memory://", "");
let application: ReturnType<typeof createApplication>;
let alice: ReturnType<typeof request.agent>;
let bob: ReturnType<typeof request.agent>;
beforeAll(async () => {
  await store.init();
  application = createApplication(store);
  alice = request.agent(application.app);
  bob = request.agent(application.app);
  await alice.post("/api/guest").expect(200);
  await bob.post("/api/guest").expect(200);
});
afterAll(async () => {
  await application.stop();
  await store.close();
});

describe("реальный API → PostgreSQL → ответ", () => {
  let session: Interview;
  it("проверяет подтверждение грубого стиля и произвольную роль", async () => {
    await alice
      .post("/api/interviews")
      .set("Idempotency-Key", randomUUID())
      .send({ ...defaultConfig, style: "rough", roughAccepted: false })
      .expect(400);
    await alice
      .post("/api/interviews")
      .set("Idempotency-Key", randomUUID())
      .send({
        ...defaultConfig,
        role: "custom",
        customRole: "",
        customDescription: "",
      })
      .expect(400);
  });
  it("создаёт одну сессию при повторе запроса", async () => {
    const key = randomUUID();
    const a = await alice
      .post("/api/interviews")
      .set("Idempotency-Key", key)
      .send(defaultConfig)
      .expect(201);
    const b = await alice
      .post("/api/interviews")
      .set("Idempotency-Key", key)
      .send(defaultConfig)
      .expect(201);
    expect(a.body.id).toBe(b.body.id);
    session = a.body;
    expect((await alice.get("/api/interviews")).body).toHaveLength(1);
  });
  it("не раскрывает чужую сессию и блокирует чужой Origin", async () => {
    await bob.get(`/api/interviews/${session.id}`).expect(404);
    await bob.delete(`/api/interviews/${session.id}`).expect(404);
    await alice
      .post(`/api/interviews/${session.id}/start`)
      .set("Origin", "https://evil.example")
      .expect(403);
    expect((await bob.get("/api/interviews")).body).toHaveLength(0);
  });
  it("сохраняет ответ один раз и уточняет фактическую деталь", async () => {
    session = (
      await alice
        .post(`/api/interviews/${session.id}/start`)
        .send({})
        .expect(200)
    ).body;
    expect(session.currentQuestion?.text).toContain("интерфейсе");
    const body = {
      text: "Я добавил кэш запросов в интерфейсе и проверил его на тестовых данных.",
      clientTurnId: randomUUID(),
      expectedVersion: session.stateVersion,
    };
    session = (
      await alice
        .post(`/api/interviews/${session.id}/turns`)
        .send(body)
        .expect(200)
    ).body;
    const duplicate = await alice
      .post(`/api/interviews/${session.id}/turns`)
      .send(body)
      .expect(200);
    expect(duplicate.body.turns).toHaveLength(1);
    expect(session.currentQuestion?.text).toContain("кэш");
    expect(session.currentQuestion?.reference?.quote).toBe(body.text);
  });
  it("разделяет паузу, возобновление и отправку", async () => {
    session = (
      await alice
        .post(`/api/interviews/${session.id}/control`)
        .send({ action: "pause", expectedVersion: session.stateVersion })
        .expect(200)
    ).body;
    expect(session.status).toBe("paused");
    expect(session.activeSince).toBeNull();
    await alice
      .post(`/api/interviews/${session.id}/turns`)
      .send({
        text: "Нельзя отправить во время паузы.",
        clientTurnId: randomUUID(),
        expectedVersion: session.stateVersion,
      })
      .expect(409);
    session = (
      await alice
        .post(`/api/interviews/${session.id}/control`)
        .send({ action: "resume", expectedVersion: session.stateVersion })
        .expect(200)
    ).body;
    expect(session.status).toBe("active");
  });
  it("формирует честный частичный разбор из сохранённого текста", async () => {
    session = (
      await alice
        .post(`/api/interviews/${session.id}/control`)
        .send({ action: "finish", expectedVersion: session.stateVersion })
        .expect(200)
    ).body;
    expect(session.status).toBe("reviewing");
    await application.work();
    session = (await alice.get(`/api/interviews/${session.id}`).expect(200))
      .body;
    expect(session.status).toBe("completed");
    expect(session.report?.overall).toBeNull();
    expect(session.report?.reviews).toHaveLength(1);
    expect(session.report?.reviews[0].improved).toContain(
      session.turns[0].text,
    );
    const a = session.report!.reviews[0].annotations[0];
    expect(session.turns[0].text.slice(a.start, a.end)).toBe(a.quote);
  });
  it("исправляет расшифровку с сохранением оригинала и пересчётом", async () => {
    const original = session.turns[0].text;
    session = (
      await alice
        .patch(
          `/api/interviews/${session.id}/turns/${session.turns[0].id}/transcript`,
        )
        .send({
          text: "Я добавил кэш и проверил время ответа запросов до и после изменения.",
          expectedVersion: session.stateVersion,
        })
        .expect(200)
    ).body;
    expect(session.turns[0].version).toBe(2);
    expect(session.turns[0].originalText).toBe(original);
    expect(session.report?.revision).not.toBe(session.revision);
    await application.work();
    session = (await alice.get(`/api/interviews/${session.id}`)).body;
    expect(session.report!.revision).toBe(session.revision);
    expect(session.report!.reviews[0].version).toBe(2);
  });
  it("сохраняет повтор отдельно и удаляет производные данные", async () => {
    const retried = await alice
      .post(`/api/interviews/${session.id}/retries`)
      .send({ turnId: session.turns[0].id })
      .expect(201);
    expect(retried.body.retryOf.sessionId).toBe(session.id);
    expect(retried.body.turns).toHaveLength(0);
    expect(
      (await alice.get(`/api/interviews/${session.id}`)).body.turns,
    ).toHaveLength(1);
    await alice.delete(`/api/interviews/${session.id}`).expect(200);
    await alice.get(`/api/interviews/${session.id}`).expect(404);
    const jobs = await store.query(
      `SELECT id FROM report_jobs WHERE interview_id=$1`,
      [session.id],
    );
    expect(jobs.rows).toHaveLength(0);
    await alice.delete("/api/history").expect(200);
    expect((await alice.get("/api/interviews")).body).toHaveLength(0);
  });
  it("удаление во время генерации не позволяет worker восстановить сессию", async () => {
    let resolveStarted!: () => void;
    let resolveRelease!: () => void;
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve;
    });
    const release = new Promise<void>((resolve) => {
      resolveRelease = resolve;
    });
    const realBuild = agent.buildReport;
    const spy = vi
      .spyOn(agent, "buildReport")
      .mockImplementationOnce(async (snapshot) => {
        resolveStarted();
        await release;
        return realBuild(snapshot);
      });
    const created = (
      await alice
        .post("/api/interviews")
        .set("Idempotency-Key", randomUUID())
        .send(defaultConfig)
        .expect(201)
    ).body as Interview;
    const active = (
      await alice
        .post(`/api/interviews/${created.id}/start`)
        .send({})
        .expect(200)
    ).body as Interview;
    await alice
      .post(`/api/interviews/${created.id}/control`)
      .send({ action: "finish", expectedVersion: active.stateVersion })
      .expect(200);
    const work = application.work();
    await started;
    await alice.delete(`/api/interviews/${created.id}`).expect(200);
    resolveRelease();
    await work;
    spy.mockRestore();
    await alice.get(`/api/interviews/${created.id}`).expect(404);
    expect(
      (
        await store.query(`SELECT id FROM report_jobs WHERE interview_id=$1`, [
          created.id,
        ])
      ).rows,
    ).toHaveLength(0);
  });
});
