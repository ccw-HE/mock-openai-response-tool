# 稳定性与进程生命周期 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 防止前端因悬挂请求失去响应，并确保启动终端关闭后服务进程不会继续残留。

**Architecture:** Web 请求层统一负责超时和可读错误，日志轮询保持单请求在途；服务端把请求计时状态集中到日志存储中，并在正常响应、请求中断和错误路径清理。Windows 启动脚本不再创建脱离终端的 Node 进程，而是在当前终端前台运行服务，并由服务端写入可校验的 PID 元数据供 `stop` 使用。

**Tech Stack:** TypeScript、React、Fastify、Node.js test runner、Windows Batch、PowerShell。

---

### Task 1: 固化服务端内存清理与生命周期回归用例

**Files:**
- Create: `tests/server/request-log-store.test.ts`
- Modify: `tests/server/empty-mode.test.ts`
- Create: `tests/server/process-lifecycle.test.ts`

- [ ] **Step 1: 添加中断请求计时状态释放的失败测试**

在 `request-log-store.test.ts` 中启动请求计时、执行丢弃，再断言无法重复取得耗时；同时断言正常完成只返回一次耗时。

- [ ] **Step 2: 运行服务端测试并确认 RED**

Run: `npm test -- tests/server/request-log-store.test.ts`

Expected: `RequestLogStore` 尚无 `start`、`finish` 和 `discard` 方法，测试失败。

- [ ] **Step 3: 添加 PID 文件写入与 SIGTERM 清理的失败测试**

启动测试服务时传入临时 `MOCK_API_PID_FILE`，等待文件出现并断言 JSON 中包含当前子进程 PID；另用当前测试进程验证清理函数只删除 PID 匹配的元数据。Windows 强制终止不会执行目标进程退出回调，因此批处理 `stop` 负责在停止后删除文件。

- [ ] **Step 4: 运行生命周期测试并确认 RED**

Run: `npm test -- tests/server/empty-mode.test.ts`

Expected: 当前服务不会创建 PID 元数据文件，因此测试失败。

### Task 2: 固化前端悬挂请求回归用例

**Files:**
- Create: `tests/web/api.test.ts`
- Modify: `src/web/api.ts`
- Modify: `src/web/ui-model.ts`
- Modify: `tests/web/ui-model.test.ts`

- [ ] **Step 1: 添加真实 HTTP 悬挂响应超时测试**

在 `api.test.ts` 中启动本地 HTTP Server，接收请求后不发送响应；调用导出的 `requestJson(url, undefined, { timeoutMs: 100 })`，断言在合理时间内拒绝且错误信息包含“超时”。

- [ ] **Step 2: 添加轮询单飞状态测试**

在 `ui-model.test.ts` 中测试轮询控制器：第一次开始成功，未结束前第二次开始返回 false，结束后允许下一次开始。

- [ ] **Step 3: 运行 Web 测试并确认 RED**

Run: `npm test -- tests/web/api.test.ts tests/web/ui-model.test.ts`

Expected: `requestJson` 未导出且没有超时参数，轮询控制器也不存在。

### Task 3: 实施最小稳定性修复

**Files:**
- Modify: `src/server/index.ts`
- Modify: `src/server/mock-routes.ts`
- Create: `src/server/process-lifecycle.ts`
- Modify: `src/web/api.ts`
- Modify: `src/web/main.tsx`
- Modify: `src/web/ui-model.ts`
- Modify: `一键启动.bat`
- Create: `scripts/open-webui.ps1`
- Create: `scripts/stop-service.ps1`
- Modify: `README.md`

- [ ] **Step 1: 清理异常结束请求的计时状态**

把请求计时 Map 移入 `RequestLogStore`，在 `onResponse`、`onRequestAbort` 和 `onError` 路径完成或丢弃，正常日志仍只在 `onResponse` 写入。

- [ ] **Step 2: 实现 PID 元数据生命周期**

`process-lifecycle.ts` 根据 `MOCK_API_PID_FILE` 原子写入 `{ pid, startedAt, cwd, entry }`；正常关闭、启动失败和进程退出时只删除仍属于当前 PID 的文件。

- [ ] **Step 3: 实现请求超时和单飞日志轮询**

`requestJson` 使用 `AbortController` 在默认 5000ms 后中止请求，并把中止转换为明确的超时错误；日志轮询使用单飞控制器，组件卸载时中止在途请求。

- [ ] **Step 4: 将 Node 服务改为当前终端前台进程**

`一键启动.bat` 通过 `scripts/open-webui.ps1` 在后台执行“等待健康后打开浏览器”的短生命周期任务，随后直接 `node dist/server/index.js` 前台运行；删除独立 `start ... cmd /c node` 和不监测子进程的无限守护循环。`scripts/stop-service.ps1` 读取 PID JSON，并用进程 PID、名称、启动时间和项目路径共同校验后停止。

- [ ] **Step 5: 更新使用说明**

README 明确：终端窗口必须保持打开；按 Ctrl+C 或直接关闭窗口都会结束同一控制台中的服务；`stop` 仅停止 PID 元数据匹配的进程。

### Task 4: 验证、复审与提交

**Files:**
- Review: all changed and untracked files

- [ ] **Step 1: 运行定向测试**

Run: `npm test -- tests/server/control-api.test.ts tests/server/empty-mode.test.ts tests/server/request-log-store.test.ts tests/web/api.test.ts tests/web/ui-model.test.ts`

Expected: 全部通过，无超时、未处理拒绝或残留测试进程。

- [ ] **Step 2: 运行项目完整验证**

Run: `npm run verify`

Expected: 测试、前后端类型检查、Vite 构建和服务端编译全部退出码 0。若沙箱阻止 Vite 读取配置，记录为环境阻塞并请求用户授权，不伪报通过。

- [ ] **Step 3: 运行 Git 审查门禁**

Run: `git diff --check`

Run: `git status --short --branch -uall`

检查所有文件均可追溯到控制台重构、稳定性和进程生命周期目标；只暂存本次审查确认的文件。

- [ ] **Step 4: 创建提交**

Run: `git add <reviewed files>`

Run: `git commit -m "fix: harden console lifecycle and request handling"`

Expected: 提交成功并输出新提交哈希；提交后再次读取 `git status --short --branch -uall`。
