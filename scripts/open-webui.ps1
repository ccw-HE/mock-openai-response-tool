param(
  [string]$HealthUrl = "http://127.0.0.1:5000/api/health",
  [string]$WebUrl = "http://localhost:5000",
  [int]$Attempts = 60,
  [int]$DelayMilliseconds = 500
)

$ready = $false
for ($attempt = 0; $attempt -lt $Attempts; $attempt++) {
  try {
    Invoke-WebRequest -UseBasicParsing -Uri $HealthUrl -TimeoutSec 1 | Out-Null
    $ready = $true
    break
  } catch {
    Start-Sleep -Milliseconds $DelayMilliseconds
  }
}

if ($ready) {
  Start-Process $WebUrl
  exit 0
}

Write-Error "WebUI did not become ready before the timeout."
exit 1
