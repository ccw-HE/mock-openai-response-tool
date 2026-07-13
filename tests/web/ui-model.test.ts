import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ConnectionStatus } from "../../src/web/components/ConnectionStatus.tsx";
import { ModeStatus } from "../../src/web/components/ModeStatus.tsx";
import {
  advanceConnectionState,
  buildConnectionConfig,
  createSingleFlightGuard,
  formatLogTime,
  runPortModeUpdate,
  shouldPollLogs,
} from "../../src/web/ui-model.ts";

test("heartbeat failures progress from reconnecting to disconnected and recover", () => {
  let snapshot = advanceConnectionState(
    { state: "checking", failures: 0 },
    true
  );
  assert.deepEqual(snapshot, { state: "connected", failures: 0 });

  snapshot = advanceConnectionState(snapshot, false);
  assert.deepEqual(snapshot, { state: "reconnecting", failures: 1 });

  snapshot = advanceConnectionState(snapshot, false);
  assert.deepEqual(snapshot, { state: "reconnecting", failures: 2 });

  snapshot = advanceConnectionState(snapshot, false);
  assert.deepEqual(snapshot, { state: "disconnected", failures: 3 });

  snapshot = advanceConnectionState(snapshot, false);
  assert.deepEqual(snapshot, { state: "disconnected", failures: 3 });

  snapshot = advanceConnectionState(snapshot, true);
  assert.deepEqual(snapshot, { state: "connected", failures: 0 });
});

test("connection status renders all heartbeat states with compact copy", () => {
  const cases = [
    ["checking", "connection-status-checking", "检测连接"],
    ["connected", "connection-status-connected", "连接正常"],
    ["reconnecting", "connection-status-reconnecting", "中断重连"],
    ["disconnected", "connection-status-disconnected", "连接断开"],
  ] as const;

  for (const [state, className, label] of cases) {
    const html = renderToStaticMarkup(
      createElement(ConnectionStatus, { state })
    );
    assert.match(html, new RegExp(className));
    assert.match(html, new RegExp(label));
  }
});

test("success and empty modes render different icons, tones, and labels", () => {
  const success = renderToStaticMarkup(
    createElement(ModeStatus, { mode: "success", status: 200 })
  );
  const empty = renderToStaticMarkup(
    createElement(ModeStatus, { mode: "empty", status: 200 })
  );

  assert.match(success, /mode-status-ok/);
  assert.match(success, /mode-icon-success/);
  assert.match(success, /200 成功/);
  assert.match(empty, /mode-status-empty/);
  assert.match(empty, /mode-icon-empty/);
  assert.match(empty, /200 空回/);
  assert.notEqual(success, empty);
});

test("failed mode update restores the previous mode", async () => {
  const applied: string[] = [];
  await assert.rejects(
    runPortModeUpdate({
      nextMode: "empty",
      previousMode: "success",
      applyMode: (mode) => applied.push(mode),
      request: async () => {
        throw new Error("save failed");
      },
    }),
    /save failed/
  );

  assert.deepEqual(applied, ["empty", "success"]);
});

test("log polling stops while paused or hidden", () => {
  assert.equal(shouldPollLogs(false, "visible"), true);
  assert.equal(shouldPollLogs(true, "visible"), false);
  assert.equal(shouldPollLogs(false, "hidden"), false);
});

test("log polling allows only one in-flight request", () => {
  const guard = createSingleFlightGuard();
  assert.equal(guard.tryStart(), true);
  assert.equal(guard.tryStart(), false);
  guard.finish();
  assert.equal(guard.tryStart(), true);
});

test("log time is compact and connection config contains the useful fields", () => {
  assert.match(formatLogTime("2026-07-11T05:06:07.000Z"), /^\d{2}:\d{2}:\d{2}$/);
  const text = buildConnectionConfig({
    baseUrl: "http://localhost:5001/v1",
    chatUrl: "http://localhost:5001/v1/chat/completions",
    modelName: "GPT5001",
    apiKey: "sk-test",
  });
  assert.match(text, /基础地址: http:\/\/localhost:5001\/v1/);
  assert.match(text, /模型名: GPT5001/);
  assert.match(text, /接口密钥: sk-test/);
});
