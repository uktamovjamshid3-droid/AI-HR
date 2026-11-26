import { createServer } from "node:http";
import express from "express";
import path from "node:path";
import { Store } from "./store.ts";
import { createApplication } from "./app.ts";
import { attachVoice } from "./voice.ts";
import { settings } from "./config.ts";

const store = new Store();
await store.init();
const application = createApplication(store);
const server = createServer(application.app);
const voice = attachVoice(server, store, application.tickets);
let vite:
  Awaited<ReturnType<(typeof import("vite"))["createServer"]>> | undefined;
if (settings.production) {
  application.app.use(express.static(path.resolve("dist")));
  application.app.get("/{*path}", (_req, res) =>
    res.sendFile(path.resolve("dist/index.html")),
  );
} else {
  const { createServer: createViteServer } = await import("vite");
  vite = await createViteServer({
    server: { middlewareMode: true, ws: { server } },
    appType: "spa",
  });
  application.app.use(vite.middlewares);
}
server.listen(settings.port, "127.0.0.1", () =>
  console.log(
    `КОНТУР · ${settings.mode.toUpperCase()} · ${store.label}\n  Local: http://localhost:${settings.port}`,
  ),
);
let shutting = false;
async function shutdown() {
  if (shutting) return;
  shutting = true;
  for (const client of voice.clients) client.close();
  voice.close();
  server.closeAllConnections();
  server.close();
  await application.stop();
  await vite?.close();
  await store.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
