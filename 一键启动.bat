@echo off
chcp 65001 >nul
setlocal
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
echo [4/5] 后台启动 Mock API 服务...
set "SERVER=%CD%\dist\server\index.js"
start "Mock API Server" /min cmd /d /s /c ""node" "%SERVER%""

echo.
echo [5/5] 等待 WebUI 就绪...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ok=$false; for ($i=0; $i -lt 60; $i++) { try { Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:5000/api/health' -TimeoutSec 1 | Out-Null; $ok=$true; break } catch { Start-Sleep -Milliseconds 500 } }; if (-not $ok) { Write-Error 'WebUI 未能在预期时间内响应，请查看 Mock API Server 窗口。'; exit 1 }"
if errorlevel 1 goto failed

powershell -NoProfile -ExecutionPolicy Bypass -Command "$root=(Resolve-Path '.').Path; $server=Join-Path $root 'dist\server\index.js'; $pidFile=Join-Path $root 'mock-api.pid'; $match=Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like ('*' + $server + '*') } | Sort-Object CreationDate -Descending | Select-Object -First 1; if ($match) { Set-Content -LiteralPath $pidFile -Value $match.ProcessId -Encoding ASCII; Write-Output ('服务已启动，PID: ' + $match.ProcessId) } else { Write-Error '服务已响应，但未能写入 PID'; exit 1 }"
if errorlevel 1 goto failed

start "" "http://localhost:5000"
echo.
echo 已打开 WebUI: http://localhost:5000
echo.
echo 服务正在后台运行。请保持本窗口打开。
echo 在本窗口按 Ctrl+C 会自动关闭 Mock API 服务并释放端口。
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$root=(Resolve-Path '.').Path; $script=Join-Path $root '一键启动.bat'; Write-Host '守护中：按 Ctrl+C 关闭 Mock API 服务并退出。'; try { [Console]::TreatControlCAsInput=$true; while ($true) { if ([Console]::KeyAvailable) { $key=[Console]::ReadKey($true); if (($key.Key -eq 'C') -and (($key.Modifiers -band [ConsoleModifiers]::Control) -ne 0)) { break } }; Start-Sleep -Milliseconds 150 } } finally { try { [Console]::TreatControlCAsInput=$false } catch {}; if (Test-Path -LiteralPath $script) { $env:MOCK_API_NO_PAUSE='1'; & $script stop } else { Write-Host '未找到 一键启动.bat，请手动检查服务进程。' } }"
exit /b 0

:failed
echo.
echo 启动失败。请查看上方错误信息，或查看 Mock API Server 窗口。
echo.
pause
exit /b 1

:stop
echo 正在关闭 Mock API 服务...

powershell -NoProfile -ExecutionPolicy Bypass -Command "$root=(Resolve-Path '.').Path; $pidFile=Join-Path $root 'mock-api.pid'; $server=Join-Path $root 'dist\server\index.js'; $targets=@(); if (Test-Path -LiteralPath $pidFile) { $raw=(Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1); if ($raw -match '^\d+$') { $p=Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $raw) -ErrorAction SilentlyContinue; if ($p -and $p.CommandLine -like ('*' + $server + '*')) { $targets += [int]$raw } } }; if ($targets.Count -eq 0) { $matches=Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like ('*' + $server + '*') }; foreach ($m in $matches) { $targets += [int]$m.ProcessId } }; $targets=$targets | Select-Object -Unique; if ($targets.Count -eq 0) { if (Test-Path -LiteralPath $pidFile) { Remove-Item -LiteralPath $pidFile -Force }; Write-Output '没有找到正在运行的本项目服务。'; return }; foreach ($id in $targets) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue; Write-Output ('已停止 PID: ' + $id) }; if (Test-Path -LiteralPath $pidFile) { Remove-Item -LiteralPath $pidFile -Force }"
if errorlevel 1 (
  echo 关闭时遇到错误，请检查是否有权限停止该进程。
  echo.
  if "%MOCK_API_NO_PAUSE%"=="1" exit /b 1
  pause
  exit /b 1
)

echo.
echo 已完成关闭。5000、5001、5002、5003 会随服务进程释放。
echo.
if "%MOCK_API_NO_PAUSE%"=="1" exit /b 0
pause
exit /b 0
