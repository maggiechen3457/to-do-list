const LOCAL_STORAGE_KEY = "wisteria-order-tasks-v1";
const LEGACY_STORAGE_KEY = "soipoi-order-tasks-v2";
const priorityLabels = { high: "高优先级", medium: "中优先级", low: "低优先级" };

const initialTitles = [
  "订单整理", "订单归类", "订单原料采购", "订单辅料采购", "确认采购交期",
  "采购追回", "设备查验", "设备订舱", "设备资料", "设备付款"
];

const seedTasks = initialTitles.map((title, index) => ({
  id: `initial-${index + 1}`,
  title,
  dueDate: "",
  priority: "medium",
  completed: false,
  createdAt: Date.now() + index,
  updatedAt: Date.now() + index
}));

let tasks = loadLocalTasks();
let statusFilter = "all";
let priorityFilter = "all";
let searchTerm = "";
let serverAvailable = false;
let serverRevision = 0;
let aiEnabled = false;
let saveTimer = null;
let pollTimer = null;
let toastTimer = null;
let recognition = null;
let isListening = false;
let conversation = [];

const elements = {
  addForm: document.querySelector("#addForm"),
  taskTitle: document.querySelector("#taskTitle"),
  taskDueDate: document.querySelector("#taskDueDate"),
  taskPriority: document.querySelector("#taskPriority"),
  taskList: document.querySelector("#taskList"),
  searchInput: document.querySelector("#searchInput"),
  priorityFilter: document.querySelector("#priorityFilter"),
  saveState: document.querySelector("#saveState"),
  connectionState: document.querySelector("#connectionState"),
  totalCount: document.querySelector("#totalCount"),
  pendingCount: document.querySelector("#pendingCount"),
  completedCount: document.querySelector("#completedCount"),
  overdueCount: document.querySelector("#overdueCount"),
  editDialog: document.querySelector("#editDialog"),
  editForm: document.querySelector("#editForm"),
  editTaskId: document.querySelector("#editTaskId"),
  editTitle: document.querySelector("#editTitle"),
  editDueDate: document.querySelector("#editDueDate"),
  editPriority: document.querySelector("#editPriority"),
  cancelEdit: document.querySelector("#cancelEdit"),
  cancelEditTop: document.querySelector("#cancelEditTop"),
  assistantPanel: document.querySelector("#assistantPanel"),
  assistantToggle: document.querySelector("#assistantToggle"),
  closeAssistant: document.querySelector("#closeAssistant"),
  quickAssistant: document.querySelector("#quickAssistant"),
  chatMessages: document.querySelector("#chatMessages"),
  chatForm: document.querySelector("#chatForm"),
  chatInput: document.querySelector("#chatInput"),
  promptChips: document.querySelector("#promptChips"),
  micButton: document.querySelector("#micButton"),
  speechState: document.querySelector("#speechState"),
  modelState: document.querySelector("#modelState"),
  toast: document.querySelector("#toast")
};

function loadLocalTasks() {
  for (const key of [LOCAL_STORAGE_KEY, LEGACY_STORAGE_KEY]) {
    try {
      const saved = localStorage.getItem(key);
      if (!saved) continue;
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) return parsed.map(normalizeTask).filter(Boolean);
    } catch {
      // Ignore invalid local data and continue to the seed list.
    }
  }
  return seedTasks;
}

function normalizeTask(task) {
  if (!task || typeof task.title !== "string" || !task.title.trim()) return null;
  const now = Date.now();
  return {
    id: String(task.id || createId()),
    title: task.title.trim().slice(0, 100),
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(task.dueDate || "") ? task.dueDate : "",
    priority: ["high", "medium", "low"].includes(task.priority) ? task.priority : "medium",
    completed: Boolean(task.completed),
    createdAt: Number(task.createdAt) || now,
    updatedAt: Number(task.updatedAt) || now
  };
}

function createId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function saveLocal() {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(tasks));
    setSaveState(`已自动保存 · ${formatTime(new Date())}`);
  } catch {
    setSaveState("浏览器无法保存", true);
  }
}

function setSaveState(text, error = false) {
  elements.saveState.textContent = text;
  elements.saveState.style.color = error ? "var(--danger)" : "";
}

