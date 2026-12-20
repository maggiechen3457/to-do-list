$ErrorActionPreference = "Stop"

$projectRoot = $PSScriptRoot
$environmentFile = Join-Path $projectRoot ".env.local"
$logFile = Join-Path $projectRoot "wisteria-reminder.log"

if (-not (Test-Path -LiteralPath $environmentFile)) {
  throw "缺少本地配置文件：$environmentFile"
}

Set-Location -LiteralPath $projectRoot
& node "--env-file=$environmentFile" ".\server.mjs" *>> $logFile
exit $LASTEXITCODE
