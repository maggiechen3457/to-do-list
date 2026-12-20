import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFile, writeFile } from "node:fs/promises";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const dataFile = path.join(rootDir, "data", "tasks.json");
const port = Number(process.env.TODO_PORT || 4174);
const host = "0.0.0.0";
const aiBaseUrl = String(process.env.TODO_AI_BASE_URL || "").replace(/\/$/, "");
const aiApiKey = String(process.env.TODO_AI_API_KEY || "");
const aiModel = String(process.env.TODO_AI_MODEL || "");

const mimeTypes = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8"
};

let snapshot = await loadSnapshot();

async function loadSnapshot() {
  try {
    const parsed = JSON.parse(await readFile(dataFile, "utf8"));
    if (Array.isArray(parsed.tasks)) return { revision: Number(parsed.revision) || 1, tasks: parsed.tasks };
  } catch {
    // Fall back to an empty snapshot if the seed file is unavailable.
  }
  return { revision: 1, tasks: [] };
}

async function persistSnapshot() {
  await writeFile(dataFile, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
}

function sendJson(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error("请求内容过大");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function normalizeTasks(value) {
  if (!Array.isArray(value)) return null;
  const tasks = [];
  for (const item of value.slice(0, 1000)) {
    if (!item || typeof item.title !== "string" || !item.title.trim()) continue;
    tasks.push({
      id: String(item.id || `${Date.now()}-${Math.random()}`), title: item.title.trim().slice(0, 100),
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate || "") ? item.dueDate : "",
      priority: ["high", "medium", "low"].includes(item.priority) ? item.priority : "medium",
      completed: Boolean(item.completed), createdAt: Number(item.createdAt) || Date.now(),
      updatedAt: Number(item.updatedAt) || Date.now()
    });
  }
  return tasks;
}

function extractJson(text) {
  const cleaned = String(text || "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error("模型未返回有效 JSON");
  }
}

async function handleChat(request, response) {
  if (!aiBaseUrl || !aiApiKey || !aiModel) {
    sendJson(response, 503, { error: "在线模型尚未配置" });
    return;
  }
  const body = await readJsonBody(request);
  const message = String(body.message || "").trim().slice(0, 500);
  const tasks = normalizeTasks(body.tasks) || [];
  const history = Array.isArray(body.conversation)
    ? body.conversation.slice(-10).map((item) => ({
        role: item?.role === "assistant" ? "assistant" : "user",
        content: String(item?.content || "").slice(0, 1200)
      }))
    : [];
  if (!message) {
    sendJson(response, 400, { error: "消息不能为空" });
    return;
  }

  const systemPrompt = `你是订单执行待办清单助手。当前日期为 ${new Date().toISOString().slice(0, 10)}。
你必须只返回 JSON 对象，不要 Markdown 或代码围栏。格式：{"reply":"简短中文回复","actions":[...]}。
actions 可用类型：
{"type":"add","task":{"title":"任务名","dueDate":"YYYY-MM-DD或空字符串","priority":"high|medium|low"}}
{"type":"complete","query":"已有任务名或关键字","completed":true}
{"type":"edit","query":"已有任务名或关键字","changes":{"title":"可选","dueDate":"可选","priority":"可选","completed":true}}
{"type":"delete","query":"已有任务名或关键字"}
{"type":"filter","status":"all|pending|completed","priority":"all|high|medium|low"}
{"type":"clear_filters"}
不要臆造已经执行成功；删除会由界面再次确认。当前任务：${JSON.stringify(tasks)}`;

  const modelResponse = await fetch(`${aiBaseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${aiApiKey}` },
    body: JSON.stringify({
      model: aiModel, temperature: 0.15,
      messages: [{ role: "system", content: systemPrompt }, ...history, { role: "user", content: message }]
    })
  });
  if (!modelResponse.ok) {
    const details = (await modelResponse.text()).slice(0, 500);
    throw new Error(`模型接口返回 ${modelResponse.status}: ${details}`);
  }
  const modelBody = await modelResponse.json();
  const result = extractJson(modelBody?.choices?.[0]?.message?.content);
  sendJson(response, 200, {
    reply: String(result.reply || "已处理。").slice(0, 1200),
    actions: Array.isArray(result.actions) ? result.actions.slice(0, 8) : []
  });
}

async function serveStatic(requestPath, response) {
  const relativePath = requestPath === "/" ? "index.html" : decodeURIComponent(requestPath.replace(/^\/+/, ""));
  const resolvedPath = path.resolve(rootDir, relativePath);
  const relative = path.relative(rootDir, resolvedPath);
  if (relative.startsWith("..") || path.isAbsolute(relative) || relative.startsWith("data")) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }
  try {
    const content = await readFile(resolvedPath);
    const extension = path.extname(resolvedPath).toLowerCase();
    response.writeHead(200, {
      "Content-Type": mimeTypes[extension] || "application/octet-stream",
      "Cache-Control": relativePath === "sw.js" ? "no-cache" : "public, max-age=60"
    });
    response.end(content);
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not Found");
  }
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
    if (request.method === "GET" && url.pathname === "/api/config") {
      sendJson(response, 200, { aiEnabled: Boolean(aiBaseUrl && aiApiKey && aiModel), model: aiModel });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/tasks") {
      sendJson(response, 200, snapshot);
      return;
    }
    if (request.method === "PUT" && url.pathname === "/api/tasks") {
      const body = await readJsonBody(request);
      if (Number(body.revision) !== snapshot.revision) {
        sendJson(response, 409, snapshot);
        return;
      }
      const tasks = normalizeTasks(body.tasks);
      if (!tasks) {
        sendJson(response, 400, { error: "任务格式无效" });
        return;
      }
      snapshot = { revision: snapshot.revision + 1, tasks };
      await persistSnapshot();
      sendJson(response, 200, snapshot);
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/chat") {
      await handleChat(request, response);
      return;
    }
    if (request.method === "GET" || request.method === "HEAD") {
      await serveStatic(url.pathname, response);
      return;
    }
    response.writeHead(405, { Allow: "GET, HEAD, PUT, POST" });
    response.end("Method Not Allowed");
  } catch (error) {
    sendJson(response, 500, { error: error instanceof Error ? error.message : "服务器错误" });
  }
});

server.listen(port, host, () => {
  const addresses = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === "IPv4" && !entry.internal) addresses.push(`http://${entry.address}:${port}`);
    }
  }
  console.log(`紫藤待办已启动：http://127.0.0.1:${port}`);
  for (const address of addresses) console.log(`手机/局域网访问：${address}`);
  console.log(aiBaseUrl && aiApiKey && aiModel ? `在线模型：${aiModel}` : "在线模型：未配置，使用内置自然语言助手");
});