function formatTime(date) {
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

async function connectServer() {
  if (location.protocol === "file:") {
    setConnectionState(false);
    return;
  }
  try {
    const [configResponse, tasksResponse] = await Promise.all([
      fetch("/api/config", { cache: "no-store" }),
      fetch("/api/tasks", { cache: "no-store" })
    ]);
    if (!configResponse.ok || !tasksResponse.ok) throw new Error("服务不可用");
    const config = await configResponse.json();
    const snapshot = await tasksResponse.json();
    aiEnabled = Boolean(config.aiEnabled);
    serverAvailable = true;
    serverRevision = Number(snapshot.revision) || 0;
    const serverTasks = Array.isArray(snapshot.tasks) ? snapshot.tasks.map(normalizeTask).filter(Boolean) : [];
    if (serverTasks.length) {
      tasks = serverTasks;
      saveLocal();
      render();
    } else {
      scheduleServerSave(0);
    }
    elements.modelState.textContent = aiEnabled
      ? `模型已连接 · ${config.model || "在线模型"}`
      : "内置自然语言助手 · 可配置在线模型";
    setConnectionState(true);
    startPolling();
  } catch {
    serverAvailable = false;
    aiEnabled = false;
    elements.modelState.textContent = "内置自然语言助手";
    setConnectionState(false);
  }
}

function setConnectionState(online) {
  elements.connectionState.classList.toggle("online", online);
  elements.connectionState.innerHTML = online ? "<i></i> 多端同步" : "<i></i> 本机模式";
}

function scheduleServerSave(delay = 450) {
  if (!serverAvailable) return;
  clearTimeout(saveTimer);
  setSaveState("正在同步…");
  saveTimer = setTimeout(syncToServer, delay);
}

async function syncToServer() {
  if (!serverAvailable) return;
  try {
    const response = await fetch("/api/tasks", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tasks, revision: serverRevision })
    });
    if (response.status === 409) {
      const snapshot = await response.json();
      serverRevision = Number(snapshot.revision) || serverRevision;
      showToast("其他设备刚刚更新了清单，请刷新后重试");
      setSaveState("发现其他设备更新", true);
      return;
    }
    if (!response.ok) throw new Error("同步失败");
    const snapshot = await response.json();
    serverRevision = Number(snapshot.revision) || serverRevision;
    setSaveState(`已同步 · ${formatTime(new Date())}`);
  } catch {
    serverAvailable = false;
    setConnectionState(false);
    setSaveState("已保存在本机");
    showToast("网络同步暂不可用，内容已保存在当前设备");
  }
}

function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    if (!serverAvailable || document.hidden || saveTimer) return;
    try {
      const response = await fetch("/api/tasks", { cache: "no-store" });
      if (!response.ok) return;
      const snapshot = await response.json();
      const revision = Number(snapshot.revision) || 0;
      if (revision <= serverRevision) return;
      tasks = (snapshot.tasks || []).map(normalizeTask).filter(Boolean);
      serverRevision = revision;
      saveLocal();
      render();
      showToast("已加载其他设备的最新修改");
    } catch {
      // The next poll will retry silently.
    }
  }, 10000);
}

function commit({ sync = true } = {}) {
  saveLocal();
  render();
  if (sync) scheduleServerSave();
}

function isOverdue(task) {
  if (!task.dueDate || task.completed) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return new Date(`${task.dueDate}T00:00:00`) < today;
}

