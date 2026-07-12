import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { requestJson } from "../../src/web/api.ts";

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
