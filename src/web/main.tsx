import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ConfigView, ReturnMode } from "../shared/contracts";
import {
  addPort as addPortRequest,
  clearRequestLogs,
  fetchConfig,
  fetchHealth,
  fetchRequestLogs,
  patchApiKey,
  patchPortMode,
  removePort as removePortRequest,
} from "./api";
import { ConnectionStatus } from "./components/ConnectionStatus";
import { PortCard } from "./components/PortCard";
import { RequestLog } from "./components/RequestLog";
import {
  advanceConnectionState,
  createSingleFlightGuard,
  runPortModeUpdate,
  shouldPollLogs,
  type ConnectionSnapshot,
} from "./ui-model";
import "./styles.css";

type Environment = "local" | "docker";

function getInitialEnvironment(): Environment {
  try {
    return localStorage.getItem("mock-api-environment") === "docker"
      ? "docker"
      : "local";
  } catch {
    return "local";
  }
}

function App() {
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [requestLogs, setRequestLogs] = useState<
    Awaited<ReturnType<typeof fetchRequestLogs>>
  >([]);
  const [draftKey, setDraftKey] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [portBusy, setPortBusy] = useState(false);
  const [pendingModes, setPendingModes] = useState<Set<number>>(new Set());
  const [logsPaused, setLogsPaused] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [environment, setEnvironment] = useState<Environment>(
    getInitialEnvironment
  );
  const [notice, setNotice] = useState("");
  const [noticeType, setNoticeType] = useState<
    "info" | "success" | "error"
  >("info");
  const [loadError, setLoadError] = useState("");
  const [connection, setConnection] = useState<ConnectionSnapshot>({
    state: "checking",
    failures: 0,
  });

  function showNotice(
    message: string,
    type: "info" | "success" | "error" = "info"
  ) {
    setNotice(message);
    setNoticeType(type);
  }

  async function load() {
    const data = await fetchConfig();
    setConfig(data);
    setDraftKey(data.apiKey);
    setLoadError("");
  }

  useEffect(() => {
    load().catch(() =>
      setLoadError("读取配置失败，请确认控制台服务正在运行。")
    );
  }, []);

  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let activeRequest: AbortController | null = null;

    const probe = async () => {
      const controller = new AbortController();
      activeRequest = controller;
      let heartbeatOk = false;

      try {
        const health = await fetchHealth("/api/health", controller.signal);
        heartbeatOk = health.ok;
      } catch {
        heartbeatOk = false;
      } finally {
        if (activeRequest === controller) activeRequest = null;
        if (disposed) return;

        setConnection((current) =>
          advanceConnectionState(current, heartbeatOk)
        );
        timer = window.setTimeout(() => void probe(), 2_000);
      }
    };

    void probe();
    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
      activeRequest?.abort();
    };
  }, []);

  useEffect(() => {
    const guard = createSingleFlightGuard();
    let activeRequest: AbortController | null = null;

    const refresh = () => {
      if (!shouldPollLogs(logsPaused, document.visibilityState)) {
        activeRequest?.abort();
        return;
      }
      if (!guard.tryStart()) return;

      const controller = new AbortController();
      activeRequest = controller;
      void fetchRequestLogs(controller.signal)
        .then(setRequestLogs)
        .catch(() => undefined)
        .finally(() => {
          if (activeRequest === controller) activeRequest = null;
          guard.finish();
        });
    };

    refresh();
    const timer = window.setInterval(refresh, 2000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      activeRequest?.abort();
    };
  }, [logsPaused]);

  function selectEnvironment(next: Environment) {
    setEnvironment(next);
    try {
      localStorage.setItem("mock-api-environment", next);
    } catch {
      // The selection still works when storage is unavailable.
    }
  }

  async function saveApiKey() {
    if (!config) return;
    setSavingKey(true);
    showNotice("");
    try {
      const data = await patchApiKey(draftKey);
      setConfig((current) =>
        current
          ? { ...current, apiKey: data.apiKey, updatedAt: data.updatedAt }
          : data
      );
      setDraftKey(data.apiKey);
      showNotice("接口密钥已保存。", "success");
    } catch (error) {
      showNotice((error as Error).message, "error");
    } finally {
      setSavingKey(false);
    }
  }

  async function updateMode(port: number, nextMode: ReturnMode) {
    const previousMode = config?.ports.find((item) => item.port === port)?.mode;
    if (!config || !previousMode || pendingModes.has(port)) return;

    const applyMode = (mode: ReturnMode) => {
      setConfig((current) =>
        current
          ? {
              ...current,
              ports: current.ports.map((item) =>
                item.port === port
                  ? {
                      ...item,
                      mode,
                      status:
                        current.returnModes.find((entry) => entry.mode === mode)
                          ?.status ?? item.status,
                    }
                  : item
              ),
            }
          : current
      );
    };

    setPendingModes((current) => new Set(current).add(port));
    showNotice("");
    try {
      await runPortModeUpdate({
        nextMode,
        previousMode,
        applyMode,
        request: async () => {
          const data = await patchPortMode(port, nextMode);
          const confirmed = data.ports.find((item) => item.port === port);
          setConfig((current) =>
            current && confirmed
              ? {
                  ...current,
                  updatedAt: data.updatedAt,
                  ports: current.ports.map((item) =>
                    item.port === port ? confirmed : item
                  ),
                }
              : current
          );
        },
      });
      showNotice(`端口 ${port} 已切换返回模式。`, "success");
    } catch (error) {
      showNotice(`端口 ${port} 切换失败：${(error as Error).message}`, "error");
    } finally {
      setPendingModes((current) => {
        const next = new Set(current);
        next.delete(port);
        return next;
      });
    }
  }

  async function addPort() {
    if (!config || config.ports.length >= config.maxPorts) return;
    setPortBusy(true);
    showNotice("");
    try {
      const data = await addPortRequest();
      const previousPorts = new Set(config.ports.map((item) => item.port));
      const added = data.ports.find((item) => !previousPorts.has(item.port));
      setConfig(data);
      showNotice(
        added ? `已添加端口 ${added.port}` : "端口已添加。",
        "success"
      );
    } catch (error) {
      showNotice((error as Error).message, "error");
    } finally {
      setPortBusy(false);
    }
  }

  async function removePort(port: number) {
    if (!config || config.ports.length <= config.minPorts) return;
    if (!window.confirm(`确定删除端口 ${port}？正在使用该端口的请求会立即中断。`)) {
      return;
    }

    setPortBusy(true);
    showNotice("");
    try {
      const data = await removePortRequest(port);
      setConfig(data);
      showNotice(`已删除端口 ${port}`, "success");
    } catch (error) {
      showNotice((error as Error).message, "error");
    } finally {
      setPortBusy(false);
    }
  }

  async function clearLogs() {
    setClearingLogs(true);
    try {
      const data = await clearRequestLogs();
      setRequestLogs(data.logs);
      showNotice("日志已清空。", "success");
    } catch (error) {
      showNotice((error as Error).message, "error");
    } finally {
      setClearingLogs(false);
    }
  }

  async function copy(text: string, label = "内容") {
    try {
      await navigator.clipboard.writeText(text);
      showNotice(`${label}已复制到剪贴板。`, "success");
    } catch {
      showNotice("复制失败，请手动选中内容复制。", "error");
    }
  }

  if (!config) {
    return (
      <main className="shell loading" aria-live="polite">
        {loadError ? (
          <section className="load-error" role="alert" aria-label="配置读取失败">
            <h1>控制台连接失败</h1>
            <p>{loadError}</p>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                setLoadError("");
                void load().catch(() =>
                  setLoadError("读取配置失败，请确认控制台服务正在运行。")
                );
              }}
            >
              重新连接
            </button>
          </section>
        ) : (
          <p className="loading-text">正在连接模拟接口响应控制台...</p>
        )}
      </main>
    );
  }

  const portCount = config.ports.length;
  const canAdd =
    portCount < config.maxPorts && !portBusy && pendingModes.size === 0;

  return (
    <main className="shell">
      <header className="topbar">
        <div className="topbar-title">
          <h1>模拟 API 响应控制台</h1>
        </div>
        <div className="topbar-meta">
          <div className="meta-item">
            <span className="meta-label">控制台地址</span>
            <code className="meta-value">http://localhost:{config.webPort}</code>
          </div>
          <div className="meta-item">
            <span className="meta-label">聊天接口</span>
            <code className="meta-value">POST {config.chatPath}</code>
          </div>
          <div className="meta-item">
            <span className="meta-label">模拟端口</span>
            <span className="meta-value">{portCount} / {config.maxPorts}</span>
          </div>
          <ConnectionStatus state={connection.state} />
        </div>
      </header>

      <section className="settings" aria-label="全局设置">
        <div className="settings-label">
          <label htmlFor="api-key">接口密钥</label>
          <p className="settings-hint">所有模拟端口共用此 Bearer Token。</p>
        </div>
        <div className="settings-input">
          <input
            id="api-key"
            type="text"
            value={draftKey}
            onChange={(event) => setDraftKey(event.target.value)}
            spellCheck={false}
            placeholder="sk-..."
          />
          <button
            type="button"
            className="btn-primary"
            onClick={saveApiKey}
            disabled={savingKey}
          >
            {savingKey ? "保存中..." : "保存密钥"}
          </button>
        </div>
      </section>

      <section className="port-toolbar" aria-label="端口管理">
        <span className="port-toolbar-count">端口 {portCount} / {config.maxPorts}</span>
        <div className="port-toolbar-actions">
          <div className="environment-switch" aria-label="连接环境">
            <button
              type="button"
              className={environment === "local" ? "is-active" : ""}
              aria-pressed={environment === "local"}
              onClick={() => selectEnvironment("local")}
            >
              本机
            </button>
            <button
              type="button"
              className={environment === "docker" ? "is-active" : ""}
              aria-pressed={environment === "docker"}
              onClick={() => selectEnvironment("docker")}
            >
              Docker
            </button>
          </div>
          <button
            type="button"
            className="btn-port"
            onClick={addPort}
            disabled={!canAdd}
          >
            添加端口
          </button>
        </div>
      </section>

      <section className="ports" aria-label="端口配置">
        {config.ports.map((item) => (
          <PortCard
            key={item.port}
            item={item}
            apiKey={config.apiKey}
            environment={environment}
            returnModes={config.returnModes}
            isOnlyPort={portCount <= config.minPorts}
            busy={portBusy}
            modePending={pendingModes.has(item.port)}
            onModeChange={updateMode}
            onRemove={removePort}
            onCopy={copy}
          />
        ))}
      </section>

      <RequestLog
        logs={requestLogs}
        paused={logsPaused}
        clearing={clearingLogs}
        onTogglePaused={() => setLogsPaused((value) => !value)}
        onClear={clearLogs}
      />

      <footer className="footer">
        <span className="footer-time">
          最后保存：{new Date(config.updatedAt).toLocaleString("zh-CN", {
            hour12: false,
          })}
        </span>
        <span
          className={`footer-notice footer-notice-${noticeType}`}
          role={noticeType === "error" ? "alert" : "status"}
          aria-live={noticeType === "error" ? "assertive" : "polite"}
        >
          {notice || "本工具仅用于本地开发测试。"}
        </span>
      </footer>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
