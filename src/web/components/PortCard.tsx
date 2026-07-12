import type {
  EndpointSet,
  PortConfigView,
  ReturnMode,
  ReturnModeMeta,
} from "../../shared/contracts";
import { buildConnectionConfig } from "../ui-model";
import { ModeStatus, modeVisualMeta } from "./ModeStatus";

const endpointRows: Array<{ key: keyof EndpointSet; label: string }> = [
  { key: "baseUrl", label: "基础地址" },
  { key: "chatUrl", label: "聊天接口" },
];

export function PortCard({
  item,
  apiKey,
  environment,
  returnModes,
  isOnlyPort,
  busy,
  modePending,
  onModeChange,
  onRemove,
  onCopy,
}: {
  item: PortConfigView;
  apiKey: string;
  environment: "local" | "docker";
  returnModes: ReturnModeMeta[];
  isOnlyPort: boolean;
  busy: boolean;
  modePending: boolean;
  onModeChange: (port: number, mode: ReturnMode) => void;
  onRemove: (port: number) => void;
  onCopy: (text: string, label?: string) => Promise<void>;
}) {
  const meta = modeVisualMeta[item.mode];
  const endpoints = item[environment];
  const environmentLabel = environment === "local" ? "本机连接" : "Docker 连接";

  return (
    <article className="port-card">
      <div className="card-head">
        <div className="card-port">
          <span className="card-port-label">端口</span>
          <span className="card-port-num">{item.port}</span>
        </div>
        <div className="card-head-right">
          <ModeStatus mode={item.mode} status={item.status} />
          <button
            type="button"
            className="btn-delete"
            onClick={() => onRemove(item.port)}
            disabled={isOnlyPort || busy}
            aria-label={`删除端口 ${item.port}`}
            title={isOnlyPort ? "至少保留1个端口" : `删除端口 ${item.port}`}
          >
            删除
          </button>
        </div>
      </div>

      <div className="card-mode">
        <label htmlFor={`mode-${item.port}`}>返回模式</label>
        <select
          id={`mode-${item.port}`}
          value={item.mode}
          disabled={busy || modePending}
          aria-busy={modePending}
          onChange={(event) =>
            onModeChange(item.port, event.target.value as ReturnMode)
          }
        >
          {returnModes.map((mode) => (
            <option value={mode.mode} key={mode.mode}>
              {mode.label}
            </option>
          ))}
        </select>
        {modePending && <span className="field-state">正在切换...</span>}
      </div>

      <div className="card-model">
        <span className="card-model-label">模型名</span>
        <code className="card-model-value">{item.modelName}</code>
        <button
          type="button"
          className="btn-copy"
          onClick={() => onCopy(item.modelName, "模型名")}
          aria-label={`复制模型名 ${item.modelName}`}
        >
          复制
        </button>
      </div>

      <EndpointGroup
        title={environmentLabel}
        endpoints={endpoints}
        onCopy={onCopy}
      />

      <button
        type="button"
        className="btn-copy-config"
        onClick={() =>
          onCopy(
            buildConnectionConfig({
              baseUrl: endpoints.baseUrl,
              chatUrl: endpoints.chatUrl,
              modelName: item.modelName,
              apiKey,
            }),
            `${item.port} 端口连接配置`
          )
        }
      >
        复制连接配置
      </button>

      <p className="card-detail">{meta.detail}</p>
    </article>
  );
}

function EndpointGroup({
  title,
  endpoints,
  onCopy,
}: {
  title: string;
  endpoints: EndpointSet;
  onCopy: (text: string, label?: string) => Promise<void>;
}) {
  return (
    <div className="endpoint-group">
      <h3 className="endpoint-group-title">{title}</h3>
      <div className="endpoint-rows">
        {endpointRows.map((row) => {
          const value = endpoints[row.key];
          return (
            <div className="endpoint-row" key={row.key}>
              <span className="endpoint-row-label">{row.label}</span>
              <code className="endpoint-row-value">{value}</code>
              <button
                type="button"
                className="btn-copy"
                onClick={() => onCopy(value, row.label)}
                aria-label={`复制${row.label}`}
              >
                复制
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
