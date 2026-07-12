param(
  [Parameter(Mandatory = $true)]
  [string]$PidFile,
  [Parameter(Mandatory = $true)]
  [string]$ProjectRoot,
  [Parameter(Mandatory = $true)]
  [string]$ServerEntry
)

$ErrorActionPreference = "Stop"

function Remove-PidFile {
  if (Test-Path -LiteralPath $PidFile) {
    Remove-Item -LiteralPath $PidFile -Force
  }
}

function Stop-VerifiedProcess {
  param(
    [Parameter(Mandatory = $true)]
    [System.Diagnostics.Process]$Process
  )

  Stop-Process -Id $Process.Id -Force
  Wait-Process -Id $Process.Id -Timeout 5 -ErrorAction SilentlyContinue
  Remove-PidFile
  Write-Output ("Stopped PID: " + $Process.Id)
}

if (-not (Test-Path -LiteralPath $PidFile)) {
  Write-Output "No project PID file was found."
  exit 0
}

$raw = (Get-Content -LiteralPath $PidFile -Raw -Encoding UTF8).Trim()

if ($raw -match "^\d+$") {
  $legacyPid = [int]$raw
  $legacyProcess = Get-Process -Id $legacyPid -ErrorAction SilentlyContinue
  if (-not $legacyProcess) {
    Remove-PidFile
    Write-Output "Removed a stale legacy PID file."
    exit 0
  }

  $writtenAt = (Get-Item -LiteralPath $PidFile).LastWriteTimeUtc
  $startedAt = $legacyProcess.StartTime.ToUniversalTime()
  $startDifference = [math]::Abs(($startedAt - $writtenAt).TotalSeconds)
  if ($legacyProcess.ProcessName -ne "node" -or $startDifference -gt 5) {
    Write-Error "Legacy PID metadata does not match the current process."
    exit 1
  }

  Stop-VerifiedProcess -Process $legacyProcess
  exit 0
}

try {
  $metadata = $raw | ConvertFrom-Json
  $targetPid = [int]$metadata.pid
  $metadataRoot = [IO.Path]::GetFullPath([string]$metadata.cwd)
  $metadataEntry = [IO.Path]::GetFullPath([string]$metadata.entry)
  $expectedStart = [DateTimeOffset]::Parse(
    [string]$metadata.startedAt
  ).UtcDateTime
} catch {
  Write-Error "PID metadata is invalid. No process was stopped."
  exit 1
}

$process = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
if (-not $process) {
  Remove-PidFile
  Write-Output "Removed a stale PID file."
  exit 0
}

$expectedRoot = [IO.Path]::GetFullPath($ProjectRoot)
$expectedEntry = [IO.Path]::GetFullPath($ServerEntry)
$actualStart = $process.StartTime.ToUniversalTime()
$startDifference = [math]::Abs(($actualStart - $expectedStart).TotalSeconds)

$matchesProject =
  $process.ProcessName -eq "node" -and
  [string]::Equals(
    $metadataRoot,
    $expectedRoot,
    [StringComparison]::OrdinalIgnoreCase
  ) -and
  [string]::Equals(
    $metadataEntry,
    $expectedEntry,
    [StringComparison]::OrdinalIgnoreCase
  ) -and
  $startDifference -le 5

if (-not $matchesProject) {
  Write-Error "PID metadata does not match the current process."
  exit 1
}

Stop-VerifiedProcess -Process $process
