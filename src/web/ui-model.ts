import type { ReturnMode } from "../shared/contracts";

export async function runPortModeUpdate({
  nextMode,
  previousMode,
  applyMode,
  request,
}: {
  nextMode: ReturnMode;
  previousMode: ReturnMode;
  applyMode: (mode: ReturnMode) => void;
  request: () => Promise<unknown>;
}): Promise<void> {
  applyMode(nextMode);
  try {
    await request();
  } catch (error) {
    applyMode(previousMode);
    throw error;
  }
}

export function shouldPollLogs(
  paused: boolean,
  visibilityState: DocumentVisibilityState
): boolean {
  return !paused && visibilityState === "visible";
}

export function createSingleFlightGuard() {
  let inFlight = false;
  return {
    tryStart(): boolean {
      if (inFlight) return false;
      inFlight = true;
      return true;
    },
    finish(): void {
      inFlight = false;
    },
  };
}

export function formatLogTime(value: string): string {
  return new Date(value).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function buildConnectionConfig({
  baseUrl,
  chatUrl,
  modelName,
  apiKey,
}: {
  baseUrl: string;
  chatUrl: string;
  modelName: string;
  apiKey: string;
}): string {
  return [
    `基础地址: ${baseUrl}`,
    `聊天接口: ${chatUrl}`,
    `模型名: ${modelName}`,
    `接口密钥: ${apiKey}`,
  ].join("\n");
}
