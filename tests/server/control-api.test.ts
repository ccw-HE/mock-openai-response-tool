import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:net";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverEntry = fileURLToPath(
  new URL("../../src/server/index.ts", import.meta.url)
);
const tsxLoader = import.meta.resolve("tsx");
const initialApiKey = "sk-control-api-test";

let serverProcess: ChildProcessWithoutNullStreams | undefined;
let tempRoot = "";
let webPort = 0;
let mockPort = 0;
let serverOutput = "";

async function getFreePort(excluded = new Set<number>()): Promise<number> {
  while (true) {
    const port = await new Promise<number>((resolve, reject) => {
      const server = createServer();
      server.unref();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") {
          server.close();
          reject(new Error("Unable to allocate a test port."));
          return;
        }
        server.close(() => resolve(address.port));
      });
    });
    if (!excluded.has(port)) return port;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(port: number, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverProcess?.exitCode !== null) {
      throw new Error(`Server exited early.\n${serverOutput}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) return;
    } catch {
      // Keep polling until ready.
    }
    await delay(100);
  }
  throw new Error(`Timed out waiting for server.\n${serverOutput}`);
}

async function stopProcess(): Promise<void> {
  if (!serverProcess || serverProcess.exitCode !== null) return;
  serverProcess.kill("SIGTERM");
  await Promise.race([
    once(serverProcess, "exit"),
    delay(3_000).then(() => serverProcess?.kill("SIGKILL")),
  ]);
}

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const payload = (await response.json()) as T;
  if (!response.ok) {
    throw new Error(`Request failed with ${response.status}: ${JSON.stringify(payload)}`);
  }
  return payload;
}

before(async () => {
  tempRoot = await mkdtemp(path.join(tmpdir(), "mock-control-api-"));
  await mkdir(path.join(tempRoot, "data"), { recursive: true });
  const excluded = new Set([5004]);
  webPort = await getFreePort(excluded);
  excluded.add(webPort);
  mockPort = await getFreePort(excluded);
  await writeFile(
    path.join(tempRoot, "data", "config.json"),
    JSON.stringify({
      apiKey: initialApiKey,
      ports: [{ port: mockPort, mode: "success" }],
    }),
    "utf8"
  );

  serverProcess = spawn(process.execPath, ["--import", tsxLoader, serverEntry], {
    cwd: tempRoot,
    env: { ...process.env, FORCE_COLOR: "0", MOCK_WEB_PORT: String(webPort) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProcess.stdout.setEncoding("utf8");
  serverProcess.stderr.setEncoding("utf8");
  serverProcess.stdout.on("data", (chunk) => {
    serverOutput += chunk;
  });
  serverProcess.stderr.on("data", (chunk) => {
    serverOutput += chunk;
  });

  await waitForHealth(mockPort);
});

after(async () => {
  await stopProcess();
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
});

test("mode patch updates one port without saving an unrelated API key draft", async () => {
  const config = await jsonRequest<{
    apiKey: string;
    ports: Array<{ port: number; mode: string }>;
  }>(`http://127.0.0.1:${webPort}/api/ports/${mockPort}/mode`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "empty" }),
  });

  assert.equal(config.apiKey, initialApiKey);
  assert.equal(config.ports.find((item) => item.port === mockPort)?.mode, "empty");

  const response = await fetch(
    `http://127.0.0.1:${mockPort}/v1/chat/completions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${initialApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: `GPT${mockPort}`, messages: [] }),
    }
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.choices?.[0]?.message?.content, null);
});

test("API key patch updates authentication without changing port modes", async () => {
  const nextApiKey = "sk-control-api-updated";
  const config = await jsonRequest<{
    apiKey: string;
    ports: Array<{ port: number; mode: string }>;
  }>(`http://127.0.0.1:${webPort}/api/config/api-key`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiKey: nextApiKey }),
  });

  assert.equal(config.apiKey, nextApiKey);
  assert.equal(config.ports.find((item) => item.port === mockPort)?.mode, "empty");

  const oldKeyResponse = await fetch(`http://127.0.0.1:${mockPort}/model`, {
    headers: { Authorization: `Bearer ${initialApiKey}` },
  });
  assert.equal(oldKeyResponse.status, 401);

  const newKeyResponse = await fetch(`http://127.0.0.1:${mockPort}/model`, {
    headers: { Authorization: `Bearer ${nextApiKey}` },
  });
  assert.equal(newKeyResponse.status, 200);
});

