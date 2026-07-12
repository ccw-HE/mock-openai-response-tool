import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
} from "fastify";
import cors from "@fastify/cors";
import type { ReturnMode } from "../shared/contracts.js";
import {
  CHAT_PATH,
  MODEL_PATH,
  modelName,
  modeToStatus,
  now,
  OPENAI_MODELS_PATH,
} from "./mock-protocol.js";
import type { RequestLogStore } from "./request-log-store.js";

function errorMessage(mode: ReturnMode): string {
  const messages: Record<Exclude<ReturnMode, "success" | "empty">, string> = {
    rate_limit: "Rate limit reached for mock endpoint.",
    forbidden: "The mock endpoint refused this request.",
    unauthorized: "Missing or invalid mock API key.",
    server_error: "Mock internal server error.",
    unavailable: "Mock service temporarily unavailable.",
    timeout: "Mock upstream timeout.",
  };
  return messages[mode as Exclude<ReturnMode, "success" | "empty">];
}

function successPayload(port: number, requestId: string) {
  const time = now();
  return {
    id: `chatcmpl_mock_${port}_${time.unixMs}`,
    object: "chat.completion",
    created: Math.floor(time.unixMs / 1000),
    model: modelName(port),
    system_time: time,
    mock: { port, mode: "success", path: CHAT_PATH, request_id: requestId },
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: `mock success from port ${port} at ${time.local}`,
        },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  };
}

function successStreamChunks(port: number, requestId: string) {
  const time = now();
  const base = {
    id: `chatcmpl_mock_${port}_${time.unixMs}`,
    object: "chat.completion.chunk",
    created: Math.floor(time.unixMs / 1000),
    model: modelName(port),
    system_time: time,
    mock: { port, mode: "success", path: CHAT_PATH, request_id: requestId },
  };
  return [
    {
      ...base,
      choices: [
        {
          index: 0,
          delta: {
            role: "assistant",
            content: `mock success from port ${port} at ${time.local}`,
          },
          finish_reason: null,
        },
      ],
    },
    {
      ...base,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    },
  ];
}

function emptyPayload(port: number, requestId: string) {
  const time = now();
  return {
    id: `chatcmpl_mock_empty_${port}_${time.unixMs}`,
    object: "chat.completion",
    created: Math.floor(time.unixMs / 1000),
    model: modelName(port),
    system_time: time,
    mock: { port, mode: "empty", path: CHAT_PATH, request_id: requestId },
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: null },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 0, total_tokens: 1 },
  };
}

function emptyStreamChunks(port: number, requestId: string) {
  const time = now();
  const base = {
    id: `chatcmpl_mock_empty_${port}_${time.unixMs}`,
    object: "chat.completion.chunk",
    created: Math.floor(time.unixMs / 1000),
    model: modelName(port),
    system_time: time,
    mock: { port, mode: "empty", path: CHAT_PATH, request_id: requestId },
  };
  return [
    {
      ...base,
      choices: [
        {
          index: 0,
          delta: { role: "assistant", content: null },
          finish_reason: null,
        },
      ],
    },
    {
      ...base,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    },
  ];
}

function modelListPayload(
  port: number,
  requestId: string,
  requestPath: string
) {
  const time = now();
  return {
    object: "list",
    data: [
      {
        id: modelName(port),
        object: "model",
        created: Math.floor(time.unixMs / 1000),
        owned_by: "mock-api-response-tool",
      },
    ],
    system_time: time,
    mock: {
      port,
      path: requestPath,
      model_path: MODEL_PATH,
      openai_compatible_path: OPENAI_MODELS_PATH,
      request_id: requestId,
    },
  };
}

function errorPayload(
  port: number,
  mode: ReturnMode,
  requestId: string,
  requestPath = CHAT_PATH
) {
  const time = now();
  const status = modeToStatus(mode);
  return {
    error: {
      message: errorMessage(mode),
      type: "mock_error",
      code: String(status),
    },
    system_time: time,
    mock: { port, mode, status, path: requestPath, request_id: requestId },
  };
}

