import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { fetchHealth, requestJson } from "../../src/web/api.ts";

test("fetchHealth reads the existing control API heartbeat", async () => {
  const server = createServer((request, response) => {
    assert.equal(request.url, "/api/health");
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ ok: true, time: "2026-07-12T00:00:00.000Z" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    const health = await fetchHealth(
      `http://127.0.0.1:${address.port}/api/health`
    );
    assert.equal(health.ok, true);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("requestJson aborts a response that never arrives", async () => {
  const server = createServer(() => {
    // Keep the connection open to reproduce a half-alive control API.
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    await assert.rejects(
      requestJson(`http://127.0.0.1:${address.port}/`, undefined, {
        timeoutMs: 100,
      }),
      /超时/
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
