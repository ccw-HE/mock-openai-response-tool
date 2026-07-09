import Fastify, {
  type FastifyInstance,
  type FastifyRequest,
  type FastifyReply,
} from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { existsSync, renameSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const projectRoot = process.cwd();
const configPath = path.join(projectRoot, "data", "config.json");
const webDistPath = path.join(projectRoot, "dist", "web");
const LOCAL_HOST = "localhost";
const DOCKER_HOST = "host.docker.internal";
const OPENAI_API_BASE_PATH = "/v1";
const CHAT_PATH = "/v1/chat/completions";
const MODEL_PATH = "/model";
const OPENAI_MODELS_PATH = "/v1/models";
const WEB_PORT = readPortEnv("MOCK_WEB_PORT", 5000);
const DEFAULT_PORTS = [5001, 5002, 5003] as const;

function readPortEnv(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return fallback;
  return port;
}

/* ===== 端口规则 ===== */

const MIN_PORTS = 1;
const MAX_PORTS = 12;
const PORT_RANGE_MIN = 1024;
const PORT_RANGE_MAX = 65535;

/* ===== 返回模式定义 ===== */

type ReturnMode =
  | "success"
  | "empty"
  | "rate_limit"
  | "forbidden"
  | "unauthorized"
  | "server_error"
  | "unavailable"
  | "timeout";

const RETURN_MODES: Array<{ mode: ReturnMode; status: number; label: string }> =
  [
    { mode: "success", status: 200, label: "200 - 成功" },
    { mode: "empty", status: 200, label: "200 - 空回(null)" },
    { mode: "rate_limit", status: 429, label: "429 - 限流" },
    { mode: "forbidden", status: 403, label: "403 - 拒绝" },
    { mode: "unauthorized", status: 401, label: "401 - 鉴权失败" },
    { mode: "server_error", status: 500, label: "500 - 服务错误" },
    { mode: "unavailable", status: 503, label: "503 - 不可用" },
    { mode: "timeout", status: 504, label: "504 - 超时" },
  ];

const STATUS_TO_MODE: Record<number, ReturnMode> = {
  200: "success",
  429: "rate_limit",
  403: "forbidden",
  401: "unauthorized",
  500: "server_error",
  503: "unavailable",
  504: "timeout",
};

function modeToStatus(mode: ReturnMode): number {
  const entry = RETURN_MODES.find((m) => m.mode === mode);
  return entry ? entry.status : 200;
}

/* ===== 类型定义 ===== */

type PortConfig = { port: number; mode: ReturnMode };
type AppConfig = { apiKey: string; ports: PortConfig[] };
type RequestLogEntry = {
  id: string;
  isoTime: string;
  port: number;
  method: string;
  path: string;
  status: number;
  mode: ReturnMode | "unknown";
};

type RuntimeState = {
  config: AppConfig;
  updatedAt: string;
};

const defaultConfig: AppConfig = {
  apiKey: "sk-mock-local-test",
  ports: DEFAULT_PORTS.map((port) => ({ port, mode: "success" as ReturnMode })),
};

const state: RuntimeState = {
  config: structuredClone(defaultConfig),
  updatedAt: new Date().toISOString(),
};
const requestLogs: RequestLogEntry[] = [];

/* ===== 端口生命周期管理器 ===== */

const mockServers = new Map<number, FastifyInstance>();
let webServer: FastifyInstance | null = null;

async function startServer(port: number): Promise<void> {
  if (mockServers.has(port)) return;
  if (port === WEB_PORT)
    throw new Error(`端口 ${port} 是控制台端口，不可用作模拟端口`);
  if (port < PORT_RANGE_MIN || port > PORT_RANGE_MAX)
    throw new Error(
      `端口 ${port} 不在允许范围 ${PORT_RANGE_MIN}-${PORT_RANGE_MAX} 内`
    );

  const app = Fastify({ logger: false });
  await registerMockRoutes(app, port);
  try {
    await app.listen({ port, host: "0.0.0.0" });
  } catch (err) {
    await app.close();
    throw err;
  }
  mockServers.set(port, app);
}

async function stopServer(port: number): Promise<void> {
  const app = mockServers.get(port);
  if (!app) return;
  try {
    await app.close();
  } finally {
    mockServers.delete(port);
  }
}

async function stopAllMockServers(): Promise<void> {
  const ports = Array.from(mockServers.keys());
  await Promise.all(ports.map((p) => stopServer(p)));
}

/* ===== 端口操作异步锁（串行化并发端口操作） ===== */

let portOpChain: Promise<unknown> = Promise.resolve();

async function withPortLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = portOpChain.then(() => fn());
  portOpChain = run.then(
    () => undefined,
    () => undefined
  );
  return run as Promise<T>;
}

