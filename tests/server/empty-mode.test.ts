import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverEntry = fileURLToPath(
  new URL("../../src/server/index.ts", import.meta.url)
);
const tsxLoader = import.meta.resolve("tsx");
const apiKey = "sk-empty-mode-test";

let serverProcess: ChildProcessWithoutNullStreams | undefined;
let tempRoot = "";
let webPort = 0;
let emptyPort = 0;
let successPort = 0;
let serverOutput = "";

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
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
      const port = address.port;
      server.close(() => resolve(port));
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(
  port: number,
  processToWatch = serverProcess,
  output = () => serverOutput,
  timeoutMs = 10_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (processToWatch?.exitCode !== null) {
      throw new Error(`Server exited early.\n${output()}`);
    }

    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) return;
    } catch {
      // Keep polling until the server is ready or the timeout expires.
    }

    await delay(100);
  }

  throw new Error(`Timed out waiting for mock server.\n${output()}`);
}

async function getDistinctFreePort(usedPorts: Set<number>): Promise<number> {
  let port = await getFreePort();
  while (usedPorts.has(port)) {
    port = await getFreePort();
  }
  usedPorts.add(port);
  return port;
}

async function waitForPidFile(
  pidFile: string,
  timeoutMs = 2_000
): Promise<{ pid: number; startedAt: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return JSON.parse(await readFile(pidFile, "utf8")) as {
        pid: number;
        startedAt: string;
      };
    } catch {
      await delay(50);
    }
  }
  throw new Error(`Timed out waiting for PID file: ${pidFile}`);
}

async function stopServer(): Promise<void> {
  if (!serverProcess || serverProcess.exitCode !== null) return;

  serverProcess.kill("SIGTERM");
  await Promise.race([
    once(serverProcess, "exit"),
    delay(3_000).then(() => serverProcess?.kill("SIGKILL")),
  ]);
}

async function stopProcess(
  processToStop: ChildProcessWithoutNullStreams | undefined
): Promise<void> {
  if (!processToStop || processToStop.exitCode !== null) return;

  processToStop.kill("SIGTERM");
  await Promise.race([
    once(processToStop, "exit"),
    delay(3_000).then(() => processToStop.kill("SIGKILL")),
  ]);
}

before(async () => {
  tempRoot = await mkdtemp(path.join(tmpdir(), "mock-empty-mode-"));
  await mkdir(path.join(tempRoot, "data"), { recursive: true });
  const usedPorts = new Set<number>();
  webPort = await getDistinctFreePort(usedPorts);
  emptyPort = await getDistinctFreePort(usedPorts);
  successPort = await getDistinctFreePort(usedPorts);
  await writeFile(
    path.join(tempRoot, "data", "config.json"),
    JSON.stringify({
      apiKey,
      ports: [
        { port: emptyPort, mode: "empty" },
        { port: successPort, mode: "success" },
      ],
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

  await waitForHealth(emptyPort);
  await waitForHealth(successPort);
});

after(async () => {
  await stopServer();
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
});

test("empty mode returns 200 with null chat message content", async () => {
  const response = await fetch(
    `http://127.0.0.1:${emptyPort}/v1/chat/completions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: `GPT${emptyPort}`,
        messages: [{ role: "user", content: "ping" }],
      }),
    }
  );

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.ok(payload && typeof payload === "object", "response body is an object");
  assert.equal(payload.choices?.[0]?.message?.role, "assistant");
  assert.equal(payload.choices?.[0]?.message?.content, null);
  assert.equal(payload.choices?.[0]?.finish_reason, "stop");
  assert.equal(payload.usage?.completion_tokens, 0);
});

test("empty mode streams 200 with null delta content then DONE", async () => {
  const response = await fetch(
    `http://127.0.0.1:${emptyPort}/v1/chat/completions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: `GPT${emptyPort}`,
        messages: [{ role: "user", content: "ping" }],
        stream: true,
      }),
    }
  );

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);

  const text = await response.text();
  const dataLines = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data: "));

  assert.ok(dataLines.length >= 2, text);
  assert.equal(dataLines.at(-1), "data: [DONE]");

  const firstPayload = JSON.parse(dataLines[0].slice("data: ".length));
  assert.ok(
    firstPayload && typeof firstPayload === "object",
    "stream chunk is an object"
  );
  assert.equal(firstPayload.object, "chat.completion.chunk");
  assert.equal(firstPayload.choices?.[0]?.delta?.role, "assistant");
  assert.equal(firstPayload.choices?.[0]?.delta?.content, null);
});

