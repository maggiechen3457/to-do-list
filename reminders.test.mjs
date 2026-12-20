import test from "node:test";
import assert from "node:assert/strict";
import { createFeishuNotifier, getDueAtMs, getReminderDecision } from "./reminders.mjs";

const timeZone = "Asia/Shanghai";

test("date-only tasks are due at 23:59 in the configured time zone", () => {
  const dueAt = getDueAtMs({ dueDate: "2026-12-21" }, timeZone);
  assert.equal(new Date(dueAt).toISOString(), "2026-12-21T15:59:00.000Z");
});

test("sends one pre-due reminder when entering the 12-hour window", () => {
  const task = { dueDate: "2026-12-21", completed: false };
  const before = Date.parse("2026-12-21T03:58:59.000Z");
  const threshold = Date.parse("2026-12-21T03:59:00.000Z");
  assert.equal(getReminderDecision({ task, nowMs: before, timeZone }), null);

  const decision = getReminderDecision({ task, nowMs: threshold, timeZone });
  assert.equal(decision.kind, "pre_due");
  assert.equal(
    getReminderDecision({
      task,
      nowMs: threshold + 1000,
      timeZone,
      taskState: { preDueSentForDueAt: decision.dueKey }
    }),
    null
  );
});

test("sends overdue reminders after 09:00 once per local day", () => {
  const task = { dueDate: "2026-12-20", completed: false };
  const beforeNine = Date.parse("2026-12-21T00:59:59.000Z");
  const atNine = Date.parse("2026-12-21T01:00:00.000Z");
  assert.equal(getReminderDecision({ task, nowMs: beforeNine, timeZone }), null);

  const decision = getReminderDecision({ task, nowMs: atNine, timeZone });
  assert.equal(decision.kind, "overdue");
  assert.equal(decision.todayKey, "2026-12-21");
  assert.equal(
    getReminderDecision({
      task,
      nowMs: atNine + 1000,
      timeZone,
      taskState: { lastOverdueDate: "2026-12-21" }
    }),
    null
  );

  const nextDay = Date.parse("2026-12-22T01:00:00.000Z");
  assert.equal(
    getReminderDecision({
      task,
      nowMs: nextDay,
      timeZone,
      taskState: { lastOverdueDate: "2026-12-21" }
    }).kind,
    "overdue"
  );
});

test("completed tasks never produce reminders", () => {
  const task = { dueDate: "2026-12-20", completed: true };
  assert.equal(getReminderDecision({ task, nowMs: Date.now(), timeZone }), null);
});

test("uses the current Feishu OAuth token response to send a private message", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    if (requests.length === 1) {
      return new Response(JSON.stringify({ code: 0, access_token: "test-token", expires_in: 7200 }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    return new Response(JSON.stringify({ code: 0, data: { message_id: "om_test" } }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  };

  try {
    const notifier = createFeishuNotifier({
      appId: "cli_test",
      appSecret: "secret",
      receiveId: "ou_test"
    });
    await notifier.sendText("测试提醒");
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requests[0].url, "https://accounts.feishu.cn/oauth/v3/token");
  assert.deepEqual(JSON.parse(requests[0].init.body), {
    grant_type: "client_credentials",
    client_id: "cli_test",
    client_secret: "secret"
  });
  assert.equal(requests[1].url, "https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=open_id");
  assert.equal(requests[1].init.headers.Authorization, "Bearer test-token");
  assert.deepEqual(JSON.parse(requests[1].init.body), {
    receive_id: "ou_test",
    msg_type: "text",
    content: JSON.stringify({ text: "测试提醒" })
  });
});
