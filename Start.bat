@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

if /i "%~1"=="stop" goto stop

echo [1/5] 检查 Node.js...
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js。请先安装 Node.js 20 或更高版本。
  echo.
  pause
  exit /b 1
)
node --version

echo.
echo [2/5] 检查依赖...
if not exist "node_modules" (
  echo 未找到 node_modules，正在安装依赖...
  call npm install
  if errorlevel 1 goto failed
) else (
  echo node_modules 已存在，跳过 npm install。
)

echo.
echo [3/5] 构建 WebUI 和服务端...
call npm run build
if errorlevel 1 goto failed

echo.
echo [4/5] 准备启动 Mock API 服务...
set "SERVER=%CD%\dist\server\index.js"
set "PID_FILE=%CD%\mock-api.pid"
set "MOCK_API_PID_FILE=%PID_FILE%"

echo.
echo [5/5] 服务将在当前终端前台运行...
start "" /b powershell -NoProfile -ExecutionPolicy Bypass -File "%CD%\scripts\open-webui.ps1"

echo.
echo WebUI 就绪后会自动打开: http://localhost:5000
echo 按 Ctrl+C 或直接关闭本终端窗口都会结束服务并释放端口。
echo 也可以在另一个终端执行: Start.bat stop
echo.
node "%SERVER%"
set "SERVER_EXIT=%ERRORLEVEL%"

if not "%SERVER_EXIT%"=="0" (
  echo.
  echo Mock API 服务异常退出，退出码: %SERVER_EXIT%
  echo 请查看上方错误信息。
  echo.
  if not "%MOCK_API_NO_PAUSE%"=="1" pause
)
exit /b %SERVER_EXIT%

:failed
echo.
echo 启动失败。请查看上方错误信息。
echo.
pause
exit /b 1

:stop
echo 正在关闭 Mock API 服务...
set "PID_FILE=%CD%\mock-api.pid"
set "SERVER=%CD%\dist\server\index.js"

powershell -NoProfile -ExecutionPolicy Bypass -File "%CD%\scripts\stop-service.ps1" -PidFile "%PID_FILE%" -ProjectRoot "%CD%" -ServerEntry "%SERVER%"
if errorlevel 1 (
  echo 关闭失败。未停止无法安全确认身份的进程。
  echo.
  if "%MOCK_API_NO_PAUSE%"=="1" exit /b 1
  pause
  exit /b 1
)

echo.
echo 已完成关闭。模拟端口会随服务进程释放。
echo.
if "%MOCK_API_NO_PAUSE%"=="1" exit /b 0
pause
exit /b 0