function formatDate(dateString) {
  if (!dateString) return "";
  return new Date(`${dateString}T00:00:00`).toLocaleDateString("zh-CN", {
    year: "numeric", month: "2-digit", day: "2-digit"
  });
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function getVisibleTasks() {
  return tasks.filter((task) => {
    const matchesStatus = statusFilter === "all"
      || (statusFilter === "completed" && task.completed)
      || (statusFilter === "pending" && !task.completed);
    const matchesPriority = priorityFilter === "all" || task.priority === priorityFilter;
    const matchesSearch = task.title.toLocaleLowerCase("zh-CN").includes(searchTerm);
    return matchesStatus && matchesPriority && matchesSearch;
  });
}

function render() {
  const visibleTasks = getVisibleTasks();
  if (!visibleTasks.length) {
    elements.taskList.innerHTML = '<div class="empty"><strong>这里暂时没有任务</strong><span>调整筛选条件，或让智能助手帮你添加一项。</span></div>';
  } else {
    elements.taskList.innerHTML = visibleTasks.map((task) => {
      const overdue = isOverdue(task);
      const dueBadge = task.dueDate
        ? `<span class="badge ${overdue ? "overdue" : "due-date"}">${overdue ? "已逾期 · " : "截止 · "}${formatDate(task.dueDate)}</span>`
        : '<span class="badge due-date">未设截止日期</span>';
      return `
        <article class="task ${task.completed ? "completed" : ""}" data-id="${escapeHtml(task.id)}">
          <input class="task-check" type="checkbox" aria-label="完成 ${escapeHtml(task.title)}" ${task.completed ? "checked" : ""} />
          <div>
            <p class="task-title">${escapeHtml(task.title)}</p>
            <div class="task-meta">
              <span class="badge priority-${task.priority}">${priorityLabels[task.priority]}</span>
              ${dueBadge}
            </div>
          </div>
          <div class="task-actions">
            <button class="task-action edit" type="button">编辑</button>
            <button class="task-action delete" type="button">删除</button>
          </div>
        </article>`;
    }).join("");
  }
  elements.totalCount.textContent = tasks.length;
  elements.pendingCount.textContent = tasks.filter((task) => !task.completed).length;
  elements.completedCount.textContent = tasks.filter((task) => task.completed).length;
  elements.overdueCount.textContent = tasks.filter(isOverdue).length;
}

function addTask({ title, dueDate = "", priority = "medium" }) {
  const normalizedTitle = String(title || "").trim().slice(0, 100);
  if (!normalizedTitle) return null;
  const task = {
    id: createId(), title: normalizedTitle, dueDate,
    priority: ["high", "medium", "low"].includes(priority) ? priority : "medium",
    completed: false, createdAt: Date.now(), updatedAt: Date.now()
  };
  tasks.unshift(task);
  return task;
}

function findTask(query) {
  const normalized = String(query || "").trim().toLocaleLowerCase("zh-CN");
  if (!normalized) return null;
  return tasks.find((task) => task.title.toLocaleLowerCase("zh-CN") === normalized)
    || tasks.find((task) => task.title.toLocaleLowerCase("zh-CN").includes(normalized))
    || tasks.find((task) => normalized.includes(task.title.toLocaleLowerCase("zh-CN")));
}

elements.addForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const task = addTask({
    title: elements.taskTitle.value,
    dueDate: elements.taskDueDate.value,
    priority: elements.taskPriority.value
  });
  if (!task) return;
  elements.addForm.reset();
  elements.taskPriority.value = "medium";
  elements.taskTitle.focus();
  commit();
  showToast(`已添加“${task.title}”`);
});

elements.taskList.addEventListener("change", (event) => {
  if (!event.target.matches(".task-check")) return;
  const task = tasks.find((item) => item.id === event.target.closest(".task")?.dataset.id);
  if (!task) return;
  task.completed = event.target.checked;
  task.updatedAt = Date.now();
  commit();
});

elements.taskList.addEventListener("click", (event) => {
  const taskElement = event.target.closest(".task");
  if (!taskElement) return;
  const task = tasks.find((item) => item.id === taskElement.dataset.id);
  if (!task) return;
  if (event.target.closest(".edit")) openEditDialog(task);
  if (event.target.closest(".delete") && window.confirm(`确定删除“${task.title}”吗？`)) {
    tasks = tasks.filter((item) => item.id !== task.id);
    commit();
    showToast("任务已删除");
  }
});

function openEditDialog(task) {
  elements.editTaskId.value = task.id;
  elements.editTitle.value = task.title;
  elements.editDueDate.value = task.dueDate;
  elements.editPriority.value = task.priority;
  elements.editDialog.showModal();
  elements.editTitle.focus();
}

elements.editForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const task = tasks.find((item) => item.id === elements.editTaskId.value);
  const title = elements.editTitle.value.trim();
  if (!task || !title) return;
  task.title = title.slice(0, 100);
  task.dueDate = elements.editDueDate.value;
  task.priority = elements.editPriority.value;
  task.updatedAt = Date.now();
  elements.editDialog.close();
  commit();
  showToast("任务已更新");
});

