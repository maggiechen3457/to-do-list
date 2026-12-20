$ErrorActionPreference = "Stop"

$taskName = "WisteriaTodoReminder"
$projectRoot = $PSScriptRoot
$environmentFile = Join-Path $projectRoot ".env.local"
$runnerFile = Join-Path $projectRoot "run-local-reminders.ps1"
$testFile = Join-Path $projectRoot "send-feishu-test.mjs"
$nodePath = (Get-Command node -ErrorAction Stop).Source
$powerShellPath = (Get-Command pwsh -ErrorAction SilentlyContinue).Source
if (-not $powerShellPath) {
  $powerShellPath = (Get-Command powershell -ErrorAction Stop).Source
}

function Read-RequiredValue([string]$prompt) {
  do {
    $value = (Read-Host $prompt).Trim()
  } while (-not $value)
  return $value
}

function ConvertTo-EnvValue([string]$value) {
  $escaped = $value.Replace("\", "\\").Replace('"', '\"').Replace("`r", "\r").Replace("`n", "\n")
  return '"' + $escaped + '"'
}

Write-Host "`n紫藤待办 · 飞书个人提醒本机配置" -ForegroundColor Magenta
Write-Host "App Secret 只会写入当前电脑的 .env.local，不会提交到 GitHub。`n"

$appId = Read-RequiredValue "飞书应用 App ID"
$secureSecret = Read-Host "飞书应用 App Secret" -AsSecureString
$secretPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureSecret)
try {
  $appSecret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretPointer)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPointer)
}
if (-not $appSecret) { throw "App Secret 不能为空。" }

$receiveIdType = (Read-Host "接收人类型 open_id/user_id/union_id/email（默认 email）").Trim()
if (-not $receiveIdType) { $receiveIdType = "email" }
if ($receiveIdType -notin @("open_id", "user_id", "union_id", "email")) {
  throw "不支持的接收人类型：$receiveIdType"
}
$receiveId = Read-RequiredValue "接收人的 $receiveIdType"

$environmentLines = @(
  "FEISHU_APP_ID=$(ConvertTo-EnvValue $appId)"
  "FEISHU_APP_SECRET=$(ConvertTo-EnvValue $appSecret)"
  "FEISHU_RECEIVE_ID=$(ConvertTo-EnvValue $receiveId)"
  "FEISHU_RECEIVE_ID_TYPE=$(ConvertTo-EnvValue $receiveIdType)"
  'FEISHU_TOKEN_URL="https://accounts.feishu.cn/oauth/v3/token"'
  'TODO_TIME_ZONE="Asia/Shanghai"'
  'TODO_REMINDER_HOURS="12"'
  'TODO_OVERDUE_REMINDER_HOUR="9"'
  'TODO_PORT="4174"'
)
[IO.File]::WriteAllLines($environmentFile, $environmentLines, [Text.UTF8Encoding]::new($false))
$appSecret = $null

$currentIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
$fileSecurity = [Security.AccessControl.FileSecurity]::new()
$fileSecurity.SetOwner($currentIdentity.User)
$fileSecurity.SetAccessRuleProtection($true, $false)
$accessRule = [Security.AccessControl.FileSystemAccessRule]::new(
  $currentIdentity.User,
  [Security.AccessControl.FileSystemRights]::FullControl,
  [Security.AccessControl.AccessControlType]::Allow
)
$fileSecurity.AddAccessRule($accessRule)
Set-Acl -LiteralPath $environmentFile -AclObject $fileSecurity

Write-Host "`n正在发送飞书测试私聊..." -ForegroundColor Cyan
& $nodePath "--env-file=$environmentFile" $testFile
if ($LASTEXITCODE -ne 0) {
  throw "测试私聊发送失败，暂未创建自动启动任务。请检查应用权限、版本发布状态和接收人标识。"
}

$action = New-ScheduledTaskAction `
  -Execute $powerShellPath `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$runnerFile`"" `
  -WorkingDirectory $projectRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $currentIdentity.Name
$principal = New-ScheduledTaskPrincipal -UserId $currentIdentity.Name -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -RunOnlyIfNetworkAvailable `
  -RestartCount 5 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew

Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
Register-ScheduledTask `
  -TaskName $taskName `
  -Action $action `
  -Trigger $trigger `
  -Principal $principal `
  -Settings $settings `
  -Description "紫藤待办飞书个人截止提醒" `
  -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Start-Sleep -Seconds 2

$task = Get-ScheduledTask -TaskName $taskName
Write-Host "`n配置完成。自动启动任务状态：$($task.State)" -ForegroundColor Green
Write-Host "电脑访问：http://127.0.0.1:4174"
Write-Host "运行日志：$projectRoot\wisteria-reminder.log"
Write-Host "手机请连接同一 Wi-Fi，并使用启动日志中显示的局域网地址。"