test("success mode streams 200 with assistant content, system time, and DONE", async () => {
  const response = await fetch(
    `http://127.0.0.1:${successPort}/v1/chat/completions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: `GPT${successPort}`,
        messages: [{ role: "user", content: "ping" }],
        stream: true,
      }),
    }
  );

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);

  const text = await response.text();
  const dataLines = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data: "));

  assert.ok(dataLines.length >= 2, text);
  assert.equal(dataLines.at(-1), "data: [DONE]");

  const firstPayload = JSON.parse(dataLines[0].slice("data: ".length));
  assert.ok(
    firstPayload && typeof firstPayload === "object",
    "stream chunk is an object"
  );
  assert.equal(firstPayload.object, "chat.completion.chunk");
  assert.equal(firstPayload.model, `GPT${successPort}`);
  assert.ok(firstPayload.system_time?.iso, "stream chunk includes system time");
  assert.equal(firstPayload.mock?.mode, "success");
  assert.equal(firstPayload.choices?.[0]?.delta?.role, "assistant");
  assert.match(
    firstPayload.choices?.[0]?.delta?.content ?? "",
    new RegExp(`mock success from port ${successPort}`)
  );
});

test("all configured error modes return their documented status codes", async () => {
  const modes = [
    ["rate_limit", 429],
    ["forbidden", 403],
    ["unauthorized", 401],
    ["server_error", 500],
    ["unavailable", 503],
    ["timeout", 504],
  ] as const;

  for (const [mode, status] of modes) {
    const updateResponse = await fetch(
      `http://127.0.0.1:${webPort}/api/ports/${successPort}/mode`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      }
    );
    assert.equal(updateResponse.status, 200, mode);

    const response = await fetch(
      `http://127.0.0.1:${successPort}/v1/chat/completions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: `GPT${successPort}`,
          messages: [{ role: "user", content: "ping" }],
        }),
      }
    );
    assert.equal(response.status, status, mode);
    const payload = await response.json();
    assert.equal(payload.mock?.mode, mode);
  }
});

test("invalid credentials return 401 regardless of the configured response mode", async () => {
  const response = await fetch(
    `http://127.0.0.1:${successPort}/v1/chat/completions`,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer wrong-key",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: `GPT${successPort}`,
        messages: [{ role: "user", content: "ping" }],
      }),
    }
  );

  assert.equal(response.status, 401);
  const payload = await response.json();
  assert.equal(payload.error?.code, "401");
  assert.equal(payload.mock?.mode, "unauthorized");
});