for (const button of [elements.cancelEdit, elements.cancelEditTop]) {
  button.addEventListener("click", () => elements.editDialog.close());
}

document.querySelectorAll("[data-status]").forEach((button) => {
  button.addEventListener("click", () => setFilters({ status: button.dataset.status }));
});

function setFilters({ status = statusFilter, priority = priorityFilter }) {
  statusFilter = ["all", "pending", "completed"].includes(status) ? status : "all";
  priorityFilter = ["all", "high", "medium", "low"].includes(priority) ? priority : "all";
  document.querySelectorAll("[data-status]").forEach((item) => item.classList.toggle("active", item.dataset.status === statusFilter));
  elements.priorityFilter.value = priorityFilter;
  render();
}

elements.priorityFilter.addEventListener("change", () => setFilters({ priority: elements.priorityFilter.value }));
elements.searchInput.addEventListener("input", () => {
  searchTerm = elements.searchInput.value.trim().toLocaleLowerCase("zh-CN");
  render();
});

function openAssistant() {
  elements.assistantPanel.classList.add("open");
  setTimeout(() => elements.chatInput.focus(), 120);
}

elements.assistantToggle.addEventListener("click", openAssistant);
elements.quickAssistant.addEventListener("click", openAssistant);
elements.closeAssistant.addEventListener("click", () => elements.assistantPanel.classList.remove("open"));

elements.promptChips.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  elements.chatInput.value = button.textContent.trim();
  elements.chatForm.requestSubmit();
});

elements.chatInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    elements.chatForm.requestSubmit();
  }
});

elements.chatForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = elements.chatInput.value.trim();
  if (!message) return;
  elements.chatInput.value = "";
  appendMessage("user", message);
  conversation.push({ role: "user", content: message });
  const loading = appendLoadingMessage();
  let result;
  try {
    result = aiEnabled ? await askOnlineModel(message) : parseLocalCommand(message);
  } catch {
    result = parseLocalCommand(message);
    result.reply = `在线模型暂时不可用，已由本地助手处理。${result.reply}`;
  }
  loading.remove();
  const normalized = normalizeAssistantResult(result);
  appendMessage("assistant", normalized.reply);
  conversation.push({ role: "assistant", content: normalized.reply });
  conversation = conversation.slice(-12);
  applyAssistantActions(normalized.actions);
});

async function askOnlineModel(message) {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, conversation: conversation.slice(0, -1).slice(-10), tasks })
  });
  if (!response.ok) throw new Error("模型请求失败");
  return response.json();
}

function normalizeAssistantResult(result) {
  const safe = result && typeof result === "object" ? result : {};
  return {
    reply: String(safe.reply || "我没有理解这句话，可以换一种说法吗？").slice(0, 1200),
    actions: Array.isArray(safe.actions) ? safe.actions.slice(0, 8) : []
  };
}

function appendMessage(role, text) {
  const article = document.createElement("article");
  article.className = `message ${role === "user" ? "user-message" : "assistant-message"}`;
  if (role !== "user") {
    const avatar = document.createElement("div");
    avatar.className = "message-avatar";
    avatar.textContent = "✦";
    article.appendChild(avatar);
  }
  const bubble = document.createElement("div");
  bubble.className = "message-bubble";
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  bubble.appendChild(paragraph);
  article.appendChild(bubble);
  elements.chatMessages.appendChild(article);
  elements.chatMessages.scrollTop = elements.chatMessages.scrollHeight;
  return article;
}

function appendLoadingMessage() {
  const article = appendMessage("assistant", "正在处理");
  article.classList.add("loading");
  return article;
}

