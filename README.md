# 紫藤待办

浅紫色订单执行待办应用，支持：

- 添加、编辑、删除、完成勾选、截止日期和优先级
- 状态、优先级和关键词筛选
- 自动保存与局域网多端同步
- 自然语言操作清单
- 支持浏览器时的中文语音输入
- 可选的 OpenAI-compatible 模型接口
- 飞书个人私聊截止提醒
- Web、手机响应式页面和 PWA 基础能力

## 启动 Web 服务

在 PowerShell 中进入本目录并运行：

```powershell
node .\server.mjs
```

电脑访问 `http://127.0.0.1:4174`。启动后终端会显示手机可用的局域网地址；手机与电脑需要连接同一个网络。

如果 Windows 防火墙拦截访问，需要允许 Node.js 使用专用网络。

## 配置在线模型（可选）

应用未配置在线模型时会使用内置自然语言助手。要使用支持 Chat Completions 格式的模型服务，请在启动前设置：

```powershell
$env:TODO_AI_BASE_URL="https://你的模型服务地址/v1"
$env:TODO_AI_API_KEY="你的密钥"
$env:TODO_AI_MODEL="模型名称"
node .\server.mjs
```

密钥只保存在服务端环境变量中，不会发送到浏览器。

## 配置飞书个人提醒

飞书提醒由 Node 服务端发送，需要服务持续在线。当前默认规则：

- 截止日期按中国时区当天 `23:59` 计算
- 提前 `12` 小时发送一次个人私聊
- 逾期任务每天 `09:00` 后合并提醒一次
- 已完成任务不再提醒

先在飞书开放平台创建企业自建应用，启用机器人并申请发送消息所需权限。应用发布可用后，准备应用的 App ID、App Secret，以及接收人的 Open ID。启动服务前设置：

```powershell
$env:FEISHU_APP_ID="cli_xxxxxxxxxxxxxxxx"
$env:FEISHU_APP_SECRET="你的 App Secret"
$env:FEISHU_RECEIVE_ID="ou_xxxxxxxxxxxxxxxx"
$env:FEISHU_RECEIVE_ID_TYPE="open_id"
$env:TODO_TIME_ZONE="Asia/Shanghai"
$env:TODO_REMINDER_HOURS="12"
$env:TODO_OVERDUE_REMINDER_HOUR="9"
node .\server.mjs
```

也可以使用 `user_id`、`union_id` 或 `email` 作为接收人类型，但标识必须与当前飞书企业和应用匹配。不要将 App Secret 写入代码、提交到 GitHub，或发送到聊天中。

提醒去重状态保存在 `data/reminder-state.json`，该文件已加入 `.gitignore`。只有消息成功发送后才会记录，临时发送失败会在下次检查时重试。

配置完成后，可以先发送一条测试私聊：

```powershell
node .\send-feishu-test.mjs
```

### Windows 本机自动运行

在 PowerShell 中进入项目目录，运行：

```powershell
.\setup-local-reminders.ps1
```

脚本会在本机提示输入 App ID、App Secret 和接收人标识，发送一条测试私聊，并创建名为 `WisteriaTodoReminder` 的登录自动启动任务。App Secret 会写入已忽略的 `.env.local`，并将文件权限限制为当前 Windows 用户。

如果创建计划任务时出现“拒绝访问”，请使用“以管理员身份运行”的 PowerShell 再执行一次配置脚本。

自动运行日志位于 `wisteria-reminder.log`。停止服务可以执行：

```powershell
Stop-ScheduledTask -TaskName WisteriaTodoReminder
```

本机模式下，手机必须连接同一局域网并访问 Node 服务显示的局域网地址，手机任务才能同步到提醒服务。GitHub Pages 链接中的任务仍只保存在手机浏览器本地。

运行提醒逻辑测试：

```powershell
node --test .\reminders.test.mjs
```

## 手机与公网说明

- 局域网访问：直接使用启动日志里的手机地址。
- 公网访问：建议通过带 HTTPS 和身份认证的反向代理发布，不要直接把本服务端口暴露到互联网。
- 语音识别依赖浏览器能力；不支持时仍可正常使用文字对话。

## GitHub Pages 部署

仓库已包含 `.github/workflows/deploy-pages.yml`。推送到 `main` 分支后，GitHub Actions 会自动发布静态页面。

GitHub Pages 版本支持响应式界面、任务管理、浏览器本地自动保存、内置自然语言助手和浏览器语音输入。由于 GitHub Pages 不运行 Node.js 服务端，以下能力只在运行 `server.mjs` 或接入独立后端时可用：

- 不同设备之间共享同一份任务数据
- 服务端模型密钥代理
- 在线模型接口
- 飞书个人私聊截止提醒
