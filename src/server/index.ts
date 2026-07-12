import Fastify, {
  type FastifyInstance,
} from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import path from "node:path";
import type { ReturnMode } from "../shared/contracts.js";
import {
  createConfigStore,
  type AppConfig,
  type PortConfig,
} from "./config-store.js";
import { PortManager } from "./port-manager.js";
import { RequestLogStore } from "./request-log-store.js";
import {
  removeProcessMetadata,
  writeProcessMetadata,
} from "./process-lifecycle.js";
import { registerMockRoutes } from "./mock-routes.js";
import {
  CHAT_PATH,
  DOCKER_HOST,
  endpointSet,
  endpointUrl,
  isValidMode,
  LOCAL_HOST,
  MODEL_PATH,
  modelName,
  modeToStatus,
  now,
  OPENAI_API_BASE_PATH,
  OPENAI_MODELS_PATH,
  RETURN_MODES,
  STATUS_TO_MODE,
} from "./mock-protocol.js";

const projectRoot = process.cwd();
const configPath = path.join(projectRoot, "data", "config.json");
const webDistPath = path.join(projectRoot, "dist", "web");
const pidFilePath = process.env.MOCK_API_PID_FILE?.trim() || undefined;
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

/* ===== 类型定义 ===== */

const defaultConfig: AppConfig = {
  apiKey: "sk-mock-local-test",
  ports: DEFAULT_PORTS.map((port) => ({ port, mode: "success" as ReturnMode })),
};

const configStore = createConfigStore({
  configPath,
  defaultConfig,
  webPort: WEB_PORT,
  minPorts: MIN_PORTS,
  maxPorts: MAX_PORTS,
  portRangeMin: PORT_RANGE_MIN,
  portRangeMax: PORT_RANGE_MAX,
  statusToMode: STATUS_TO_MODE,
  isValidMode,
});
const { state } = configStore;
const requestLogStore = new RequestLogStore();

process.once("exit", () => removeProcessMetadata(pidFilePath));

/* ===== 端口生命周期管理器 ===== */

let webServer: FastifyInstance | null = null;

const portManager = new PortManager({
  webPort: WEB_PORT,
  portRangeMin: PORT_RANGE_MIN,
  portRangeMax: PORT_RANGE_MAX,
  defaultStartPort: DEFAULT_PORTS[DEFAULT_PORTS.length - 1] + 1,
  createServer: async (port) => {
    const app = Fastify({ logger: false });
    await registerMockRoutes(app, port, {
      getApiKey: () => state.config.apiKey,
      getMode: getPortMode,
      requestLogs: requestLogStore,
    });
    try {
      await app.listen({ port, host: "0.0.0.0" });
      return app;
    } catch (error) {
      await app.close();
      throw error;
    }
  },
});

const startServer = (port: number) => portManager.start(port);
const stopServer = (port: number) => portManager.stop(port);
const stopAllMockServers = () => portManager.stopAll();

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

function findNextAvailablePort(additionalUsedPorts: ReadonlySet<number> = new Set()): number {
  return portManager.findNextAvailablePort(
    state.config.ports.map((item) => item.port),
    additionalUsedPorts
  );
}

const normalizeConfig = configStore.normalize;
const loadConfig = configStore.load;
const saveConfig = configStore.save;

async function applyConfig(config: Partial<AppConfig>): Promise<void> {
  const nextConfig = normalizeConfig(config);
  const oldPorts = new Set(state.config.ports.map((item) => item.port));
  const newPorts = new Set(nextConfig.ports.map((item) => item.port));
  const startedPorts: number[] = [];
  const stoppedPorts: number[] = [];

  try {
    for (const item of nextConfig.ports) {
      if (!oldPorts.has(item.port)) {
        await startServer(item.port);
        startedPorts.push(item.port);
      }
    }

    for (const item of state.config.ports) {
      if (!newPorts.has(item.port)) {
        await stopServer(item.port);
        stoppedPorts.push(item.port);
      }
    }

    await saveConfig(nextConfig);
  } catch (error) {
    await Promise.allSettled(startedPorts.map((port) => stopServer(port)));
    for (const port of stoppedPorts) {
      try {
        await startServer(port);
      } catch (rollbackError) {
        console.error(
          `端口 ${port} 回滚启动失败：${(rollbackError as Error).message}`
        );
      }
    }
    throw error;
  }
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

function getPortMode(port: number): ReturnMode | undefined {
  return state.config.ports.find((p) => p.port === port)?.mode;
}

/* ===== Web 服务器 ===== */

async function createWebServer() {
  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true });

  app.get("/api/config", async () => configView());

  app.get("/api/request-logs", async () => ({
    logs: requestLogStore.list(),
  }));

  app.delete("/api/request-logs", async () => {
    return { logs: requestLogStore.clear() };
  });

  app.put("/api/config", async (request, reply) => {
    return withPortLock(async () => {
      const body = request.body as Partial<AppConfig>;
      try {
        await applyConfig(body);
      } catch (error) {
        return reply.code(409).send({
          error: `配置未保存：${(error as Error).message}`,
        });
      }
      return reply.send(configView());
    });
  });

  app.patch("/api/config/api-key", async (request, reply) => {
    return withPortLock(async () => {
      const body = request.body as { apiKey?: unknown } | undefined;
      if (typeof body?.apiKey !== "string" || !body.apiKey.trim()) {
        return reply.code(400).send({ error: "接口密钥不能为空" });
      }
      await saveConfig({ ...state.config, apiKey: body.apiKey });
      return reply.send(configView());
    });
  });

  app.patch("/api/ports/:port/mode", async (request, reply) => {
    return withPortLock(async () => {
      const port = Number((request.params as { port: string }).port);
      const body = request.body as { mode?: unknown } | undefined;
      const mode = body?.mode;
      if (!Number.isInteger(port)) {
        return reply.code(400).send({ error: "无效的端口号" });
      }
      if (!isValidMode(mode)) {
        return reply.code(400).send({ error: "无效的返回模式" });
      }
      if (!state.config.ports.some((item) => item.port === port)) {
        return reply.code(404).send({ error: `端口 ${port} 不在配置中` });
      }
      await saveConfig({
        ...state.config,
        ports: state.config.ports.map((item) =>
          item.port === port ? { ...item, mode } : item
        ),
      });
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

      const unavailablePorts = new Set<number>();
      let port = 0;
      let lastError: Error | undefined;

      while (unavailablePorts.size <= PORT_RANGE_MAX - PORT_RANGE_MIN) {
        const candidate = findNextAvailablePort(unavailablePorts);
        try {
          await startServer(candidate);
          port = candidate;
          break;
        } catch (error) {
          lastError = error as Error;
          unavailablePorts.add(candidate);
        }
      }

      if (!port) {
        return reply.code(409).send({
          error: `没有可启动的端口：${lastError?.message ?? "端口不可用"}`,
        });
      }

      const newConfig: AppConfig = {
        ...state.config,
        ports: [...state.config.ports, { port, mode: "success" as ReturnMode }],
      };
      try {
        await saveConfig(newConfig);
      } catch (error) {
        await stopServer(port);
        return reply.code(500).send({
          error: `端口已回滚，配置保存失败：${(error as Error).message}`,
        });
      }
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
  await writeProcessMetadata(pidFilePath);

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
    removeProcessMetadata(pidFilePath);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error(error);
  removeProcessMetadata(pidFilePath);
  process.exit(1);
});