function applyAssistantActions(actions) {
  let changed = false;
  for (const action of actions) {
    if (!action || typeof action.type !== "string") continue;
    if (action.type === "add") {
      const task = addTask(action.task || action);
      if (task) changed = true;
    }
    if (action.type === "complete") {
      const task = findTask(action.query || action.title);
      if (task) {
        task.completed = action.completed !== false;
        task.updatedAt = Date.now();
        changed = true;
      }
    }
    if (action.type === "edit") {
      const task = findTask(action.query || action.title);
      if (!task) continue;
      const changes = action.changes || {};
      if (typeof changes.title === "string" && changes.title.trim()) task.title = changes.title.trim().slice(0, 100);
      if (/^\d{4}-\d{2}-\d{2}$/.test(changes.dueDate || "") || changes.dueDate === "") task.dueDate = changes.dueDate;
      if (["high", "medium", "low"].includes(changes.priority)) task.priority = changes.priority;
      if (typeof changes.completed === "boolean") task.completed = changes.completed;
      task.updatedAt = Date.now();
      changed = true;
    }
    if (action.type === "delete") {
      const task = findTask(action.query || action.title);
      if (task && window.confirm(`智能助手请求删除“${task.title}”，确定继续吗？`)) {
        tasks = tasks.filter((item) => item.id !== task.id);
        changed = true;
      }
    }
    if (action.type === "filter") {
      setFilters({ status: action.status || "all", priority: action.priority || "all" });
    }
    if (action.type === "clear_filters") setFilters({ status: "all", priority: "all" });
  }
  if (changed) commit();
}

function parseLocalCommand(message) {
  const text = message.trim();
  const lower = text.toLocaleLowerCase("zh-CN");

  if (/(帮助|怎么用|能做什么)/.test(text)) {
    return { reply: "我支持添加、完成、编辑、删除、筛选和统计任务。你可以说：添加明天截止的设备付款，高优先级；完成订单整理；把设备资料改成装箱资料；筛选高优先级。", actions: [] };
  }

  if (/(查看|显示|筛选).*(高优先级|紧急)/.test(text)) {
    return { reply: "已经只显示高优先级任务。", actions: [{ type: "filter", status: "all", priority: "high" }] };
  }
  if (/(查看|显示|筛选).*(待完成|未完成)/.test(text)) {
    return { reply: "已经只显示待完成任务。", actions: [{ type: "filter", status: "pending", priority: "all" }] };
  }
  if (/(查看|显示|筛选).*(已完成)/.test(text)) {
    return { reply: "已经只显示已完成任务。", actions: [{ type: "filter", status: "completed", priority: "all" }] };
  }
  if (/(显示全部|查看全部|清除筛选|取消筛选)/.test(text)) {
    return { reply: "已经恢复显示全部任务。", actions: [{ type: "clear_filters" }] };
  }
  if (/(统计|多少|概况|进度)/.test(text)) {
    const pending = tasks.filter((task) => !task.completed).length;
    const completed = tasks.filter((task) => task.completed).length;
    const overdue = tasks.filter(isOverdue).length;
    return { reply: `目前共 ${tasks.length} 项任务，待完成 ${pending} 项，已完成 ${completed} 项，已逾期 ${overdue} 项。`, actions: [] };
  }

  const renameMatch = text.match(/(?:把|将)\s*(.+?)\s*(?:改成|修改为|重命名为)\s*(.+)$/);
  if (renameMatch) {
    return {
      reply: `好的，我会把“${renameMatch[1].trim()}”改成“${renameMatch[2].trim()}”。`,
      actions: [{ type: "edit", query: renameMatch[1].trim(), changes: { title: renameMatch[2].trim() } }]
    };
  }

  const priorityEdit = text.match(/(?:把|将|设置)?\s*(.+?)\s*(?:设为|改为|调整为)\s*(高|中|低)(?:优先级)?/);
  if (priorityEdit) {
    const priority = { 高: "high", 中: "medium", 低: "low" }[priorityEdit[2]];
    return {
      reply: `已准备把“${priorityEdit[1].trim()}”调整为${priorityLabels[priority]}。`,
      actions: [{ type: "edit", query: priorityEdit[1].trim(), changes: { priority } }]
    };
  }

  const deleteMatch = text.match(/(?:删除|移除|取消)\s*(?:任务|待办)?\s*[:：]?\s*(.+)$/);
  if (deleteMatch) {
    return { reply: `我会在删除“${deleteMatch[1].trim()}”前请你再次确认。`, actions: [{ type: "delete", query: deleteMatch[1].trim() }] };
  }

  const completeMatch = text.match(/^(?:请|帮我|麻烦)?\s*(?:完成|勾选|标记)\s*(?:任务|待办)?\s*[:：]?\s*(.+?)(?:为已完成)?$/)
    || text.match(/(?:把|将)\s*(.+?)\s*(?:标记为|设为)\s*已完成/);
  if (completeMatch) {
    const query = completeMatch[1].trim();
    return { reply: `已准备将“${query}”标记为完成。`, actions: [{ type: "complete", query }] };
  }

  if (/^(请|帮我|麻烦)?\s*(添加|新增|创建|记录)/.test(text)) {
    const dueDate = extractDate(text);
    const priority = extractPriority(text);
    const title = cleanAddedTaskTitle(text);
    if (!title) return { reply: "请告诉我要添加的任务名称。", actions: [] };
    const dateText = dueDate ? `，截止 ${formatDate(dueDate)}` : "";
    return {
      reply: `好的，已准备添加“${title}”，${priorityLabels[priority]}${dateText}。`,
      actions: [{ type: "add", task: { title, dueDate, priority } }]
    };
  }

  if (lower.includes("待办") || lower.includes("任务")) {
    const pending = tasks.filter((task) => !task.completed).slice(0, 6);
    return {
      reply: pending.length ? `当前待办：${pending.map((task) => task.title).join("、")}。` : "当前没有待完成任务。",
      actions: []
    };
  }

  return { reply: "我还没有完全理解。你可以说“添加明天截止的订单复核，高优先级”“完成订单整理”或“筛选待完成任务”。", actions: [] };
}

