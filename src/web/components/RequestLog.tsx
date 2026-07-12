import type { RequestLogEntry } from "../../shared/contracts";
import { formatLogTime } from "../ui-model";
import { ModeStatus } from "./ModeStatus";

export function RequestLog({
  logs,
  paused,
  clearing,
  onTogglePaused,
  onClear,
}: {
  logs: RequestLogEntry[];
  paused: boolean;
  clearing: boolean;
  onTogglePaused: () => void;
  onClear: () => void;
}) {
  return (
    <section className="request-log" aria-label="日志流">
      <div className="request-log-head">
        <div>
          <h2>日志流</h2>
          <p>最近 10 条模拟接口请求，包含返回模式与响应耗时。</p>
        </div>
        <div className="request-log-actions">
          <button type="button" className="btn-port" onClick={onTogglePaused}>
            {paused ? "继续刷新" : "暂停刷新"}
          </button>
          <button
            type="button"
            className="btn-port"
            onClick={onClear}
            disabled={clearing || logs.length === 0}
          >
            {clearing ? "清空中..." : "清空日志"}
          </button>
        </div>
      </div>

      {logs.length > 0 ? (
        <div className="request-log-list" role="list">
          {logs.map((log) => (
            <div className="request-log-row" role="listitem" key={log.id}>
              <time
                className="request-log-time"
                dateTime={log.isoTime}
                title={new Date(log.isoTime).toLocaleString("zh-CN", {
                  hour12: false,
                })}
              >
                {formatLogTime(log.isoTime)}
              </time>
              <span className="request-log-port">:{log.port}</span>
              <code className="request-log-route">
                {log.method} {log.path}
              </code>
              <ModeStatus mode={log.mode} status={log.status} compact />
              <span className="request-log-duration">{log.durationMs.toFixed(1)} ms</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="request-log-empty">
          暂无请求记录。调用任意模拟端口后，请求会显示在这里。
        </p>
      )}
    </section>
  );
}
