import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "node:http";
import { GoogleGenAI, Modality, type Session } from "@google/genai";
import { settings } from "./config.ts";
import type { Store } from "./store.ts";

export async function synthesize(
  text: string,
  persona: string,
  signal?: AbortSignal,
): Promise<{ data: string; mime: string }> {
  if (!settings.googleKey) throw new Error("VOICE_NOT_CONFIGURED");
  const style =
    persona === "friendly"
      ? "Warm, professional Russian, conversational pace."
      : persona === "strict"
        ? "Concise, firm, professional Russian. Never shout."
        : "Calm, neutral Russian, natural pauses.";
  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/interactions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": settings.googleKey,
      },
      signal: signal || AbortSignal.timeout(30000),
      body: JSON.stringify({
        model: settings.tts,
        input: [
          {
            type: "user_input",
            content: [
              {
                type: "text",
                text,
                annotations: [{ type: "speech_metadata", style }],
              },
            ],
          },
        ],
        response_format: { type: "audio" },
        generation_config: { speech_config: [{ voice: settings.voice }] },
      }),
    },
  );
  if (!response.ok) throw new Error(`TTS_${response.status}`);
  const body = (await response.json()) as {
    output_audio?: { data?: string; mime_type?: string };
    outputs?: { type: string; data?: string; mime_type?: string }[];
  };
  const audio =
    body.output_audio || body.outputs?.find((o) => o.type === "audio");
  if (!audio?.data) throw new Error("TTS_EMPTY");
  return { data: audio.data, mime: audio.mime_type || "audio/wav" };
}

export function attachVoice(
  server: Server,
  store: Store,
  tickets: Map<string, { owner: string; sessionId: string; expires: number }>,
) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 65536,
    handleProtocols: (protocols) =>
      protocols.has("kontur") ? "kontur" : false,
  });
  const connections = new Map<string, WebSocket>();
  server.on("upgrade", (request, socket, head) => {
    if (!request.url?.startsWith("/voice/interviews/")) return;
    const id = request.url.split("/").at(-1);
    const ticketKey = request.headers["sec-websocket-protocol"]
      ?.split(",")
      .map((s) => s.trim())[1];
    const ticket = ticketKey ? tickets.get(ticketKey) : undefined;
    if (ticketKey) tickets.delete(ticketKey);
    if (
      request.headers.origin !== settings.origin ||
      !ticket ||
      ticket.expires < Date.now() ||
      ticket.sessionId !== id
    ) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    void store
      .get(ticket.sessionId, ticket.owner)
      .then((session) => {
        if (!session || session.status !== "active") {
          socket.destroy();
          return;
        }
        wss.handleUpgrade(request, socket, head, (ws) => {
          void connect(ws, ticket.sessionId, ticket.owner);
        });
      })
      .catch(() => socket.destroy());
  });
  async function connect(ws: WebSocket, id: string, owner: string) {
    connections.get(id)?.close(1000, "Replaced by another connection");
    connections.set(id, ws);
    let remote: Session | undefined;
    let closed = false;
    const started = Date.now();
    let receivedBytes = 0;
    const send = (event: unknown) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event));
    };
    const interval = setInterval(() => {
      void store.get(id, owner).then((s) => {
        if (
          !s ||
          s.status !== "active" ||
          Date.now() - started > settings.maxDuration * 60000
        )
          ws.close(1000, "Session inactive");
      });
    }, 2000);
    const shutdown = () => {
      closed = true;
      if (connections.get(id) === ws) connections.delete(id);
      clearInterval(interval);
      try {
        remote?.close();
      } catch {
        /* already closed */
      }
    };
    ws.on("close", shutdown);
    ws.on("error", shutdown);
    try {
      const ai = new GoogleGenAI({
        apiKey: settings.googleKey,
        httpOptions: { apiVersion: "v1beta" },
      });
      remote = await ai.live.connect({
        model: settings.stt,
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: {},
        },
        callbacks: {
          onmessage: (message) => {
            const transcription = message.serverContent?.inputTranscription;
            if (transcription?.text)
              send({
                type: "transcript",
                text: transcription.text,
                final: !!transcription.finished,
              });
          },
          onerror: () => {
            send({
              type: "error",
              message: "Распознавание прервалось. Можно продолжить текстом.",
            });
            ws.close();
          },
          onclose: () => {
            if (!closed) ws.close();
          },
        },
      });
      if (closed) {
        remote.close();
        return;
      }
      send({ type: "ready" });
      ws.on("message", (data, binary) => {
        if (binary) {
          const buffer = Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.isBuffer(data)
              ? data
              : Buffer.from(data);
          receivedBytes += buffer.length;
          if (receivedBytes > 32000 * ((Date.now() - started) / 1000 + 10)) {
            ws.close(1008, "Audio rate exceeded");
            return;
          }
          remote?.sendRealtimeInput({
            audio: {
              data: buffer.toString("base64"),
              mimeType: "audio/pcm;rate=16000",
            },
          });
        } else {
          try {
            if (JSON.parse(data.toString()).type === "flush")
              remote?.sendRealtimeInput({ audioStreamEnd: true });
          } catch {
            ws.close(1008, "Invalid message");
          }
        }
      });
    } catch {
      send({
        type: "error",
        message:
          "Не удалось подключить распознавание. Проверьте настройки модели на сервере.",
      });
      ws.close();
      shutdown();
    }
  }
  return wss;
}
