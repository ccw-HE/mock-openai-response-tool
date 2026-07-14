# 模拟 API 响应控制台

[![CI](https://github.com/ccw-HE/mock-openai-response-tool/actions/workflows/ci.yml/badge.svg)](https://github.com/ccw-HE/mock-openai-response-tool/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ccw-HE/mock-openai-response-tool)](https://github.com/ccw-HE/mock-openai-response-tool/releases)
[![License](https://img.shields.io/github/license/ccw-HE/mock-openai-response-tool)](LICENSE)

这是一个本地运行的轻量模拟工具，用来稳定模拟 OpenAI Chat API 返回结果。它会启动一个网页控制台和多个相互独立的模拟端口。

## 环境要求

- Node.js 20 或更高版本
- npm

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

每个端口都在控制台中独立配置返回模式，不随机。控制台会立即保存模式修改；如果端口或配置写入失败，界面会恢复到修改前的模式并显示具体原因。

可选返回模式：

- `200 - 成功`：返回 OpenAI Chat 风格响应结构，非流式和流式请求都会包含正常内容与当前系统时间
- `200 - 空回(null)`：返回 200，响应结构正常但消息内容为 null，用于测试客户端空响应处理
- `429 - 限流`：返回 429 错误
- `403 - 拒绝`：返回 403 错误
- `401 - 鉴权失败`：返回 401 错误
- `500 - 服务错误`：返回 500 错误
- `503 - 不可用`：返回 503 错误
- `504 - 超时`：返回 504 错误

### 成功模式说明

成功模式用于模拟正常可用的 OpenAI Chat Completion 响应。

普通请求（不带 `stream: true`）：

- HTTP 状态码：200
- Content-Type: application/json; charset=utf-8
- 响应体：Chat Completion JSON 对象，包含 `system_time` 和 `choices[0].message.content`

流式请求（带 `stream: true`）：

- HTTP 状态码：200
- Content-Type: text/event-stream; charset=utf-8
- 响应体：OpenAI Chat Completion Chunk 风格 SSE，首个 chunk 的 `choices[0].delta.content` 是正常文本内容，并包含 `system_time`
- 流结尾：`data: [DONE]`

### 空回模式说明

空回是一个返回模式，用于兼容性和异常链路测试。选择 `200 - 空回(null)` 后，端口进入空回模式。后端会保持 OpenAI Chat Completion 兼容结构，但把业务消息内容置为 null：

普通请求（不带 `stream: true`）：

- HTTP 状态码：200
- Content-Type: application/json; charset=utf-8
- 响应体：Chat Completion JSON 对象，`choices[0].message.content` 为 `null`

流式请求（带 `stream: true`）：

- HTTP 状态码：200
- Content-Type: text/event-stream; charset=utf-8
- 响应体：

  ```
  data: {"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":null},"finish_reason":null}]}

  data: {"object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

  data: [DONE]
  ```

注意：空回不是成功内容响应，它的价值是让 NewAPI、SDK、调用方暴露空业务内容处理问题。鉴权失败时仍返回 401 错误对象，不进入空回。`/model` 和 `/v1/models` 不受空回模式影响。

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

## 命令行启动

```bash
npm install
npm run build
npm start
```

服务启动后，打开 http://localhost:5000。

## Windows 启动

双击根目录下的：

```bat
Start.bat
```

启动脚本会：

- 检查 Node.js
- 在缺少 `node_modules` 时自动执行 `npm install`
- 执行 `npm run build`
- 在当前终端前台启动 `node dist/server/index.js`
- 由服务进程写入包含 PID、启动时间和项目路径的 `mock-api.pid`
- 打开 http://localhost:5000
- 保持服务与启动终端处于同一控制台，避免终端看似正常但后台服务已经崩溃

如果配置里的部分模拟端口被占用，服务会保留能成功启动的端口并更新配置；如果所有模拟端口都启动失败，服务会直接退出并提示检查端口占用，避免控制台显示并不存在的模拟服务。

关闭方式：

- 在 `Start.bat` 的终端窗口中按 `Ctrl+C`
- 直接关闭该终端窗口
- 或在命令行执行 `Start.bat stop`

按 `Ctrl+C` 或直接关闭窗口时，Node 会随当前控制台结束。单独执行 `stop` 时，脚本会读取 `mock-api.pid`，并联合校验 PID、进程名、启动时间和项目路径后再停止服务；校验不一致时会拒绝结束进程。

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

## 控制台操作

- “本机 / Docker”切换只显示当前环境需要复制的连接地址，并记住上次选择
- 每个端口可以一次复制基础地址、聊天接口、模型名和接口密钥
- `200 - 成功` 与 `200 - 空回(null)` 使用不同图标和颜色，日志中也会显示具体模式
- 日志流显示最近 10 条请求、响应模式和耗时，支持暂停刷新与清空
- 添加端口时如果候选端口被占用，会自动继续尝试后续端口

配置读取兼容带 UTF-8 BOM 的 JSON 文件，手动用 Windows 工具编辑 `data/config.json` 后也能正常读取。

## 自检命令

上传或发布前建议执行：

```bat
npm test
npm run check
npm run build
```

也可以执行统一验证命令：

```bat
npm run verify
```

其中 `npm test` 会覆盖：

- `200 - 成功` 的流式响应必须返回正常 SSE chunk、内容和 `system_time`
- `200 - 空回(null)` 的流式/非流式响应必须保持空业务内容
- 所有模拟端口启动失败时必须退出，不能展示假端口
- 带 UTF-8 BOM 的配置文件必须能正常读取
- 控制台接口不允许跨域读取配置
- 健康检查不得返回接口密钥或完整配置

## 安全提醒

网页控制台只监听 `127.0.0.1`，只能从本机访问。模拟端口为了支持 Docker 连接会监听所有网络接口，请使用测试密钥，并通过系统防火墙限制不可信网络访问。不要把本工具直接暴露到公网。

安全问题请通过 [GitHub 私密漏洞报告](https://github.com/ccw-HE/mock-openai-response-tool/security/advisories/new) 提交，不要在公开 Issue 中披露漏洞细节。

## 参与贡献

欢迎提交问题和改进建议。开始修改前请阅读 [贡献指南](CONTRIBUTING.md)，提交前运行 `npm run verify`。

## 许可证

本项目使用 [MIT License](LICENSE)。
