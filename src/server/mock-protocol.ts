import type { ReturnMode, ReturnModeMeta } from "../shared/contracts.js";

export const LOCAL_HOST = "localhost";
export const DOCKER_HOST = "host.docker.internal";
export const OPENAI_API_BASE_PATH = "/v1";
export const CHAT_PATH = "/v1/chat/completions";
export const MODEL_PATH = "/model";
export const OPENAI_MODELS_PATH = "/v1/models";

export const RETURN_MODES: ReturnModeMeta[] = [
  { mode: "success", status: 200, label: "200 - 成功" },
  { mode: "empty", status: 200, label: "200 - 空回(null)" },
  { mode: "rate_limit", status: 429, label: "429 - 限流" },
  { mode: "forbidden", status: 403, label: "403 - 拒绝" },
  { mode: "unauthorized", status: 401, label: "401 - 鉴权失败" },
  { mode: "server_error", status: 500, label: "500 - 服务错误" },
  { mode: "unavailable", status: 503, label: "503 - 不可用" },
  { mode: "timeout", status: 504, label: "504 - 超时" },
];

export const STATUS_TO_MODE: Record<number, ReturnMode> = {
  200: "success",
  429: "rate_limit",
  403: "forbidden",
  401: "unauthorized",
  500: "server_error",
  503: "unavailable",
  504: "timeout",
};

export function modeToStatus(mode: ReturnMode): number {
  return RETURN_MODES.find((item) => item.mode === mode)?.status ?? 200;
}

export function isValidMode(value: unknown): value is ReturnMode {
  return (
    typeof value === "string" && RETURN_MODES.some((item) => item.mode === value)
  );
}

export function now() {
  const date = new Date();
  return {
    iso: date.toISOString(),
    local: date.toLocaleString("zh-CN", { hour12: false }),
    unixMs: date.getTime(),
  };
}

export function modelName(port: number): string {
  return `GPT${port}`;
}

export function endpointUrl(
  host: string,
  port: number,
  routePath: string
): string {
  return `http://${host}:${port}${routePath}`;
}

export function endpointSet(host: string, port: number) {
  return {
    baseUrl: endpointUrl(host, port, OPENAI_API_BASE_PATH),
    chatUrl: endpointUrl(host, port, CHAT_PATH),
    modelUrl: endpointUrl(host, port, MODEL_PATH),
    openaiModelsUrl: endpointUrl(host, port, OPENAI_MODELS_PATH),
  };
}