function findNextAvailablePort(): number {
  const usedPorts = new Set(mockServers.keys());
  usedPorts.add(WEB_PORT);
  state.config.ports.forEach((p) => usedPorts.add(p.port));
  let candidate = DEFAULT_PORTS[DEFAULT_PORTS.length - 1] + 1;
  while (usedPorts.has(candidate) && candidate <= PORT_RANGE_MAX) {
    candidate++;
  }
  if (candidate > PORT_RANGE_MAX) {
    candidate = PORT_RANGE_MIN;
    while (usedPorts.has(candidate) && candidate <= PORT_RANGE_MAX) {
      candidate++;
    }
  }
  if (candidate > PORT_RANGE_MAX) throw new Error("没有可用端口");
  return candidate;
}

/* ===== 工具函数 ===== */

function now() {
  const date = new Date();
  return {
    iso: date.toISOString(),
    local: date.toLocaleString("zh-CN", { hour12: false }),
    unixMs: date.getTime(),
  };
}

function modelName(port: number) {
  return `GPT${port}`;
}

function endpointUrl(host: string, port: number, routePath: string) {
  return `http://${host}:${port}${routePath}`;
}

function endpointSet(host: string, port: number) {
  return {
    baseUrl: endpointUrl(host, port, OPENAI_API_BASE_PATH),
    chatUrl: endpointUrl(host, port, CHAT_PATH),
    modelUrl: endpointUrl(host, port, MODEL_PATH),
    openaiModelsUrl: endpointUrl(host, port, OPENAI_MODELS_PATH),
  };
}

function isValidMode(value: unknown): value is ReturnMode {
  return (
    typeof value === "string" && RETURN_MODES.some((m) => m.mode === value)
  );
}

/* ===== 配置兼容迁移 ===== */

function dedupAndValidatePorts(ports: PortConfig[]): PortConfig[] {
  const seen = new Set<number>();
  const result: PortConfig[] = [];
  for (const p of ports) {
    if (p.port === WEB_PORT) continue;
    if (p.port < PORT_RANGE_MIN || p.port > PORT_RANGE_MAX) continue;
    if (seen.has(p.port)) continue;
    seen.add(p.port);
    result.push(p);
  }
  return result.slice(0, MAX_PORTS);
}

function normalizeConfig(input: Partial<AppConfig> | undefined): AppConfig {
  const next = structuredClone(defaultConfig);

  if (typeof input?.apiKey === "string" && input.apiKey.trim()) {
    next.apiKey = input.apiKey.trim();
  }

  const ports = input?.ports as unknown;

  if (Array.isArray(ports)) {
    const rawPorts = ports as Array<{
      port?: number;
      mode?: string;
      status?: number;
    }>;
    const mapped = rawPorts
      .filter(
        (p) =>
          typeof p?.port === "number" &&
          (isValidMode(p.mode) || typeof p.status === "number")
      )
      .map((p) => {
        if (isValidMode(p.mode)) {
          return { port: p.port as number, mode: p.mode };
        }
        const mapped = STATUS_TO_MODE[p.status as number];
        return {
          port: p.port as number,
          mode: mapped ?? ("success" as ReturnMode),
        };
      });
    next.ports = dedupAndValidatePorts(mapped);
  } else if (ports && typeof ports === "object") {
    const oldPorts = ports as Record<
      string,
      { port: number; status?: number; mode?: string }
    >;
    const mapped = Object.values(oldPorts)
      .filter((p) => p && typeof p.port === "number")
      .map((p) => {
        if (isValidMode(p.mode)) {
          return { port: p.port, mode: p.mode };
        }
        const mode = STATUS_TO_MODE[p.status as number] ?? "success";
        return { port: p.port, mode: mode as ReturnMode };
      });
    next.ports = dedupAndValidatePorts(mapped);
  }

  if (next.ports.length < MIN_PORTS) {
    next.ports = structuredClone(defaultConfig.ports);
  }

  return next;
}

/* ===== 配置读写 ===== */

async function loadConfig() {
  await mkdir(path.dirname(configPath), { recursive: true });
  if (!existsSync(configPath)) {
    await saveConfig(defaultConfig);
    return;
  }
  const raw = await readFile(configPath, "utf8");
  try {
    const jsonText = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
    state.config = normalizeConfig(JSON.parse(jsonText) as Partial<AppConfig>);
  } catch (err) {
    console.warn(`配置文件解析失败，回退默认配置：${(err as Error).message}`);
    state.config = structuredClone(defaultConfig);
  }
  state.updatedAt = new Date().toISOString();
}