test("request logs expose mode and duration and can be cleared", async () => {
  const logsResponse = await jsonRequest<{
    logs: Array<{ mode: string; status: number; durationMs: number }>;
  }>(`http://127.0.0.1:${webPort}/api/request-logs`);

  const log = logsResponse.logs.find((item) => item.mode === "empty");
  assert.ok(log, "empty-mode request is logged");
  assert.equal(log.status, 200);
  assert.equal(typeof log.durationMs, "number");
  assert.ok(log.durationMs >= 0);

  const cleared = await jsonRequest<{ logs: unknown[] }>(
    `http://127.0.0.1:${webPort}/api/request-logs`,
    { method: "DELETE" }
  );
  assert.deepEqual(cleared.logs, []);
});

test("control API does not opt into cross-origin access", async () => {
  const response = await fetch(
    `http://127.0.0.1:${webPort}/api/config`,
    { headers: { Origin: "https://evil.example" } }
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
});

test("control health response does not expose configuration", async () => {
  const response = await fetch(
    `http://127.0.0.1:${webPort}/api/health`
  );
  assert.equal(response.status, 200);

  const payload = await response.json() as Record<string, unknown>;
  assert.equal(payload.ok, true);
  assert.equal("config" in payload, false);
  assert.equal("apiKey" in payload, false);
});

test("bulk config update leaves memory and disk unchanged when a new port cannot start", async () => {
  const blockedPort = await getFreePort(new Set([webPort, mockPort, 5004]));
  const blocker = createServer();
  await new Promise<void>((resolve, reject) => {
    blocker.once("error", reject);
    blocker.listen(blockedPort, "0.0.0.0", resolve);
  });

  try {
    const response = await fetch(`http://127.0.0.1:${webPort}/api/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        apiKey: initialApiKey,
        ports: [
          { port: mockPort, mode: "empty" },
          { port: blockedPort, mode: "success" },
        ],
      }),
    });
    assert.equal(response.status, 409);

    const config = await jsonRequest<{
      ports: Array<{ port: number; mode: string }>;
    }>(`http://127.0.0.1:${webPort}/api/config`);
    assert.deepEqual(
      config.ports.map(({ port, mode }) => ({ port, mode })),
      [{ port: mockPort, mode: "empty" }]
    );

    const persisted = JSON.parse(
      await readFile(path.join(tempRoot, "data", "config.json"), "utf8")
    ) as { ports: Array<{ port: number; mode: string }> };
    assert.deepEqual(persisted.ports, [{ port: mockPort, mode: "empty" }]);
  } finally {
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
  }
});

test("adding a port skips occupied candidates instead of failing immediately", async () => {
  let blocker: Server | undefined;
  try {
    blocker = createServer();
    await new Promise<void>((resolve, reject) => {
      blocker?.once("error", reject);
      blocker?.listen(5004, "0.0.0.0", resolve);
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    blocker = undefined;
  }

  try {
    const config = await jsonRequest<{
      ports: Array<{ port: number }>;
    }>(`http://127.0.0.1:${webPort}/api/ports`, { method: "POST" });
    const added = config.ports.find((item) => item.port !== mockPort)?.port;
    assert.ok(added, "a port was added");
    assert.notEqual(added, 5004);
    await waitForHealth(added);
  } finally {
    if (blocker) {
      await new Promise<void>((resolve) => blocker?.close(() => resolve()));
    }
  }
});
