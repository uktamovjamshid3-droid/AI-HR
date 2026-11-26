import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import cookieParser from "cookie-parser";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  configSchema,
  elapsed,
  roles,
  type Interview,
  type InterviewConfig,
} from "../shared/domain.ts";
import { settings, missingCredentials } from "./config.ts";
import { Store } from "./store.ts";
import { nextQuestion, buildReport, softenQuestion } from "./agent.ts";
import { rubricVersion } from "./rubrics.ts";
import { synthesize } from "./voice.ts";

class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const idSchema = z.uuid();
const inputSchema = z.object({
  text: z.string().trim().max(12000),
  clientTurnId: z.uuid(),
  expectedVersion: z.number().int(),
  skipped: z.boolean().default(false),
  finish: z.boolean().default(false),
});
const controlSchema = z.object({
  action: z.enum(["pause", "resume", "soften", "finish"]),
  expectedVersion: z.number().int(),
});

export function createApplication(store: Store) {
  const app = express();
  const locks = new Map<string, Promise<unknown>>();
  const aborts = new Map<string, AbortController>();
  const tickets = new Map<
    string,
    { owner: string; sessionId: string; expires: number }
  >();
  const rates = new Map<string, { count: number; reset: number }>();
  const streams = new Map<string, number>();
  const disconnectTimers = new Set<ReturnType<typeof setTimeout>>();
  let closing = false;
  let workerBusy = false;

  async function locked<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const previous = locks.get(id) || Promise.resolve();
    const task = previous.catch(() => undefined).then(fn);
    locks.set(id, task);
    try {
      return await task;
    } finally {
      if (locks.get(id) === task) locks.delete(id);
    }
  }
  const ownerOf = (res: Response) => String(res.locals.owner);
  async function owned(req: Request, res: Response) {
    const id = idSchema.parse(req.params.id);
    const session = await store.get(id, ownerOf(res));
    if (!session) throw new ApiError(404, "Собеседование не найдено.");
    return session;
  }
  function checkVersion(session: Interview, version: number) {
    if (session.stateVersion !== version)
      throw new ApiError(
        409,
        "Состояние изменилось. Обновите сессию и повторите действие.",
      );
  }
  function freeze(session: Interview) {
    session.elapsedMs = elapsed(session);
    session.activeSince = null;
    session.generation++;
  }
  async function enqueue(session: Interview) {
    freeze(session);
    session.status = "reviewing";
    session.error = undefined;
    await store.enqueue(session);
    return session;
  }

  app.disable("x-powered-by");
  app.use(express.json({ limit: "128kb" }));
  app.use(cookieParser());
  app.use("/api", (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const origin = req.headers.origin;
    const expected = settings.origin;
    if (
      (origin && origin !== expected) ||
      req.headers["sec-fetch-site"] === "cross-site"
    )
      return res
        .status(403)
        .json({ error: "Запрос с другого сайта запрещён." });
    const key = req.ip || "local";
    const now = Date.now();
    const rate = rates.get(key);
    if (!rate || rate.reset < now)
      rates.set(key, { count: 1, reset: now + 60000 });
    else if (++rate.count > Number(process.env.MAX_REQUESTS_PER_MINUTE || 90)) {
      res.setHeader("Retry-After", "60");
      return res
        .status(429)
        .json({ error: "Слишком много запросов. Попробуйте через минуту." });
    }
    next();
  });
  app.get("/api/health", (_req, res) =>
    res.json({ ok: true, mode: settings.mode, storage: store.label }),
  );
  app.get("/api/capabilities", async (_req, res) => {
    const missing = missingCredentials();
    let runtimeReady = true;
    if (
      settings.mode === "live" &&
      process.env.AGENT_RUNTIME !== "direct" &&
      !missing.length
    ) {
      runtimeReady = await fetch(
        `${process.env.EVE_URL || "http://127.0.0.1:2000"}/eve/v1/health`,
        { signal: AbortSignal.timeout(2000) },
      )
        .then((r) => r.ok)
        .catch(() => false);
      if (!runtimeReady) missing.push("eve runtime");
    }
    res.json({
      mode: settings.mode,
      ready: missing.length === 0,
      voiceReady: settings.mode === "live" && !!settings.googleKey,
      model:
        settings.mode === "demo"
          ? "Демонстрационный сценарий"
          : settings.interviewModel,
      missing,
      storage: store.label,
    });
  });
  app.get("/api/roles", (_req, res) => res.json(roles));
  app.post("/api/guest", async (req, res) => {
    const existing = req.cookies.kontur_guest;
    if (
      typeof existing === "string" &&
      /^[a-f0-9]{64}$/.test(existing) &&
      (await store.guest(hash(existing)))
    )
      return res.json({ ok: true });
    const token = randomBytes(32).toString("hex");
    await store.addGuest(hash(token));
    res.cookie("kontur_guest", token, {
      httpOnly: true,
      secure: settings.origin.startsWith("https:"),
      sameSite: "strict",
      maxAge: settings.retention * 86400000,
      path: "/",
    });
    res.json({ ok: true });
  });
  app.use("/api", async (req, res, next) => {
    const token = req.cookies.kontur_guest;
    if (
      typeof token !== "string" ||
      !/^[a-f0-9]{64}$/.test(token) ||
      !(await store.guest(hash(token)))
    )
      return res.status(401).json({
        error: "Обновите страницу, чтобы восстановить гостевую сессию.",
      });
    res.locals.owner = hash(token);
    next();
  });
  app.get("/api/interviews", async (_req, res) =>
    res.json(await store.list(ownerOf(res))),
  );
  app.post("/api/interviews", async (req, res) => {
    const config = configSchema.parse(req.body) as InterviewConfig;
    if (config.duration > settings.maxDuration)
      throw new ApiError(400, "Превышена допустимая длительность.");
    const key = z
      .string()
      .min(8)
      .max(100)
      .parse(req.headers["idempotency-key"]);
    const result = await locked(`guest:${ownerOf(res)}`, async () => {
      // Идемпотентный повтор обрабатывается хранилищем до проверки активной сессии.
      const prior = await store.query<{ payload: Interview; version: number }>(
        `SELECT payload,version FROM interviews WHERE owner=$1 AND idempotency=$2`,
        [ownerOf(res), key],
      );
      if (prior.rows[0])
        return {
          ...prior.rows[0].payload,
          stateVersion: prior.rows[0].version,
        };
      const active = (await store.list(ownerOf(res))).find((s) =>
        ["ready", "active", "paused"].includes(s.status),
      );
      if (active)
        throw new ApiError(
          409,
          "У вас уже есть незавершённое собеседование. Продолжите его в истории.",
        );
      const session: Interview = {
        id: randomUUID(),
        config,
        mode: settings.mode,
        status: "ready",
        createdAt: new Date().toISOString(),
        startedAt: null,
        activeSince: null,
        elapsedMs: 0,
        stateVersion: 1,
        revision: 1,
        generation: 0,
        calls: 0,
        turns: [],
        currentQuestion: null,
        report: null,
        rubricVersion:
          config.role === "custom" ? `${rubricVersion}.custom` : rubricVersion,
        model: settings.mode === "demo" ? "demo" : settings.interviewModel,
      };
      return store.create(ownerOf(res), session, key);
    });
    res.status(201).json(result);
  });
  app.get("/api/interviews/:id", async (req, res) =>
    res.json(await owned(req, res)),
  );
  async function generate(session: Interview) {
    if (session.calls >= settings.maxCalls - 4)
      throw new ApiError(
        429,
        "Достигнут лимит обращений ИИ для этой сессии. Можно завершить и открыть разбор.",
      );
    const abort = new AbortController();
    aborts.set(session.id, abort);
    session.calls++;
    session.generation++;
    session.error = undefined;
    await store.save(session);
    try {
      session.currentQuestion = await nextQuestion(session, abort.signal);
    } catch (error) {
      session.error = abort.signal.aborted
        ? "Ответ сохранён. Продолжите, когда будете готовы."
        : "Ответ сохранён, но интервьюер не ответил. Повторите запрос или завершите разговор.";
    } finally {
      if (aborts.get(session.id) === abort) aborts.delete(session.id);
    }
    await store.save(session);
    return session;
  }
  app.post("/api/interviews/:id/start", async (req, res) => {
    await owned(req, res);
    const result = await locked(String(req.params.id), async () => {
      const session = await owned(req, res);
      if (session.status !== "ready") return session;
      if (session.mode === "live" && missingCredentials().length)
        throw new ApiError(503, "Ключ модели не настроен на сервере.");
      session.status = "active";
      session.startedAt = new Date().toISOString();
      session.activeSince = Date.now();
      return generate(session);
    });
    res.json(result);
  });
  app.post("/api/interviews/:id/next", async (req, res) => {
    await owned(req, res);
    res.json(
      await locked(String(req.params.id), async () => {
        const session = await owned(req, res);
        if (session.status !== "active")
          throw new ApiError(409, "Сессия сейчас не активна.");
        if (session.currentQuestion) return session;
        return generate(session);
      }),
    );
  });
  app.post("/api/interviews/:id/turns", async (req, res) => {
    const input = inputSchema.parse(req.body);
    await owned(req, res);
    res.json(
      await locked(String(req.params.id), async () => {
        const session = await owned(req, res);
        if (session.turns.some((t) => t.id === input.clientTurnId))
          return session;
        checkVersion(session, input.expectedVersion);
        if (session.status !== "active" || !session.currentQuestion)
          throw new ApiError(
            409,
            "Сначала дождитесь вопроса или возобновите сессию.",
          );
        if (!input.skipped && input.text.length < 2)
          throw new ApiError(
            400,
            "Ответ пуст. Введите ответ или пропустите вопрос.",
          );
        if (
          /^(без грубости|смягчи(те)? тон|давай(те)? вежливо)[.!]?$/i.test(
            input.text,
          )
        ) {
          session.config.style = "polite";
          session.config.roughAccepted = false;
          return store.save(session);
        }
        session.turns.push({
          id: input.clientTurnId,
          question: session.currentQuestion,
          text: input.skipped ? "" : input.text,
          originalText: input.skipped ? "" : input.text,
          version: 1,
          skipped: input.skipped,
          createdAt: new Date().toISOString(),
          hintUsed: false,
        });
        session.currentQuestion = null;
        session.revision++;
        await store.save(session);
        if (
          input.finish ||
          elapsed(session) >= session.config.duration * 60000 ||
          session.retryOf
        )
          return enqueue(session);
        return generate(session);
      }),
    );
  });
  app.post("/api/interviews/:id/control", async (req, res) => {
    const input = controlSchema.parse(req.body);
    await owned(req, res);
    aborts.get(String(req.params.id))?.abort();
    res.json(
      await locked(String(req.params.id), async () => {
        const session = await owned(req, res);
        // Завершение/смягчение могут прийти, пока предыдущая генерация сохраняла ответ.
        if (input.action === "resume")
          checkVersion(session, input.expectedVersion);
        if (!["ready", "active", "paused"].includes(session.status))
          return session;
        if (input.action === "finish") return enqueue(session);
        if (input.action === "soften") {
          session.config.style = "polite";
          session.config.roughAccepted = false;
          session.generation++;
        if (session.currentQuestion) {
          const question = session.currentQuestion;
          session.currentQuestion = null;
          await store.save(session);
          const abort = new AbortController(); aborts.set(session.id, abort);
          try {
            if (session.mode === 'live') {
              if (session.calls >= settings.maxCalls - 4) throw new Error('CALL_LIMIT');
              session.calls++;
            }
            session.currentQuestion = await softenQuestion(session, question, abort.signal);
            session.error = undefined;
          } catch { session.error = 'Тон смягчён. Запросите следующий вопрос, чтобы продолжить вежливо.'; }
          finally { if (aborts.get(session.id) === abort) aborts.delete(session.id); }
        }
        }
        if (input.action === "pause" && session.status === "active") {
          freeze(session);
          session.status = "paused";
        }
        if (input.action === "resume" && session.status === "paused") {
          session.status = "active";
          session.activeSince = Date.now();
        }
        return store.save(session);
      }),
    );
  });
  app.patch(
    "/api/interviews/:id/turns/:turnId/transcript",
    async (req, res) => {
      const input = z
        .object({
          text: z.string().trim().min(2).max(12000),
          expectedVersion: z.number().int(),
        })
        .parse(req.body);
      await owned(req, res);
      res.json(
        await locked(String(req.params.id), async () => {
          const session = await owned(req, res);
          checkVersion(session, input.expectedVersion);
          if (
            !["completed", "reviewing", "review_failed"].includes(
              session.status,
            )
          )
            throw new ApiError(
              409,
              "Исправить расшифровку можно после завершения разговора.",
            );
          const turn = session.turns.find((t) => t.id === req.params.turnId);
          if (!turn || turn.skipped)
            throw new ApiError(404, "Ответ не найден.");
          turn.text = input.text;
          turn.version++;
          session.revision++;
          return enqueue(session);
        }),
      );
    },
  );
  app.get("/api/interviews/:id/report", async (req, res) => {
    const session = await owned(req, res);
    res.json({
      status: session.status,
      report: session.report,
      revision: session.revision,
      error: session.error,
    });
  });
  app.post("/api/interviews/:id/report/retry", async (req, res) => {
    await owned(req, res);
    res.json(
      await locked(String(req.params.id), async () => {
        const s = await owned(req, res);
        if (s.status === "review_failed") await enqueue(s);
        return s;
      }),
    );
  });
  app.post("/api/interviews/:id/retries", async (req, res) => {
    const original = await owned(req, res);
    const input = z.object({ turnId: z.uuid() }).parse(req.body);
    const turn = original.turns.find((t) => t.id === input.turnId);
    if (!turn || original.status !== "completed")
      throw new ApiError(
        409,
        "Повтор доступен для вопроса из готового разбора.",
      );
    if (
      (await store.list(ownerOf(res))).some((s) =>
        ["ready", "active", "paused"].includes(s.status),
      )
    )
      throw new ApiError(409, "Завершите предыдущую активную тренировку.");
    const session: Interview = {
      ...original,
      id: randomUUID(),
      status: "active",
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      activeSince: Date.now(),
      elapsedMs: 0,
      stateVersion: 1,
      revision: 1,
      generation: 0,
      calls: 0,
      turns: [],
      report: null,
      error: undefined,
      currentQuestion: {
        ...turn.question,
        id: randomUUID(),
        parentId: undefined,
        reference: undefined,
      },
      retryOf: { sessionId: original.id, turnId: turn.id },
    };
    res
      .status(201)
      .json(await store.create(ownerOf(res), session, randomUUID()));
  });
  app.get("/api/interviews/:id/events", async (req, res) => {
    const initial = await owned(req, res);
    streams.set(initial.id, (streams.get(initial.id) || 0) + 1);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    let version = -1;
    let polling = false;
    const send = async () => {
      if (polling) return;
      polling = true;
      try {
        const session = await store.get(initial.id, ownerOf(res));
        if (!session) {
          res.write("event: deleted\ndata: {}\n\n");
          res.end();
          return;
        }
        if (session.stateVersion !== version) {
          version = session.stateVersion;
          res.write(`id: ${version}\ndata: ${JSON.stringify(session)}\n\n`);
        } else res.write(": heartbeat\n\n");
      } catch {
        res.end();
      } finally {
        polling = false;
      }
    };
    await send();
    const interval = setInterval(send, 1500);
    req.on("close", () => {
      clearInterval(interval);
      streams.set(initial.id, Math.max(0, (streams.get(initial.id) || 1) - 1));
      const timer = setTimeout(() => {
        disconnectTimers.delete(timer);
        if (closing || streams.get(initial.id)) return;
        void locked(initial.id, async () => {
          const current = await store.get(initial.id);
          if (current?.status === "active") {
            aborts.get(initial.id)?.abort();
            freeze(current);
            current.status = "paused";
            current.error =
              "Связь прервалась. Сохранённые ответы на месте; продолжите сессию.";
            await store.save(current);
          }
        }).catch(() => undefined);
      }, 5000);
      timer.unref();
      disconnectTimers.add(timer);
    });
  });
  app.post("/api/interviews/:id/voice-ticket", async (req, res) => {
    const session = await owned(req, res);
    if (
      session.status !== "active" ||
      !settings.googleKey ||
      session.mode !== "live"
    )
      throw new ApiError(
        409,
        "Потоковое распознавание недоступно для этой сессии.",
      );
    const ticket = randomBytes(32).toString("hex");
    tickets.set(ticket, {
      owner: ownerOf(res),
      sessionId: session.id,
      expires: Date.now() + 30000,
    });
    res.json({ ticket });
  });
  app.post("/api/interviews/:id/speech", async (req, res) => {
    const session = await owned(req, res);
    if (
      session.mode !== "live" ||
      session.status !== "active" ||
      !session.currentQuestion
    )
      throw new ApiError(409, "Нет активной реплики для озвучивания.");
    const expected = z.number().int().parse(req.body.generation);
    if (expected !== session.generation)
      throw new ApiError(409, "Реплика уже изменилась.");
    const abort = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) abort.abort();
    });
    try {
      const audio = await synthesize(
        session.currentQuestion.text,
        session.config.persona,
        AbortSignal.any([abort.signal, AbortSignal.timeout(30000)]),
      );
      res.json(audio);
    } catch {
      if (!res.headersSent)
        res
          .status(503)
          .json({ error: "Не удалось озвучить вопрос. Он доступен текстом." });
    }
  });
  app.delete("/api/interviews/:id", async (req, res) => {
    await owned(req, res);
    aborts.get(String(req.params.id))?.abort();
    await locked(String(req.params.id), () =>
      store.remove(String(req.params.id), ownerOf(res)),
    );
    res.json({ ok: true });
  });
  app.delete("/api/history", async (_req, res) => {
    const sessions = await store.list(ownerOf(res));
    for (const s of sessions) aborts.get(s.id)?.abort();
    await store.clear(ownerOf(res));
    res.json({ ok: true });
  });

  async function work() {
    if (workerBusy || closing) return;
    workerBusy = true;
    try {
      const job = await store.claimJob();
      if (!job) return;
      const snapshot = await store.get(job.interview_id);
      if (
        !snapshot ||
        snapshot.revision !== job.revision ||
        snapshot.status !== "reviewing"
      ) {
        await store.finishJob(job.id);
        return;
      }
      try {
        if (snapshot.mode === "live") {
          if (snapshot.calls + 2 > settings.maxCalls)
            throw new Error("REPORT_BUDGET_EXCEEDED");
          snapshot.calls += 2;
          await locked(snapshot.id, () => store.save(snapshot));
        }
        const report = await buildReport(snapshot);
        await locked(snapshot.id, async () => {
          const current = await store.get(snapshot.id);
          if (
            !current ||
            current.revision !== job.revision ||
            current.status !== "reviewing"
          )
            return;
          current.report = report;
          current.status = "completed";
          current.error = undefined;
          await store.save(current);
        });
        await store.finishJob(job.id);
      } catch {
        if (job.attempts < 2) await store.finishJob(job.id, "pending");
        else {
          await locked(snapshot.id, async () => {
            const current = await store.get(snapshot.id);
            if (current && current.revision === job.revision) {
              current.status = "review_failed";
              current.error =
                "Разбор не сформирован. Ваши ответы сохранены. Можно повторить запрос.";
              await store.save(current);
            }
          });
          await store.finishJob(job.id, "failed");
        }
      }
    } finally {
      workerBusy = false;
    }
  }
  const worker = setInterval(() => {
    void work().catch((error) =>
      console.error(
        "report-worker:",
        error instanceof Error ? error.name : "Error",
      ),
    );
  }, 700);
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, value] of rates) if (value.reset < now) rates.delete(key);
    for (const [key, value] of tickets)
      if (value.expires < now) tickets.delete(key);
  }, 60000);
  const retention = setInterval(() => {
    void store.cleanup().catch(() => undefined);
  }, 3600000);
  const watchdog = setInterval(() => {
    void store
      .query<{ id: string }>(
        `SELECT id FROM interviews WHERE payload->>'status'='active'`,
      )
      .then(async (result) => {
        for (const row of result.rows)
          await locked(row.id, async () => {
            const current = await store.get(row.id);
            if (
              current?.status === "active" &&
              elapsed(current) >= current.config.duration * 60000
            ) {
              aborts.get(current.id)?.abort();
              await enqueue(current);
            }
          });
      })
      .catch(() => undefined);
  }, 10000);
  worker.unref();
  cleanup.unref();
  retention.unref();
  watchdog.unref();
  app.use("/api", (_req, res) =>
    res.status(404).json({ error: "Такой операции нет." }),
  );
  app.use(
    (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (error instanceof z.ZodError)
        return res.status(400).json({
          error: error.issues[0]?.message || "Проверьте параметры запроса.",
        });
      if (error instanceof ApiError)
        return res.status(error.status).json({ error: error.message });
      if (error instanceof Error && error.message === "VERSION_CONFLICT")
        return res
          .status(409)
          .json({ error: "Состояние обновилось. Повторите действие." });
      console.error("api:", error instanceof Error ? error.name : "Error");
      res.status(500).json({
        error:
          "Не удалось выполнить действие. Сохранённые ответы доступны в истории.",
      });
    },
  );
  return {
    app,
    tickets,
    async stop() {
      closing = true;
      clearInterval(worker);
      clearInterval(cleanup);
      clearInterval(retention);
      clearInterval(watchdog);
      for (const timer of disconnectTimers) clearTimeout(timer);
      for (const abort of aborts.values()) abort.abort();
      while (workerBusy)
        await new Promise((resolve) => setTimeout(resolve, 50));
    },
    work,
    locked,
  };
}