async function saveConfig(config: Partial<AppConfig>) {
  state.config = normalizeConfig(config);
  state.updatedAt = new Date().toISOString();
  const tmpPath = `${configPath}.tmp`;
  await writeFile(tmpPath, JSON.stringify(state.config, null, 2), "utf8");
  renameSync(tmpPath, configPath);
}

/* ===== 配置视图 ===== */

function configView() {
  return {
    apiKey: state.config.apiKey,
    updatedAt: state.updatedAt,
    chatPath: CHAT_PATH,
    modelPath: MODEL_PATH,
    openaiModelsPath: OPENAI_MODELS_PATH,
    openaiApiBasePath: OPENAI_API_BASE_PATH,
    webPort: WEB_PORT,
    minPorts: MIN_PORTS,
    maxPorts: MAX_PORTS,
    portRange: { min: PORT_RANGE_MIN, max: PORT_RANGE_MAX },
    ports: state.config.ports.map((p) => ({
      port: p.port,
      mode: p.mode,
      status: modeToStatus(p.mode),
      modelName: modelName(p.port),
      chatUrl: endpointUrl(LOCAL_HOST, p.port, CHAT_PATH),
      modelUrl: endpointUrl(LOCAL_HOST, p.port, MODEL_PATH),
      openaiModelsUrl: endpointUrl(LOCAL_HOST, p.port, OPENAI_MODELS_PATH),
      local: endpointSet(LOCAL_HOST, p.port),
      docker: endpointSet(DOCKER_HOST, p.port),
    })),
    returnModes: RETURN_MODES,
  };
}

/* ===== 鉴权 ===== */

function authOk(header: string | undefined) {
  if (typeof header !== "string") return false;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  return match[1] === state.config.apiKey;
}

/* ===== 响应载荷 ===== */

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
      choices: [
        {
          index: 0,
          delta: {},
          finish_reason: "stop",
        },
      ],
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
        message: {
          role: "assistant",
          content: null,
        },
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
      choices: [
        {
          index: 0,
          delta: {},
          finish_reason: "stop",
        },
      ],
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

function createRequestId() {
  return `mock-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function getPortMode(port: number): ReturnMode | undefined {
  return state.config.ports.find((p) => p.port === port)?.mode;
}

function addRequestLog(entry: Omit<RequestLogEntry, "id">) {
  requestLogs.unshift({
    ...entry,
    id: `log-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  });
  requestLogs.splice(10);
}

