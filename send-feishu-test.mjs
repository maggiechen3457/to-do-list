import { createFeishuNotifier } from "./reminders.mjs";

const notifier = createFeishuNotifier({
  appId: String(process.env.FEISHU_APP_ID || ""),
  appSecret: String(process.env.FEISHU_APP_SECRET || ""),
  receiveId: String(process.env.FEISHU_RECEIVE_ID || ""),
  receiveIdType: String(process.env.FEISHU_RECEIVE_ID_TYPE || "open_id"),
  baseUrl: String(process.env.FEISHU_BASE_URL || "https://open.feishu.cn/open-apis"),
  tokenUrl: String(process.env.FEISHU_TOKEN_URL || "https://accounts.feishu.cn/oauth/v3/token")
});

if (!notifier.enabled) {
  console.error("缺少 FEISHU_APP_ID、FEISHU_APP_SECRET 或 FEISHU_RECEIVE_ID。");
  process.exitCode = 1;
} else {
  await notifier.sendText(`✅ 紫藤待办提醒测试成功\n\n发送时间：${new Intl.DateTimeFormat("zh-CN", {
    timeZone: process.env.TODO_TIME_ZONE || "Asia/Shanghai",
    dateStyle: "medium",
    timeStyle: "medium"
  }).format(new Date())}`);
  console.log("飞书测试私聊已发送。");
}
