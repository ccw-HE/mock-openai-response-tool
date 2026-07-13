import type {
  ConfigView,
  RequestLogEntry,
  ReturnMode,
} from "../shared/contracts";

export async function requestJson<T>(
  url: string,
  init?: RequestInit,
  { timeoutMs = 5_000 }: { timeoutMs?: number } = {}
): Promise<T> {
  const controller = new AbortController();
  const externalSignal = init?.signal;
  let timedOut = false;
  const forwardAbort = () => controller.abort(externalSignal?.reason);

  if (externalSignal?.aborted) {
    forwardAbort();
  } else {
    externalSignal?.addEventListener("abort", forwardAbort, { once: true });
  }

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();
    let payload: (T & { error?: string }) | undefined;
    try {
      payload = text ? (JSON.parse(text) as T & { error?: string }) : undefined;
    } catch {
      throw new Error(
        response.ok
          ? "服务返回了无法解析的数据"
          : `请求失败 (${response.status})`
      );
    }
    if (!response.ok) {
      throw new Error(payload?.error || `请求失败 (${response.status})`);
    }
    return payload as T;
  } catch (error) {
    if (timedOut) {
      throw new Error(`请求超时（${timeoutMs}ms）`);
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener("abort", forwardAbort);
  }
}

export function fetchConfig(): Promise<ConfigView> {
  return requestJson("/api/config");
}

export function fetchHealth(
  url = "/api/health",
  signal?: AbortSignal
): Promise<{ ok: boolean }> {
  return requestJson(url, { signal }, { timeoutMs: 3_000 });
}

export async function fetchRequestLogs(
  signal?: AbortSignal
): Promise<RequestLogEntry[]> {
  const payload = await requestJson<{ logs: RequestLogEntry[] }>(
    "/api/request-logs",
    { signal }
  );
  return payload.logs;
}

export function clearRequestLogs(): Promise<{ logs: RequestLogEntry[] }> {
  return requestJson("/api/request-logs", { method: "DELETE" });
}

export function patchApiKey(apiKey: string): Promise<ConfigView> {
  return requestJson("/api/config/api-key", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiKey }),
  });
}

export function patchPortMode(
  port: number,
  mode: ReturnMode
): Promise<ConfigView> {
  return requestJson(`/api/ports/${port}/mode`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
  });
}

export function addPort(): Promise<ConfigView> {
  return requestJson("/api/ports", { method: "POST" });
}

export function removePort(port: number): Promise<ConfigView> {
  return requestJson(`/api/ports/${port}`, { method: "DELETE" });
}