function extractPriority(text) {
  if (/(高优先级|紧急|重要|优先处理)/.test(text)) return "high";
  if (/(低优先级|不急|稍后)/.test(text)) return "low";
  return "medium";
}

function toDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function extractDate(text) {
  const explicit = text.match(/(20\d{2})[年\-/](\d{1,2})[月\-/](\d{1,2})日?/);
  if (explicit) return `${explicit[1]}-${explicit[2].padStart(2, "0")}-${explicit[3].padStart(2, "0")}`;
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  if (/后天/.test(text)) date.setDate(date.getDate() + 2);
  else if (/明天/.test(text)) date.setDate(date.getDate() + 1);
  else if (/今天|今日/.test(text)) date.setDate(date.getDate());
  else return "";
  return toDateString(date);
}

function cleanAddedTaskTitle(text) {
  return text
    .replace(/^(请|帮我|麻烦)?\s*(添加|新增|创建|记录)\s*(一个|一条)?\s*(任务|待办)?\s*[:：]?\s*/, "")
    .replace(/(今天|今日|明天|后天)(截止|到期|之前|完成)?/g, "")
    .replace(/20\d{2}[年\-/]\d{1,2}[月\-/]\d{1,2}日?(截止|到期|之前|完成)?/g, "")
    .replace(/(高|中|低)优先级|紧急|重要|不急|优先处理/g, "")
    .replace(/(截止|到期|之前完成)/g, "")
    .replace(/[，,；;。]+$/g, "")
    .replace(/^[，,；;。]+/g, "")
    .replace(/[，,；;]\s*[，,；;]+/g, "，")
    .replace(/^的\s*/, "")
    .trim();
}

function initSpeechRecognition() {
  const SpeechRecognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    elements.micButton.disabled = true;
    elements.micButton.title = "当前浏览器不支持语音输入";
    elements.speechState.textContent = "可使用文字输入";
    return;
  }
  recognition = new SpeechRecognition();
  recognition.lang = "zh-CN";
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.onstart = () => {
    isListening = true;
    elements.micButton.classList.add("listening");
    elements.speechState.textContent = "正在聆听…";
  };
  recognition.onresult = (event) => {
    const transcript = Array.from(event.results).map((result) => result[0].transcript).join("");
    elements.chatInput.value = transcript;
    elements.speechState.textContent = event.results[event.results.length - 1].isFinal ? "识别完成" : "正在识别…";
  };
  recognition.onerror = () => {
    elements.speechState.textContent = "语音识别失败，请使用文字输入";
  };
  recognition.onend = () => {
    isListening = false;
    elements.micButton.classList.remove("listening");
  };
  elements.micButton.addEventListener("click", () => {
    if (isListening) recognition.stop();
    else recognition.start();
  });
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elements.toast.classList.remove("show"), 2300);
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
  try {
    await navigator.serviceWorker.register("./sw.js");
  } catch {
    // Offline installation is optional; the web app remains usable.
  }
}

render();
initSpeechRecognition();
connectServer();
registerServiceWorker();
