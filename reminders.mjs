const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const formatterCache = new Map();

function getFormatter(timeZone) {
  if (!formatterCache.has(timeZone)) {
    formatterCache.set(timeZone, new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23"
    }));
  }
  return formatterCache.get(timeZone);
}

export function getZonedParts(timestamp, timeZone) {
  const values = {};
  for (const part of getFormatter(timeZone).formatToParts(new Date(timestamp))) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second
  };
}

export function zonedDateTimeToEpoch(parts, timeZone) {
  const desiredAsUtc = Date.UTC(
    parts.year, parts.month - 1, parts.day,
    parts.hour || 0, parts.minute || 0, parts.second || 0
  );
  let guess = desiredAsUtc;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const actual = getZonedParts(guess, timeZone);
    const actualAsUtc = Date.UTC(
      actual.year, actual.month - 1, actual.day,
      actual.hour, actual.minute, actual.second
    );
    const difference = desiredAsUtc - actualAsUtc;
    guess += difference;
    if (difference === 0) break;
  }
  return guess;
}

export function getDueAtMs(task, timeZone = "Asia/Shanghai") {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(task?.dueDate || "");
  if (!match) return null;
  return zonedDateTimeToEpoch({
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: 23,
    minute: 59,
    second: 0
  }, timeZone);
}

function localDateKey(timestamp, timeZone) {
  const parts = getZonedParts(timestamp, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function getReminderDecision({
  task,
  taskState = {},
  nowMs = Date.now(),
  timeZone = "Asia/Shanghai",
  preDueHours = 12,
  overdueHour = 9
}) {
  if (!task || task.completed) return null;
  const dueAtMs = getDueAtMs(task, timeZone);
  if (dueAtMs === null) return null;
  const dueKey = String(dueAtMs);

  if (nowMs < dueAtMs) {
    const reminderAtMs = dueAtMs - Math.max(0, preDueHours) * HOUR_MS;
    if (nowMs >= reminderAtMs && taskState.preDueSentForDueAt !== dueKey) {
      return { kind: "pre_due", dueAtMs, dueKey, reminderAtMs };
    }
    return null;
  }

  const localNow = getZonedParts(nowMs, timeZone);
  if (localNow.hour < overdueHour) return null;
  const todayKey = localDateKey(nowMs, timeZone);
  if (taskState.lastOverdueDate === todayKey) return null;
  return {
    kind: "overdue",
    dueAtMs,
    dueKey,
    todayKey,
    overdueDays: Math.max(1, Math.floor((nowMs - dueAtMs) / DAY_MS) + 1)
  };
}

function formatZonedDateTime(timestamp, timeZone) {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).format(new Date(timestamp)).replaceAll("/", "-");
}

const priorityLabels = { high: "高", medium: "中", low: "低" };

export function buildReminderMessage(kind, entries, {
  timeZone = "Asia/Shanghai",
  preDueHours = 12
} = {}) {
  const title = kind === "pre_due"
    ? `⏰ 待办将在 ${preDueHours} 小时内截止`
    : "⚠️ 待办逾期提醒";
  const lines = entries.map(({ task, decision }, index) => {
    const priority = priorityLabels[task.priority] || "中";
    const overdue = kind === "overdue" ? `｜逾期第 ${decision.overdueDays} 天` : "";
    return `${index + 1}. ${task.title}\n截止：${formatZonedDateTime(decision.dueAtMs, timeZone)}｜优先级：${priority}${overdue}`;
  });
  return `${title}\n\n${lines.join("\n\n")}\n\n来自：紫藤待办`;
}

export function createFeishuNotifier({
  appId,
  appSecret,
  receiveId,
  receiveIdType = "open_id",
  baseUrl = "https://open.feishu.cn/open-apis",
  tokenUrl = "https://accounts.feishu.cn/oauth/v3/token"
}) {
  const validReceiveIdTypes = new Set(["open_id", "user_id", "union_id", "email"]);
  const normalizedType = validReceiveIdTypes.has(receiveIdType) ? receiveIdType : "open_id";
  const normalizedBaseUrl = String(baseUrl || "").replace(/\/$/, "");
  const normalizedTokenUrl = String(tokenUrl || "");
  const enabled = Boolean(appId && appSecret && receiveId && normalizedBaseUrl && normalizedTokenUrl);
  let accessToken = "";
  let accessTokenExpiresAt = 0;

  async function getAccessToken() {
    if (accessToken && Date.now() < accessTokenExpiresAt - 5 * 60 * 1000) return accessToken;
    const response = await fetch(normalizedTokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        grant_type: "client_credentials",
        client_id: appId,
        client_secret: appSecret
      })
    });
    const body = await response.json().catch(() => ({}));
    const returnedToken = body.access_token || body.tenant_access_token;
    if (!response.ok || (body.code !== undefined && body.code !== 0) || !returnedToken) {
      throw new Error(`飞书鉴权失败：${body.msg || response.status}`);
    }
    accessToken = returnedToken;
    accessTokenExpiresAt = Date.now() + (Number(body.expires_in ?? body.expire) || 7200) * 1000;
    return accessToken;
  }

  async function sendText(text) {
    if (!enabled) throw new Error("飞书个人提醒尚未配置");
    const token = await getAccessToken();
    const response = await fetch(
      `${normalizedBaseUrl}/im/v1/messages?receive_id_type=${encodeURIComponent(normalizedType)}`,
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json; charset=utf-8"
        },
        body: JSON.stringify({
          receive_id: receiveId,
          msg_type: "text",
          content: JSON.stringify({ text })
        })
      }
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.code !== 0) {
      throw new Error(`飞书消息发送失败：${body.msg || response.status}`);
    }
    return body.data;
  }

  return { enabled, receiveIdType: normalizedType, sendText };
}
