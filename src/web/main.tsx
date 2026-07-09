import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

type ReturnMode =
  | 'success'
  | 'empty'
  | 'rate_limit'
  | 'forbidden'
  | 'unauthorized'
  | 'server_error'
  | 'unavailable'
  | 'timeout'

type ReturnModeMeta = { mode: ReturnMode; status: number; label: string }

type EndpointSet = {
  baseUrl: string
  chatUrl: string
  modelUrl: string
  openaiModelsUrl: string
}
type PortConfig = {
  port: number
  mode: ReturnMode
  status: number
  modelName: string
  chatUrl: string
  modelUrl: string
  openaiModelsUrl: string
  local: EndpointSet
  docker: EndpointSet
}
type ConfigView = {
  apiKey: string
  updatedAt: string
  chatPath: string
  modelPath: string
  openaiModelsPath: string
  openaiApiBasePath: string
  webPort: number
  minPorts: number
  maxPorts: number
  portRange: { min: number; max: number }
  ports: PortConfig[]
  returnModes: ReturnModeMeta[]
}
type RequestLogEntry = {
  id: string
  isoTime: string
  port: number
  method: string
  path: string
  status: number
  mode: ReturnMode | 'unknown'
}

const modeMeta: Record<ReturnMode, { label: string; tone: string; detail: string }> = {
  success: { label: '成功', tone: 'ok', detail: '返回 200，非流式和流式请求都会包含正常内容与当前系统时间。' },
  empty: { label: '空回', tone: 'neutral', detail: '返回 200，响应结构正常但消息内容为 null，流式返回空内容 chunk 和 data: [DONE]。用于测试客户端空响应处理。' },
  rate_limit: { label: '限流', tone: 'warn', detail: '返回 429，用于测试限流、重试和队列策略。' },
  forbidden: { label: '拒绝', tone: 'bad', detail: '返回 403，用于模拟权限不足或访问被拒绝。' },
  unauthorized: { label: '鉴权失败', tone: 'bad', detail: '返回 401，用于模拟密钥缺失或密钥错误。' },
  server_error: { label: '服务错误', tone: 'bad', detail: '返回 500，用于模拟服务内部异常。' },
  unavailable: { label: '不可用', tone: 'warn', detail: '返回 503，用于模拟服务维护或临时不可用。' },
  timeout: { label: '超时', tone: 'warn', detail: '返回 504，用于模拟上游响应超时。' },
}

const endpointRows: Array<{ key: keyof EndpointSet; label: string }> = [
  { key: 'baseUrl', label: '基础地址' },
  { key: 'chatUrl', label: '聊天接口' },
]