function sendStreamResponse(
  reply: FastifyReply,
  chunks: Array<Record<string, unknown>>
) {
  reply.header("Content-Type", "text/event-stream; charset=utf-8");
  reply.header("Cache-Control", "no-cache");
  reply.header("Connection", "keep-alive");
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

/* ===== 模拟路由注册 ===== */

async function registerMockRoutes(app: FastifyInstance, port: number) {
  await app.register(cors, { origin: true });

  app.addHook("onResponse", async (request, reply) => {
    if (request.url === "/health") return;
    addRequestLog({
      isoTime: new Date().toISOString(),
      port,
      method: request.method,
      path: request.url,
      status: reply.statusCode,
      mode: getPortMode(port) ?? "unknown",
    });
  });

  app.get("/health", async () => {
    const mode = getPortMode(port) ?? "success";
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

    const mode = getPortMode(port) ?? "success";
    const body = request.body as { stream?: boolean } | undefined;
    const isStream = body?.stream === true;

    /* 空回模式 */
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

    /* 成功模式 */
    if (mode === "success") {
      if (isStream) {
        return sendStreamResponse(reply, successStreamChunks(port, requestId));
      }
      return reply.code(200).send(successPayload(port, requestId));
    }

    /* 错误模式 */
    const status = modeToStatus(mode);
    return reply.code(status).send(errorPayload(port, mode, requestId));
  });

  app.setNotFoundHandler(async (request, reply) => {
    return reply.code(404).send({
      error: {
        message: `Only POST ${CHAT_PATH}, GET ${MODEL_PATH}, and GET ${OPENAI_MODELS_PATH} are supported.`,
        type: "not_found",
        code: "404",
      },
      system_time: now(),
      mock: { port, path: request.url },
    });
  });
}

/* ===== Web 服务器 ===== */

async function createWebServer() {
  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true });

  app.get("/api/config", async () => configView());

  app.get("/api/request-logs", async () => ({
    logs: requestLogs,
  }));

  app.put("/api/config", async (request, reply) => {
    return withPortLock(async () => {
      const body = request.body as Partial<AppConfig>;
      const oldPorts = new Set(state.config.ports.map((p) => p.port));
      await saveConfig(body);
      const newPorts = new Set(state.config.ports.map((p) => p.port));

      /* 停止已移除的端口 */
      for (const port of oldPorts) {
        if (!newPorts.has(port)) {
          await stopServer(port);
        }
      }
      /* 启动新增的端口 */
      for (const p of state.config.ports) {
        if (!oldPorts.has(p.port)) {
          try {
            await startServer(p.port);
          } catch (err) {
            console.error(`端口 ${p.port} 启动失败：${(err as Error).message}`);
          }
        }
      }
      return reply.send(configView());
    });
  });

  app.post("/api/ports", async (_request, reply) => {
    return withPortLock(async () => {
      if (state.config.ports.length >= MAX_PORTS) {
        return reply
          .code(409)
          .send({ error: `已达到最大端口数量 ${MAX_PORTS}` });
      }

      const port = findNextAvailablePort();

      try {
        await startServer(port);
      } catch (err) {
        return reply
          .code(409)
          .send({ error: `端口 ${port} 启动失败：${(err as Error).message}` });
      }

      const newConfig: AppConfig = {
        ...state.config,
        ports: [...state.config.ports, { port, mode: "success" as ReturnMode }],
      };
      await saveConfig(newConfig);
      return reply.send(configView());
    });
  });

  app.delete("/api/ports/:port", async (request, reply) => {
    return withPortLock(async () => {
      const portStr = (request.params as { port: string }).port;
      const port = Number(portStr);

      if (Number.isNaN(port)) {
        return reply.code(400).send({ error: `无效的端口号：${portStr}` });
      }

      if (state.config.ports.length <= MIN_PORTS) {
        return reply
          .code(409)
          .send({ error: `至少需要保留 ${MIN_PORTS} 个端口` });
      }

      const exists = state.config.ports.some((p) => p.port === port);
      if (!exists) {
        return reply.code(404).send({ error: `端口 ${port} 不在配置中` });
      }

      await stopServer(port);

      const newConfig: AppConfig = {
        ...state.config,
        ports: state.config.ports.filter((p) => p.port !== port),
      };
      await saveConfig(newConfig);
      return reply.send(configView());
    });
  });

  app.get("/api/health", async () => ({
    ok: true,
    time: now(),
    config: configView(),
  }));

  if (existsSync(webDistPath)) {
    await app.register(fastifyStatic, { root: webDistPath });
    app.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith("/api/")) {
        return reply.code(404).send({ error: "Not found", path: request.url });
      }
      return reply.sendFile("index.html");
    });
  } else {
    app.get("/", async (_request, reply) => {
      reply
        .type("text/html")
        .send("<h1>模拟接口响应控制台</h1><p>请先执行 npm run build。</p>");
    });
  }

  return app;
}

/* ===== 启动 ===== */

async function main() {
  await loadConfig();

  /* 按配置启动模拟服务 */
  const failedPorts = new Set<number>();
  for (const portConfig of state.config.ports) {
    try {
      await startServer(portConfig.port);
    } catch (err) {
      console.error(
        `端口 ${portConfig.port} 启动失败：${(err as Error).message}`
      );
      failedPorts.add(portConfig.port);
    }
  }
  if (failedPorts.size > 0) {
    const ports = state.config.ports.filter((p) => !failedPorts.has(p.port));
    if (ports.length < MIN_PORTS) {
      throw new Error(
        "所有模拟端口启动失败，请检查配置端口是否被占用后重新启动。"
      );
    }
    const newConfig: AppConfig = {
      ...state.config,
      ports,
    };
    await saveConfig(newConfig);
  }

  /* 启动控制台 */
  webServer = await createWebServer();
  await webServer.listen({ port: WEB_PORT, host: "0.0.0.0" });

  console.log(`控制台: http://localhost:${WEB_PORT}`);
  for (const portConfig of state.config.ports) {
    console.log(
      `模拟端口 ${portConfig.port}: POST http://localhost:${
        portConfig.port
      }${CHAT_PATH} (${modelName(portConfig.port)}, 模式: ${portConfig.mode})`
    );
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await stopAllMockServers();
    } catch (err) {
      console.error(`停止模拟服务器时出错：${(err as Error).message}`);
    }
    try {
      if (webServer) await webServer.close();
    } catch (err) {
      console.error(`停止控制台时出错：${(err as Error).message}`);
    }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
