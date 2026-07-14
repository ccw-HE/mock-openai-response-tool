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

## 模型名

每个端口对应一个模型名，格式为 `GPT{端口号}`，比如 5001 对应 `GPT5001`。

## 返回模式

每个端口都可以在控制台中单独选择返回模式，修改后自动保存。

可选返回模式：

- `200 - 成功`：返回 OpenAI Chat 风格响应结构，非流式和流式请求都会包含正常内容与当前系统时间
- `200 - 空回(null)`：返回 HTTP 200 和正常响应结构，但消息内容为 `null`
- `429 - 限流`：返回 429 错误
- `403 - 拒绝`：返回 403 错误
- `401 - 鉴权失败`：返回 401 错误
- `500 - 服务错误`：返回 500 错误
- `503 - 不可用`：返回 503 错误
- `504 - 超时`：返回 504 错误

### 成功模式说明

成功模式用于模拟正常可用的 OpenAI Chat Completion 响应。

非流式请求：

- HTTP 状态码：200
- Content-Type: application/json; charset=utf-8
- 响应体：Chat Completion JSON 对象，包含 `system_time` 和 `choices[0].message.content`

流式请求：

- HTTP 状态码：200
- Content-Type: text/event-stream; charset=utf-8
- 响应体：OpenAI Chat Completion Chunk 风格 SSE，首个 chunk 的 `choices[0].delta.content` 是正常文本内容，并包含 `system_time`
- 流结尾：`data: [DONE]`

### 空回模式说明

空回是成功响应，HTTP 状态码为 200，但消息内容为 `null`：

非流式请求：

- HTTP 状态码：200
- Content-Type: application/json; charset=utf-8
- 响应体：Chat Completion JSON 对象，`choices[0].message.content` 为 `null`

流式请求：

- HTTP 状态码：200
- Content-Type: text/event-stream; charset=utf-8
- 响应体：

  ```
  data: {"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":null},"finish_reason":null}]}

  data: {"object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

  data: [DONE]
  ```

接口密钥是统一 Bearer Token，所有模拟端口共用。

## 连接方式

如果 NewAPI 直接运行在本机，填写普通本机地址：

- 基础地址: `http://localhost:5001/v1`
- 聊天接口: `http://localhost:5001/v1/chat/completions`

如果 NewAPI 运行在 Docker 容器中，请使用容器可访问的宿主机地址。Docker Desktop 可使用 `host.docker.internal`，Linux Docker 通常使用宿主机 IP。

- 基础地址: `http://<宿主机地址>:5001/v1`
- 聊天接口: `http://<宿主机地址>:5001/v1/chat/completions`

模型列表也可直接测试：

- 本机: `http://localhost:5001/model`
- Docker 容器内: `http://<宿主机地址>:5001/model`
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

脚本会自动安装依赖、构建项目并打开控制台。关闭时在终端窗口中按 `Ctrl+C`，或直接关闭窗口。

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

配置保存在 `data/config.json`，重启后会保留接口密钥、端口数量和各端口的返回模式。

## 控制台操作

- 切换“本机 / Docker”后，可直接复制对应的连接地址
- 每个端口可复制基础地址、聊天接口、模型名和接口密钥
- 可查看最近的请求日志，并支持暂停和清空
- 可在控制台中增减模拟端口

## 安全提醒

本工具仅用于本地调试，请使用测试密钥，不要直接暴露到公网。

## 许可证

本项目使用 [MIT License](LICENSE)。
