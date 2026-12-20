# 紫藤待办

浅紫色订单执行待办应用，支持：

- 添加、编辑、删除、完成勾选、截止日期和优先级
- 状态、优先级和关键词筛选
- 自动保存与局域网多端同步
- 自然语言操作清单
- 支持浏览器时的中文语音输入
- 可选的 OpenAI-compatible 模型接口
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
