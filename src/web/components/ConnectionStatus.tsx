import type { ConnectionState } from "../ui-model";

const connectionLabels: Record<ConnectionState, string> = {
  checking: "检测连接",
  connected: "连接正常",
  reconnecting: "中断重连",
  disconnected: "连接断开",
};

export function ConnectionStatus({ state }: { state: ConnectionState }) {
  const label = connectionLabels[state];

  return (
    <div
      className={`connection-status connection-status-${state}`}
      role="status"
      aria-live="polite"
      aria-label={`控制台${label}`}
    >
      <span className="connection-status-dot" aria-hidden="true" />
      <span className="connection-status-label">{label}</span>
    </div>
  );
}
