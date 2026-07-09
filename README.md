# 模拟接口响应控制台

这是一个本地运行的轻量模拟工具，用来稳定模拟 OpenAI Chat API 返回结果。它会启动一个网页控制台和多个相互独立的模拟端口。

## 端口

- 控制台: http://localhost:5000
- 模拟端口默认 3 个（5001、5002、5003），可在控制台中增减，最少 1 个，最多 12 个

每个模拟端口都支持：

- 聊天接口: `POST /v1/chat/completions`
- 模型列表: `GET /model`
- OpenAI 兼容模型列表: `GET /v1/models`

控制台默认只展示基础地址与聊天接口，后端仍保留模型相关兼容路径。

## 模型名

每个端口对应一个模型名，格式为 `GPT{端口号}`，比如 5001 对应 `GPT5001`。

## 返回模式

每个端口都在控制台中独立配置返回模式，不随机。

可选返回模式：

- `200 - 成功`：返回 OpenAI Chat 风格响应结构
- `200 - 空回(null)`：返回空响应，用于测试客户端空响应处理
- `429 - 限流`：返回 429 错误
- `403 - 拒绝`：返回 403 错误
- `401 - 鉴权失败`：返回 401 错误
- `500 - 服务错误`：返回 500 错误
- `503 - 不可用`：返回 503 错误
- `504 - 超时`：返回 504 错误

### 空回模式说明

空回是一个返回模式，用于兼容性和异常链路测试。选择 `200 - 空回(null)` 后，端口进入空回模式，后端根据请求是否带 `stream: true` 返回不同协议内容：

普通请求（不带 `stream: true`）：

- HTTP 状态码：200
- Content-Type: application/json; charset=utf-8
- 响应体：`null`

流式请求（带 `stream: true`）：

- HTTP 状态码：200
- Content-Type: text/event-stream; charset=utf-8
- 响应体：

  ```
  data: null

  data: [DONE]
  ```

注意：空回不是标准 Chat Completion 响应，它的价值是让 NewAPI、SDK、调用方暴露空响应处理问题。鉴权失败时仍返回 401 错误对象，不进入空回。`/model` 和 `/v1/models` 不受空回模式影响。

接口密钥是统一 Bearer Token，所有模拟端口共用。

## 连接方式

如果 NewAPI 直接运行在本机，填写普通本机地址：

- 基础地址: `http://localhost:5001/v1`
- 聊天接口: `http://localhost:5001/v1/chat/completions`

如果 NewAPI 运行在本机 Docker Desktop 容器内，容器访问宿主机请填写 Docker 地址：

- 基础地址: `http://host.docker.internal:5001/v1`
- 聊天接口: `http://host.docker.internal:5001/v1/chat/completions`

模型列表也可直接测试（后端保留，控制台不展示）：

- 本机: `http://localhost:5001/model`
- Docker 容器内: `http://host.docker.internal:5001/model`
- OpenAI 兼容: `http://localhost:5001/v1/models`

## 一键启动

双击根目录下的：

```bat
一键启动.bat
```

启动脚本会：

- 检查 Node.js
- 在缺少 `node_modules` 时自动执行 `npm install`
- 执行 `npm run build`
- 后台启动 `node dist/server/index.js`
- 写入 `mock-api.pid`
- 打开 http://localhost:5000
- 保持启动终端守护，按 `Ctrl+C` 会自动执行关闭逻辑并释放端口

关闭方式：

- 在 `一键启动.bat` 的终端窗口中按 `Ctrl+C`
- 或在命令行执行 `一键启动.bat stop`

关闭逻辑会读取 `mock-api.pid`，并校验目标进程确实是当前项目的 `dist/server/index.js` 后再停止服务。

## 请求示例

```bat
curl http://localhost:5001/v1/chat/completions ^
  -H "Authorization: Bearer sk-mock-local-test" ^
  -H "Content-Type: application/json" ^
  -d "{\"model\":\"GPT5001\",\"messages\":[{\"role\":\"user\",\"content\":\"ping\"}]}"
```

```bat
curl http://localhost:5001/model ^
  -H "Authorization: Bearer sk-mock-local-test"
```

## 配置文件

配置保存在：

```text
data/config.json
```

重启后会保留接口密钥、端口数量和各端口的返回模式。

## 安全提醒

本工具仅建议在本机运行，不建议公网暴露。控制台没有登录鉴权，公网暴露会导致接口密钥和配置被随意修改。