function createRequestId(): string {
  return `mock-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function sendStreamResponse(
  reply: FastifyReply,
  chunks: Array<Record<string, unknown>>
) {
  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  for (const chunk of chunks) {
    reply.raw.write(`data: ${JSON.stringify(chunk)}\n\n`);
  }
  reply.raw.write("data: [DONE]\n\n");
  reply.raw.end();
  return reply;
}

export async function registerMockRoutes(
  app: FastifyInstance,
  port: number,
  {
    getApiKey,
    getMode,
    requestLogs,
  }: {
    getApiKey: () => string;
    getMode: (port: number) => ReturnMode | undefined;
    requestLogs: RequestLogStore;
  }
) {
  const authOk = (header: string | undefined) => {
    if (typeof header !== "string") return false;
    const match = header.match(/^Bearer\s+(.+)$/i);
    return Boolean(match && match[1] === getApiKey());
  };

  await app.register(cors, { origin: true });

  app.addHook("onRequest", async (request) => {
    requestLogs.start(request.id);
  });

  app.addHook("onRequestAbort", async (request) => {
    requestLogs.discard(request.id);
  });

  app.addHook("onResponse", async (request, reply) => {
    const durationMs = requestLogs.finish(request.id) ?? 0;
    if (request.url === "/health") return;
    requestLogs.add({
      isoTime: new Date().toISOString(),
      port,
      method: request.method,
      path: request.url,
      status: reply.statusCode,
      mode: getMode(port) ?? "unknown",
      durationMs: Math.round(durationMs * 10) / 10,
    });
  });

  app.get("/health", async () => {
    const mode = getMode(port) ?? "success";
    return {
      ok: true,
      port,
      mode,
      status: modeToStatus(mode),
      model: modelName(port),
      time: now(),
    };
  });

  async function handleModels(
    request: FastifyRequest,
    reply: FastifyReply,
    requestPath: string
  ) {
    const requestId = createRequestId();
    reply.header("x-request-id", requestId);
    reply.header("x-mock-port", String(port));
    reply.header("x-mock-model", modelName(port));
    if (!authOk(request.headers.authorization)) {
      return reply
        .code(401)
        .send(errorPayload(port, "unauthorized", requestId, requestPath));
    }
    return reply.send(modelListPayload(port, requestId, requestPath));
  }

  app.get(MODEL_PATH, (request, reply) =>
    handleModels(request, reply, MODEL_PATH)
  );
  app.get(OPENAI_MODELS_PATH, (request, reply) =>
    handleModels(request, reply, OPENAI_MODELS_PATH)
  );

  app.post(CHAT_PATH, async (request, reply) => {
    const requestId = createRequestId();
    reply.header("x-request-id", requestId);
    reply.header("x-mock-port", String(port));
    reply.header("x-mock-path", CHAT_PATH);
    reply.header("x-mock-model", modelName(port));
    if (!authOk(request.headers.authorization)) {
      return reply
        .code(401)
        .send(errorPayload(port, "unauthorized", requestId));
    }

    const mode = getMode(port) ?? "success";
    const isStream =
      (request.body as { stream?: boolean } | undefined)?.stream === true;

    if (mode === "empty") {
      reply.header("x-simulated-port", String(port));
      reply.header("x-simulated-path", CHAT_PATH);
      reply.header("x-simulated-model", modelName(port));
      if (isStream) {
        return sendStreamResponse(reply, emptyStreamChunks(port, requestId));
      }
      reply.header("Content-Type", "application/json; charset=utf-8");
      return reply.code(200).send(emptyPayload(port, requestId));
    }

    if (mode === "success") {
      if (isStream) {
        return sendStreamResponse(reply, successStreamChunks(port, requestId));
      }
      return reply.code(200).send(successPayload(port, requestId));
    }

    return reply
      .code(modeToStatus(mode))
      .send(errorPayload(port, mode, requestId));
  });

  app.setNotFoundHandler(async (request, reply) =>
    reply.code(404).send({
      error: {
        message: `Only POST ${CHAT_PATH}, GET ${MODEL_PATH}, and GET ${OPENAI_MODELS_PATH} are supported.`,
        type: "not_found",
        code: "404",
      },
      system_time: now(),
      mock: { port, path: request.url },
    })
  );
}
