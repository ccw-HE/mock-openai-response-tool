import type { ReturnMode } from "../../shared/contracts";

type VisualMode = ReturnMode | "unknown";

export const modeVisualMeta: Record<
  VisualMode,
  { label: string; tone: string; detail: string }
> = {
  success: {
    label: "成功",
    tone: "ok",
    detail: "返回 200，非流式和流式请求都会包含正常内容与当前系统时间。",
  },
  empty: {
    label: "空回",
    tone: "empty",
    detail:
      "返回 200，响应结构正常但消息内容为 null，流式返回空内容 chunk 和 data: [DONE]。用于测试客户端空响应处理。",
  },
  rate_limit: {
    label: "限流",
    tone: "warn",
    detail: "返回 429，用于测试限流、重试和队列策略。",
  },
  forbidden: {
    label: "拒绝",
    tone: "bad",
    detail: "返回 403，用于模拟权限不足或访问被拒绝。",
  },
  unauthorized: {
    label: "鉴权失败",
    tone: "bad",
    detail: "返回 401，用于模拟密钥缺失或密钥错误。",
  },
  server_error: {
    label: "服务错误",
    tone: "bad",
    detail: "返回 500，用于模拟服务内部异常。",
  },
  unavailable: {
    label: "不可用",
    tone: "warn",
    detail: "返回 503，用于模拟服务维护或临时不可用。",
  },
  timeout: {
    label: "超时",
    tone: "warn",
    detail: "返回 504，用于模拟上游响应超时。",
  },
  unknown: {
    label: "未知",
    tone: "neutral",
    detail: "未识别的返回模式。",
  },
};

export function ModeStatus({
  mode,
  status,
  compact = false,
}: {
  mode: VisualMode;
  status: number;
  compact?: boolean;
}) {
  const meta = modeVisualMeta[mode];
  return (
    <span
      className={`mode-status mode-status-${meta.tone}${compact ? " mode-status-compact" : ""}`}
      data-mode={mode}
    >
      <ModeIcon mode={mode} />
      <span>{status} {meta.label}</span>
    </span>
  );
}

function ModeIcon({ mode }: { mode: VisualMode }) {
  return (
    <svg
      className={`mode-icon mode-icon-${mode}`}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      {mode === "success" && <path d="m3 8 3 3 7-7" />}
      {mode === "empty" && (
        <>
          <circle cx="8" cy="8" r="5" />
          <path d="M5 8h6" />
        </>
      )}
      {mode === "rate_limit" && <path d="M5 3v10M11 3v10" />}
      {mode === "forbidden" && (
        <>
          <circle cx="8" cy="8" r="5" />
          <path d="m4.5 4.5 7 7" />
        </>
      )}
      {mode === "unauthorized" && (
        <>
          <rect x="4" y="7" width="8" height="6" rx="1" />
          <path d="M6 7V5a2 2 0 0 1 4 0v2" />
        </>
      )}
      {mode === "server_error" && <path d="m4 4 8 8m0-8-8 8" />}
      {mode === "unavailable" && <path d="M8 2.5 14 13H2L8 2.5Zm0 3v3.5m0 2v.5" />}
      {mode === "timeout" && (
        <>
          <circle cx="8" cy="8" r="5" />
          <path d="M8 5v3l2 1.5" />
        </>
      )}
      {mode === "unknown" && <circle cx="8" cy="8" r="2" fill="currentColor" />}
    </svg>
  );
}