function App() {
  const [config, setConfig] = useState<ConfigView | null>(null)
  const [requestLogs, setRequestLogs] = useState<RequestLogEntry[]>([])
  const [draftKey, setDraftKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [portBusy, setPortBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [noticeType, setNoticeType] = useState<'info' | 'success' | 'error'>('info')
  const [loadError, setLoadError] = useState('')

  function showNotice(message: string, type: 'info' | 'success' | 'error' = 'info') {
    setNotice(message)
    setNoticeType(type)
  }

  async function load() {
    const response = await fetch('/api/config')
    if (!response.ok) throw new Error('config request failed')
    const data = (await response.json()) as ConfigView
    setConfig(data)
    setDraftKey(data.apiKey)
    setLoadError('')
  }

  async function loadRequestLogs() {
    const response = await fetch('/api/request-logs')
    if (!response.ok) throw new Error('request logs failed')
    const data = (await response.json()) as { logs: RequestLogEntry[] }
    setRequestLogs(data.logs)
  }

  useEffect(() => {
    load().catch(() => setLoadError('读取配置失败，请确认控制台服务正在运行。'))
  }, [])

  useEffect(() => {
    void loadRequestLogs().catch(() => undefined)
    const timer = window.setInterval(() => {
      void loadRequestLogs().catch(() => undefined)
    }, 2000)
    return () => window.clearInterval(timer)
  }, [])

  async function save(next?: ConfigView) {
    const base = next ?? config
    if (!base) return

    setSaving(true)
    showNotice('')

    try {
      const response = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: draftKey,
          ports: base.ports.map((item) => ({ port: item.port, mode: item.mode })),
        }),
      })

      if (!response.ok) throw new Error('save request failed')

      const data = (await response.json()) as ConfigView
      setConfig(data)
      setDraftKey(data.apiKey)
      showNotice('配置已保存，各端口会立即按各自返回模式响应。', 'success')
    } catch {
      showNotice('保存失败，请确认服务仍在运行。', 'error')
    } finally {
      setSaving(false)
    }
  }

  function updateMode(port: number, mode: ReturnMode) {
    if (!config) return
    const next = {
      ...config,
      ports: config.ports.map((item) => (item.port === port ? { ...item, mode } : item)),
    }
    setConfig(next)
    void save(next)
  }

  async function addPort() {
    if (!config) return
    if (config.ports.length >= config.maxPorts) return

    setPortBusy(true)
    showNotice('')

    try {
      const response = await fetch('/api/ports', { method: 'POST' })
      if (!response.ok) {
        const err = await response.json() as { error?: string }
        throw new Error(err.error || '添加端口失败')
      }
      const data = (await response.json()) as ConfigView
      setConfig(data)
      showNotice(`已添加端口 ${data.ports[data.ports.length - 1].port}`, 'success')
    } catch (err) {
      showNotice((err as Error).message, 'error')
    } finally {
      setPortBusy(false)
    }
  }

  async function removePort(port: number) {
    if (!config) return
    if (config.ports.length <= config.minPorts) return

    setPortBusy(true)
    showNotice('')

    try {
      const response = await fetch(`/api/ports/${port}`, { method: 'DELETE' })
      if (!response.ok) {
        const err = await response.json() as { error?: string }
        throw new Error(err.error || '删除端口失败')
      }
      const data = (await response.json()) as ConfigView
      setConfig(data)
      showNotice(`已删除端口 ${port}`, 'success')
    } catch (err) {
      showNotice((err as Error).message, 'error')
    } finally {
      setPortBusy(false)
    }
  }

  async function copy(text: string, label = '内容') {
    try {
      await navigator.clipboard.writeText(text)
      showNotice(`${label}已复制到剪贴板。`, 'success')
    } catch {
      showNotice('复制失败，请手动选中路径复制。', 'error')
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
                setLoadError('')
                void load().catch(() =>
                  setLoadError('读取配置失败，请确认控制台服务正在运行。')
                )
              }}
            >
              重新连接
            </button>
          </section>
        ) : (
          <p className="loading-text">正在连接模拟接口响应控制台...</p>
        )}
      </main>
    )
  }

  const portCount = config.ports.length
  const canAdd = portCount < config.maxPorts && !portBusy
  const canRemove = portCount > config.minPorts && !portBusy
  const maxPort = Math.max(...config.ports.map((p) => p.port))

  return (
    <main className="shell">
      {/* 顶部状态栏 */}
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
        </div>
      </header>

      {/* 全局设置区 */}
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
            aria-label="接口密钥"
          />
          <button type="button" className="btn-primary" onClick={() => save()} disabled={saving}>
            {saving ? '保存中...' : '保存密钥'}
          </button>
        </div>
      </section>

      {/* 端口工具栏 */}
      <section className="port-toolbar" aria-label="端口管理">
        <span className="port-toolbar-count">端口 {portCount} / {config.maxPorts}</span>
        <div className="port-toolbar-actions">
          <button
            type="button"
            className="btn-port"
            onClick={addPort}
            disabled={!canAdd}
            aria-label="添加端口"
          >
            添加端口
          </button>
          <button
            type="button"
            className="btn-port btn-port-danger"
            onClick={() => removePort(maxPort)}
            disabled={!canRemove}
            aria-label={`删除端口 ${maxPort}`}
          >
            删除端口 {maxPort}
          </button>
        </div>
      </section>

      {/* 端口卡片网格 */}
      <section className="ports" aria-label="端口配置">
        {config.ports.map((item) => {
          const meta = modeMeta[item.mode]
          const isOnlyPort = config.ports.length <= config.minPorts
          return (
            <article className="port-card" key={item.port}>
              {/* 卡片头部 */}
              <div className="card-head">
                <div className="card-port">
                  <span className="card-port-label">端口</span>
                  <span className="card-port-num">{item.port}</span>
                </div>
                <div className="card-head-right">
                  <span className={`badge badge-${meta.tone}`}>
                    {item.status} {meta.label}
                  </span>
                  <button
                    type="button"
                    className="btn-delete"
                    onClick={() => removePort(item.port)}
                    disabled={isOnlyPort || portBusy}
                    aria-label={`删除端口 ${item.port}`}
                    title={isOnlyPort ? '至少保留1个端口' : `删除端口 ${item.port}`}
                  >
                    删除
                  </button>
                </div>
              </div>

              {/* 返回模式选择 */}
              <div className="card-mode">
                <label htmlFor={`mode-${item.port}`}>返回模式</label>
                <select
                  id={`mode-${item.port}`}
                  value={item.mode}
                  onChange={(event) => updateMode(item.port, event.target.value as ReturnMode)}
                >
                  {config.returnModes.map((rm) => (
                    <option value={rm.mode} key={rm.mode}>
                      {rm.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* 模型名 */}
              <div className="card-model">
                <span className="card-model-label">模型名</span>
                <code className="card-model-value">{item.modelName}</code>
                <button
                  type="button"
                  className="btn-copy"
                  onClick={() => copy(item.modelName, '模型名')}
                  aria-label={`复制模型名 ${item.modelName}`}
                >
                  复制
                </button>
              </div>

              {/* 连接路径 */}
              <EndpointGroup title="本机连接" endpoints={item.local} onCopy={copy} />
              <EndpointGroup title="Docker 连接" endpoints={item.docker} onCopy={copy} />

              {/* 模式说明 */}
              <p className="card-detail">{meta.detail}</p>
            </article>
          )
        })}
      </section>

      {/* 日志流 */}
      <section className="request-log" aria-label="日志流">
        <div className="request-log-head">
          <h2>日志流</h2>
          <p>最近 10 条模拟接口请求，时间精确到秒。</p>
        </div>
        {requestLogs.length > 0 ? (
          <div className="request-log-list" role="list">
            {requestLogs.map((log) => (
              <div className="request-log-row" role="listitem" key={log.id}>
                <time className="request-log-time" dateTime={log.isoTime}>
                  {formatLogTime(log.isoTime)}
                </time>
                <span className="request-log-port">:{log.port}</span>
                <code className="request-log-route">
                  {log.method} {log.path}
                </code>
                <span className={`request-log-status request-log-status-${statusTone(log.status)}`}>
                  {log.status}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="request-log-empty">暂无请求记录。</p>
        )}
      </section>

      {/* 页脚状态 */}
      <footer className="footer">
        <span className="footer-time">
          最后保存：{new Date(config.updatedAt).toLocaleString('zh-CN', { hour12: false })}
        </span>
        <span className={`footer-notice footer-notice-${noticeType}`}>
          {notice || '本工具仅建议本机运行，不建议公网暴露。'}
        </span>
      </footer>
    </main>
  )
}

function formatLogTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function statusTone(status: number) {
  if (status >= 200 && status < 300) return 'ok'
  if (status >= 400 && status < 500) return 'warn'
  if (status >= 500) return 'bad'
  return 'neutral'
}

function EndpointGroup({
  title,
  endpoints,
  onCopy,
}: {
  title: string
  endpoints: EndpointSet
  onCopy: (text: string, label?: string) => Promise<void>
}) {
  return (
    <div className="endpoint-group">
      <h3 className="endpoint-group-title">{title}</h3>
      <div className="endpoint-rows">
        {endpointRows.map((row) => {
          const value = endpoints[row.key]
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
          )
        })}
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