test("server exits when every configured mock port fails to start", async () => {
  const tempRootForFailedStart = await mkdtemp(
    path.join(tmpdir(), "mock-failed-start-")
  );
  const blockedPort = await getFreePort();
  const webPortForFailedStart = await getDistinctFreePort(
    new Set([blockedPort])
  );
  const blocker = createServer();
  let failedStartProcess: ChildProcessWithoutNullStreams | undefined;
  let output = "";

  await new Promise<void>((resolve, reject) => {
    blocker.once("error", reject);
    blocker.listen(blockedPort, "0.0.0.0", resolve);
  });

  try {
    await mkdir(path.join(tempRootForFailedStart, "data"), { recursive: true });
    await writeFile(
      path.join(tempRootForFailedStart, "data", "config.json"),
      JSON.stringify({
        apiKey,
        ports: [{ port: blockedPort, mode: "success" }],
      }),
      "utf8"
    );

    failedStartProcess = spawn(
      process.execPath,
      ["--import", tsxLoader, serverEntry],
      {
        cwd: tempRootForFailedStart,
        env: {
          ...process.env,
          FORCE_COLOR: "0",
          MOCK_WEB_PORT: String(webPortForFailedStart),
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    failedStartProcess.stdout.setEncoding("utf8");
    failedStartProcess.stderr.setEncoding("utf8");
    failedStartProcess.stdout.on("data", (chunk) => {
      output += chunk;
    });
    failedStartProcess.stderr.on("data", (chunk) => {
      output += chunk;
    });

    const exited = await Promise.race([
      once(failedStartProcess, "exit").then(() => true),
      delay(2_000).then(() => false),
    ]);

    assert.equal(exited, true, output);
    assert.notEqual(failedStartProcess.exitCode, 0);
    assert.match(output, /所有模拟端口启动失败/);
  } finally {
    await stopProcess(failedStartProcess);
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
    await rm(tempRootForFailedStart, { recursive: true, force: true });
  }
});

test("config files with a UTF-8 BOM still load configured mock ports", async () => {
  const tempRootWithBom = await mkdtemp(path.join(tmpdir(), "mock-bom-config-"));
  const usedPorts = new Set<number>();
  const webPortWithBom = await getDistinctFreePort(usedPorts);
  const mockPortWithBom = await getDistinctFreePort(usedPorts);
  let bomProcess: ChildProcessWithoutNullStreams | undefined;
  let output = "";

  try {
    await mkdir(path.join(tempRootWithBom, "data"), { recursive: true });
    await writeFile(
      path.join(tempRootWithBom, "data", "config.json"),
      `\uFEFF${JSON.stringify({
        apiKey,
        ports: [{ port: mockPortWithBom, mode: "success" }],
      })}`,
      "utf8"
    );

    bomProcess = spawn(process.execPath, ["--import", tsxLoader, serverEntry], {
      cwd: tempRootWithBom,
      env: {
        ...process.env,
        FORCE_COLOR: "0",
        MOCK_WEB_PORT: String(webPortWithBom),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    bomProcess.stdout.setEncoding("utf8");
    bomProcess.stderr.setEncoding("utf8");
    bomProcess.stdout.on("data", (chunk) => {
      output += chunk;
    });
    bomProcess.stderr.on("data", (chunk) => {
      output += chunk;
    });

    await waitForHealth(mockPortWithBom, bomProcess, () => output, 4_000);

    const response = await fetch(`http://127.0.0.1:${webPortWithBom}/api/config`);
    assert.equal(response.status, 200);
    const config = (await response.json()) as { ports: Array<{ port: number }> };
    assert.equal(config.ports[0]?.port, mockPortWithBom);
  } finally {
    await stopProcess(bomProcess);
    await rm(tempRootWithBom, { recursive: true, force: true });
  }
});

test("server writes PID metadata for the process it owns", async () => {
  const lifecycleRoot = await mkdtemp(path.join(tmpdir(), "mock-lifecycle-"));
  const usedPorts = new Set<number>();
  const lifecycleWebPort = await getDistinctFreePort(usedPorts);
  const lifecycleMockPort = await getDistinctFreePort(usedPorts);
  const pidFile = path.join(lifecycleRoot, "mock-api.pid.json");
  let lifecycleProcess: ChildProcessWithoutNullStreams | undefined;
  let output = "";

  try {
    await mkdir(path.join(lifecycleRoot, "data"), { recursive: true });
    await writeFile(
      path.join(lifecycleRoot, "data", "config.json"),
      JSON.stringify({
        apiKey,
        ports: [{ port: lifecycleMockPort, mode: "success" }],
      }),
      "utf8"
    );

    lifecycleProcess = spawn(
      process.execPath,
      ["--import", tsxLoader, serverEntry],
      {
        cwd: lifecycleRoot,
        env: {
          ...process.env,
          FORCE_COLOR: "0",
          MOCK_WEB_PORT: String(lifecycleWebPort),
          MOCK_API_PID_FILE: pidFile,
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    lifecycleProcess.stdout.setEncoding("utf8");
    lifecycleProcess.stderr.setEncoding("utf8");
    lifecycleProcess.stdout.on("data", (chunk) => {
      output += chunk;
    });
    lifecycleProcess.stderr.on("data", (chunk) => {
      output += chunk;
    });

    await waitForHealth(
      lifecycleMockPort,
      lifecycleProcess,
      () => output,
      4_000
    );
    const metadata = await waitForPidFile(pidFile);
    assert.equal(metadata.pid, lifecycleProcess.pid);
    assert.ok(Date.parse(metadata.startedAt), metadata.startedAt);

    await stopProcess(lifecycleProcess);
  } finally {
    await stopProcess(lifecycleProcess);
    await rm(lifecycleRoot, { recursive: true, force: true });
  }
});
