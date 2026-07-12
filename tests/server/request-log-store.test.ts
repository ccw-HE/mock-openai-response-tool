import test from "node:test";
import assert from "node:assert/strict";
import { RequestLogStore } from "../../src/server/request-log-store.ts";

test("discard removes timing state for an aborted request", () => {
  const store = new RequestLogStore();
  store.start("aborted-request", 10n);
  store.discard("aborted-request");

  assert.equal(store.finish("aborted-request", 20n), undefined);
});

test("finish returns duration once and removes timing state", () => {
  const store = new RequestLogStore();
  store.start("completed-request", 1_000_000n);

  assert.equal(store.finish("completed-request", 3_500_000n), 2.5);
  assert.equal(store.finish("completed-request", 5_000_000n), undefined);
});
