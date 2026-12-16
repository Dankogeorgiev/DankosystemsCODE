/* Данко Системс — Модул „Цехове / Производствени задачи“
   Използва глобалния Supabase клиент (sb) и помощните функции от app.js.
   Данните се пазят в таблица `tasks`, служителите — в `app_config`. */

const TASK_DEFAULT_WORKSHOPS = ["Лазери", "РАЗКРОЙ ТРЪБИ", "CNC цех", "Преси", "Абкант", "Заваръчно", "Занитване", "Бояджийно", "Заготовки", "ЦЕХ РОГОШ", "Сглобяване", "Опаковане/Експедиция"];

// Дебелини (мм) за падащото меню в колона „Дебелина“ (десетите се пишат със запетая)
const THICKNESS_OPTIONS = ["0,5", "0,7", "0,8", "1", "1,2", "1,5", "2", "2,5", "3", "4", "5", "6", "7", "8", "9", "10", "12", "14", "15", "16", "18", "20", "22", "25"];

// Машини по цехове (за задължителното записване на време при изработка)
const MACHINES_BY_WORKSHOP = {
  "Лазери": ["DURMA 6kw", "DURMA 3kw", "Gweike 3kw", "Gweike combi", "Gweike Tube"],
  "CNC цех": ["Swiss Type 1", "Swiss Type 2", "VMC850", "VMC966", "Traub TNS60", "Лазерно Гравиране"],
  "Преси": ["ЕП 80т", "ЕП 63т", "ЕП 40т", "ЕП 25т", "ЕП 10т", "Автоматична преса", "Хидравлична", "Бормашина"],
  "Абкант": ["Абкант AD-ES 1240 Електр.", "Абкант AD-R 25100 Светльо", "Абкант AD-R 25100 Наско", "Абкант AD-R 3000", "Абкант HARIS", "Бормашина"],
};
// Преименуване на поле според избраната машина (напр. Gweike режат пръти, не листи)
const MACHINE_TIME_LABELS = {
  "Gweike combi": { tSheet: "Време за 1 прът (6 м)" },
  "Gweike Tube": { tSheet: "Време за 1 прът (6 м)" },
};
// Полета за време по цех (key, етикет, мерна единица по подразбиране)
const TIME_FIELDS_BY_WORKSHOP = {
  "Лазери": [
    // Без „Време за 1 брой" — то се пресмята само от „Време за произведеното
    // количество" ÷ брой. Допуска се да се въведат само две от трите стойности.
    { key: "tOrder", label: "Време за произведеното количество", unit: "min" },
    { key: "tSheet", label: "Време за един лист", unit: "min" },
  ],
  "CNC цех": [
    { key: "tPiece", label: "Време за 1 брой", unit: "sec" },
    { key: "tOrder", label: "Време за произведеното количество", unit: "min" },
  ],
  "Преси": [
    { key: "tSetup", label: "Време за настройка", unit: "min" },
    { key: "tOrder", label: "Време за цялото количество", unit: "min" },
  ],
  "Абкант": [
    { key: "tOrder", label: "Време за цялата поръчка", unit: "min" },
    { key: "tSetup", label: "Време за настройка", unit: "min" },
  ],
};
// Цехове, при които НЕ добавяме автоматичното поле „Специфична работа" (по желание
// на цеха — да няма нищо излишно в прозореца).
const NO_SPECIFIC_WORKSHOP = ["Преси", "Абкант"];
// Цехове, в чийто списък със задачи НЕ показваме колоната „Дебелина".
const HIDE_THICKNESS_WORKSHOPS = ["Заваръчно", "Преси"];
// Цехове с колона „Взимам" — служителят сам взима задачата, за да се знае кой я произвежда.
const CLAIM_WORKSHOPS = ["Лазери", "Абкант", "Преси", "РАЗКРОЙ ТРЪБИ"];
// Допълнителни (текстови) полета по цех — напр. изразходени консумативи
const EXTRA_FIELDS_BY_WORKSHOP = {
  "CNC цех": [
    { key: "consumables", label: "Изразходени консумативи (опиши — напр. счупени фрези)", required: false },
  ],
};
// Цехове, за които при „Запиши“ изскача Отчетният прозорец (по подразбиране)
const WORKSHOPS_WITH_TIME = ["Лазери", "CNC цех"];

// Персонален „Отчетен прозорец“ по СЛУЖИТЕЛ (има предимство пред цеха).
// Ключ = точното име на служителя. Може да задаваш само това, което се различава
// (machines / timeFields / extraFields). Празните полета падат към настройката на цеха.
// Пример:
//   "Иво Бончев": {
//     machines: ["Преса 1", "Преса 2"],
//     timeFields: [{ key:"tPiece", label:"Време за 1 брой", unit:"sec" }],
//     extraFields: [{ key:"consumables", label:"Изразходени консумативи", required:false }],
//   },
const FIELDS_BY_WORKER = {
  "Иво Бончев": {
    byWorkshop: {
      // Преси — ползва стандартната настройка на цеха (машини + Време за
      // настройка / Време за цялото количество), еднакво за всички пресари.
      "Сглобяване": {
        machines: false,        // няма машина
        timeFields: [],         // без времена — само бройка + кратко описание (в „Специфична работа“)
      },
      // CNC цех — ползва стандартните CNC машини/полета
    },
  },
  "Кръстьо Средев": {
    byMachine: {
      "Gweike 3kw 1": {
        qtyLabel: "Брой детайли",
        timeFields: [
          { key: "tOrder", label: "Време за произведеното количество", unit: "min" },
          { key: "tSheet", label: "Време за един лист", unit: "min" },
        ],
      },
      "Gweike 3kw 2": {
        qtyLabel: "Брой детайли",
        timeFields: [
          { key: "tOrder", label: "Време за произведеното количество", unit: "min" },
          { key: "tSheet", label: "Време за един лист", unit: "min" },
        ],
      },
      "DURMA щанца": {
        qtyLabel: "Брой детайли",
        countFields: [{ key: "sheets", label: "Брой насечени листи" }],
        timeFields: [
          { key: "tSheet", label: "Време за 1 лист", unit: "min" },
          { key: "tSetup", label: "Време за пренастройка", unit: "min" },
        ],
      },
    },
  },
};

// Свързване на старите имена (от ERP/предишни версии) към текущите цехове.
const WORKSHOP_RENAME = {
  "Лазер": "Лазери", "Заварки": "Заваръчно", "Боядисване": "Бояджийно",
};
// Имена на ERP листове -> цех.
const SHEET_TO_WORKSHOP = {
  "лазер": "Лазери", "заварки": "Заваръчно", "занитване": "Занитване",
  "абкант": "Абкант", "боядисване": "Бояджийно", "сглобяване": "Сглобяване",
};
// Разпознава цеха по началото на името на листа (вкл. съкращения: зан, абк, зав...).
function mapSheetToWorkshop(name) {
  const k = (name || "").trim().toLowerCase();
  if (k.startsWith("лаз")) return "Лазери";
  if (k.startsWith("cnc") || k.startsWith("цнц") || k.startsWith("чпу")) return "CNC цех";
  if (k.startsWith("прес")) return "Преси";
  if (k.startsWith("абк")) return "Абкант";
  if (k.startsWith("зав")) return "Заваръчно";
  if (k.startsWith("зан")) return "Занитване";
  if (k.startsWith("бо") || k.startsWith("боя")) return "Бояджийно";
  if (k.startsWith("сгл")) return "Сглобяване";
  return SHEET_TO_WORKSHOP[k] || (name.charAt(0).toUpperCase() + name.slice(1));
}
// Служители по цехове (зареждат се еднократно).
const DEFAULT_EMPLOYEES = {
  "Лазери": ["Кръстьо Средев", "Димитър Павлов", "Костадин Алтаванов"],
  "Преси": ["Васил Иванов", "Захари Маджаров", "Симеон Танев"],
  "Абкант": ["Светлозар Попов", "Шеиб Джибиров", "Атанас Клисаров", "Янко Матев"],
  "Заваръчно": ["Николай Караиванов", "Панайот Петров", "Красимир Камовски", "Веселин Иванов", "Димитър Димитров"],
  "Занитване": ["Богданка Камжалова", "Нели Кехайова", "Величка Мотова"],
  "Бояджийно": ["Атанас Натов", "Алим Тирозов", "Димитър Пиронков", "Райчо Чолаков", "Иван Москов", "Борислав Ангелов"],
};

let TASKS = [];
let WORKERS = {};            // { "Лазери": ["Иван", ...], ... }
let ROLES = { admins: [], byEmail: {} };   // имейл за вход -> { workshop }
let MY_WORKER = null;        // избран служител при цехов достъп
let taskFileTarget = null;   // задача, към която се качва чертеж
let selectedTasks = new Set();   // избрани задачи за групово възлагане
let sortState = { key: null, dir: 1 };
let workersSeededV1 = false;
let MESSAGES = [];               // вътрешни съобщения служител↔админ
let messagesSubscribed = false;
let msgFilterTask = null;        // показвай само съобщения за тази задача
let msgView = "active";   // регистър: "active" | "done" | "all"
let msgType = "question"; // раздел: "question" | "supply" (поръчки за снабдяване)
let msgNotifyState = { replyCounts: {}, ids: [], accepted: {} };   // за известия при нов отговор/въпрос/приемане
let timesFilter = { workshop: "", machine: "", worker: "" };   // филтри в „Времена“
// Персонално лого/значка за конкретен служител (показва се горе в неговия изглед)
const WORKER_BADGE = {
  "Димитър Павлов": { img: "https://upload.wikimedia.org/wikipedia/commons/9/99/CSKA_Sofia_logo_2018-19.png", alt: "ЦСКА", title: "ЦСКА 1948" },
};

function dueSortVal(due) {
  const m = String(due || "").match(/(\d{1,2})[-./](\d{1,2})[-./](\d{2,4})/);
  if (!m) return 99999999;
  let [, d, mo, y] = m; if (y.length === 2) y = "20" + y;
  return Number(y) * 10000 + Number(mo) * 100 + Number(d);
}
// Приоритет на задачите: 0 = нормален, 1 = висок, 2 = спешно
const TASK_PRIORITIES = [
  { v: 0, icon: "☆", badge: "", label: "Нормален", cls: "" },
  { v: 1, icon: "🟠", badge: "🟠", label: "Висок", cls: "prio-high" },
  { v: 2, icon: "🔴", badge: "🔴", label: "Спешно", cls: "prio-urgent" },
];
function priLevel(t) { const n = Number(t && t.priority) || 0; return n < 0 ? 0 : (n > 2 ? 2 : n); }
function priInfo(t) { return TASK_PRIORITIES[priLevel(t)] || TASK_PRIORITIES[0]; }
async function cyclePriority(t) {
  if (amWorker()) return;
  t.priority = (priLevel(t) + 1) % 3;   // Нормален → Висок → Спешно → Нормален
  await tSaveTask(t);
  renderTasks();
}

const SORT_KEYS = {
  priority: t => priLevel(t),
  thickness: t => parseFloat(String(t.thickness || "").replace(",", ".")) || 0,
  client: t => (t.client || "").toLowerCase(),
  product: t => (t.product || "").toLowerCase(),
  files: t => (t.files || []).length,
  operation: t => (t.operation || "").toLowerCase(),
  qty: t => Number(t.qty) || 0,
  produced: t => Number(t.produced) || 0,
  remaining: t => Math.max((Number(t.qty) || 0) - (Number(t.produced) || 0), 0),
  due: t => dueSortVal(t.due),
  assignee: t => (t.assignee || "").toLowerCase(),
};
function updateSortIndicators() {
  document.querySelectorAll('.tasks-table thead th[data-sort]').forEach(th => {
    const active = th.dataset.sort === sortState.key;
    th.classList.toggle("sort-active", active);
    let ind = th.querySelector(".sort-ind");
    if (!ind) { ind = document.createElement("span"); ind.className = "sort-ind"; th.appendChild(ind); }
    ind.textContent = active ? (sortState.dir > 0 ? " ▲" : " ▼") : "";
  });
}
let tasksLoaded = false;
let tasksSubscribed = false;

function amWorker() { return typeof MY_ACCESS !== "undefined" && MY_ACCESS && !MY_ACCESS.isAdmin; }
// Цеховете на текущия служител (един или няколко).
function myWorkshops() { return (typeof MY_ACCESS !== "undefined" && MY_ACCESS && Array.isArray(MY_ACCESS.workshops) && MY_ACCESS.workshops.length) ? MY_ACCESS.workshops : (MY_ACCESS && MY_ACCESS.workshop ? [MY_ACCESS.workshop] : []); }
function amMultiWorkshop() { return myWorkshops().length > 1; }
// Ръчно въведена задача (не е пусната от системата по поток). Системните задачи
// имат source.flow; ръчните (стар импорт / ръчно) нямат.
function isManualTask(t) { return !(t && t.source && t.source.flow); }
// Номер(а) на поръчката(ите), по които е този детайл (една серия може да е от няколко).
/* Серия = няколко поръчки в една задача. За да не остава „СЕРИЯ" без
   информация, показваме НАЙ-РАННИЯ срок и колко клиента са вътре, а цялата
   разбивка (клиент · бройки · срок) е в подсказката. Важи и в Цехове, и в
   Планиране — един и същ ред. */
function taskSeriesOrders(t) {
  const src = t && t.source;
  return (src && Array.isArray(src.orders)) ? src.orders : [];
}
function taskSeriesBreakdown(t) {
  return taskSeriesOrders(t).map(o =>
    `${o.client || "—"}${o.no ? " (№" + o.no + ")" : ""}: ${matQtyFmt(Number(o.qty) || 0)} бр.${o.due ? " · срок " + (typeof erpDMY === "function" ? erpDMY(o.due) : o.due) : ""}`
  ).join("\n");
}
function taskEarliestDue(t) {
  const ds = taskSeriesOrders(t).map(o => o.due).filter(Boolean).sort();
  return ds[0] || "";
}

function taskOrderNos(t) {
  const src = t && t.source;
  if (src && Array.isArray(src.orders) && src.orders.length) {
    return [...new Set(src.orders.map(o => (o && o.no != null ? String(o.no).trim() : "")).filter(Boolean))];
  }
  return [];
}

// Текстът, в който рови търсачката на Цехове/Планиране: клиент, продукт, код,
// операция + НОМЕРАТА на заявките и клиентите от серията — за да намира „118"
// точно както Мастер отчитането търси по № на заявка.
function taskSearchHay(t) {
  return `${t.client} ${t.product} ${t.code} ${t.operation} ${taskOrderNos(t).join(" ")} ${taskClients(t).join(" ")}`.toLowerCase();
}

// Всички клиенти, за които работи тази задача (серия може да е за няколко клиента).
function taskClients(t) {
  const set = new Set();
  if (t && t.client) set.add(t.client);
  const orders = t && t.source && t.source.orders;
  if (Array.isArray(orders)) orders.forEach(o => { if (o && o.client) set.add(o.client); });
  return [...set];
}

// Прозорец „Поръчки в производство" — за ВСИЧКИ (чете от задачите, без ЕРП).
// Показва пуснатите поръчки (с незавършени задачи) и детайлите на всяка.
function openOrdersInProduction() {
  const flowMap = (typeof erpSeriesProduced === "function") ? erpSeriesProduced(TASKS) : {};
  const orders = {};
  TASKS.forEach(t => {
    const src = t.source;
    if (!src || !src.flow) return;
    const os = (Array.isArray(src.orders) && src.orders.length) ? src.orders : [{ id: src.seriesKey, no: "", client: t.client || "" }];
    os.forEach(o => {
      const id = String(o.id);
      const e = orders[id] || (orders[id] = { id, no: o.no || "", client: o.client || "", tasks: [] });
      if (!e.no && o.no) e.no = o.no;
      if (!e.client && o.client) e.client = o.client;
      e.tasks.push(t);
    });
  });
  const isDone = t => taskStatus(t) === "done";
  let list = Object.values(orders).map(o => {
    const total = o.tasks.length, done = o.tasks.filter(isDone).length;
    return Object.assign(o, { total, done, active: done < total });
  }).filter(o => o.active);   // в производство = има още незавършени операции
  list.sort((a, b) => String(a.no || "").localeCompare(String(b.no || ""), "bg", { numeric: true }) || String(a.client || "").localeCompare(String(b.client || ""), "bg"));

  const opState = t => {
    const q = Number(t.qty) || 0, p = Number(t.produced) || 0;
    if (q > 0 && p >= q) return { ic: "✅", cls: "ost-done" };
    const av = (typeof erpFlowAvailable === "function") ? erpFlowAvailable(t, flowMap) : (q - p);
    if (av > 0) return p > 0 ? { ic: "🔵", cls: "ost-prog" } : { ic: "🟢", cls: "ost-ready" };
    return { ic: "⏳", cls: "ost-prev" };
  };
  const detailsHtml = o => {
    const byCode = {};
    o.tasks.forEach(t => { const k = t.code || t.product || "?"; (byCode[k] = byCode[k] || { code: t.code || "", product: t.product || "", ops: [] }).ops.push(t); });
    return Object.values(byCode).map(g => {
      g.ops.sort((a, b) => ((a.source && a.source.step) || 0) - ((b.source && b.source.step) || 0));
      const stocked = (function () { const lt = g.ops.find(t => t.source && t.source.last); return lt ? (Number(lt.source.stocked) || 0) : 0; })();
      return `<div class="oip-detail"><div class="oip-detail-h">🔩 <b>${escapeHtml(g.code)}</b> ${escapeHtml(g.product)}${stocked > 0 ? ` <span class="ost-stocked">📥 в склада: ${stocked}</span>` : ""}</div>
        <div class="oip-ops">${g.ops.map(t => { const s = opState(t); return `<span class="oip-op ${s.cls}">${s.ic} ${escapeHtml(t.operation || "")}${Number(t.opsPerUnit) > 1 ? " ×" + t.opsPerUnit + "/бр." : ""} ${Number(t.produced) || 0}/${Number(t.qty) || 0}${t.workshop ? " · " + escapeHtml(t.workshop) : ""}</span>`; }).join("")}</div></div>`;
    }).join("");
  };

  const html = `<div class="sim-dialog oip-dialog">
    <h3>📋 Поръчки в производство (${list.length})</h3>
    <p class="hint">Пуснатите поръчки с още незавършени операции. Натисни поръчка, за да видиш детайлите ѝ и докъде са стигнали.</p>
    <div class="oip-list">${list.map(o => `
      <div class="oip-order">
        <button type="button" class="oip-head" data-oid="${escapeAttr(o.id)}">
          <span class="oip-toggle">▾</span> 📦 ${o.no ? "№" + escapeHtml(o.no) : "СЕРИЯ"} · <b>${escapeHtml(o.client || "—")}</b>
          <span class="oip-prog">${o.done}/${o.total} операции</span>
        </button>
        <div class="oip-body" data-body="${escapeAttr(o.id)}" hidden>${detailsHtml(o)}</div>
      </div>`).join("") || `<p class="report-empty">Няма поръчки в производство.</p>`}</div>
    <div class="erp-dialog-actions"><button class="btn btn-primary" id="oip-close">Затвори</button></div>
  </div>`;

  let wrap, close;
  if (typeof erpDialog === "function") { ({ wrap, close } = erpDialog(html)); const box = wrap.querySelector(".erp-dialog-box"); if (box) box.classList.add("sim-box"); }
  else {
    wrap = document.createElement("div"); wrap.className = "overlay erp-dialog"; wrap.innerHTML = `<div class="erp-dialog-box sim-box">${html}</div>`;
    document.body.appendChild(wrap); close = () => wrap.remove(); wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  }
  wrap.querySelector("#oip-close").addEventListener("click", close);
  wrap.querySelectorAll(".oip-head").forEach(b => b.addEventListener("click", () => {
    const body = wrap.querySelector(`.oip-body[data-body="${CSS.escape(b.dataset.oid)}"]`);
    if (body) { body.hidden = !body.hidden; const tg = b.querySelector(".oip-toggle"); if (tg) tg.textContent = body.hidden ? "▾" : "▴"; }
  }));
}

// Отговорници на задачата — вече може да са НЯКОЛКО (напр. двама на Абкант работят
// едно и също). Пази съвместимост със стария единичен t.assignee.
function taskAssignees(t) {
  if (t && Array.isArray(t.assignees) && t.assignees.length) return t.assignees.filter(Boolean);
  return (t && t.assignee) ? [t.assignee] : [];
}
function taskSetAssignees(t, arr) {
  const a = [...new Set((arr || []).filter(Boolean))];
  t.assignees = a;
  t.assignee = a[0] || "";   // първият е „основен" (за подредба и стар код)
}
function taskHasWorker(t, w) { return !!w && taskAssignees(t).includes(w); }

// „Готова за работа" в този цех: има остатък за правене И не чака детайли от друг
// цех. Гейтваните поточни задачи са готови само ако предната операция вече е дала
// детайли (erpFlowAvailable > 0). Първите операции и ръчните не чакат никого.
function taskIsReady(t, flowMap) {
  const qty = Number(t.qty) || 0, prod = Number(t.produced) || 0;
  if (qty > 0 && prod >= qty) return false;   // вече е готова/завършена
  const gated = t.source && t.source.flow && (t.source.prevKey || (Array.isArray(t.source.gate) && t.source.gate.length));
  if (!gated) return true;                     // първа операция / ръчна — не чака друг цех
  if (typeof erpFlowAvailable !== "function") return true;
  return (erpFlowAvailable(t, flowMap || {}) || 0) > 0;
}

async function tLoadRoles() {
  const { data } = await sb.from("app_config").select("*").eq("id", "roles").maybeSingle();
  ROLES = (data && data.data) || { admins: [], byEmail: {} };
  ROLES.byEmail = ROLES.byEmail || {};
}
async function tSaveRoles() {
  const { error } = await sb.from("app_config")
    .upsert({ id: "roles", data: ROLES, updated_at: new Date().toISOString() });
  if (error) alert("Грешка при запис на достъпа: " + error.message);
}
function emailForWorkshop(ws) {
  const hit = Object.entries(ROLES.byEmail || {}).find(([, v]) => v && v.workshop === ws);
  return hit ? hit[0] : "";
}
async function setWorkshopEmail(ws, email) {
  ROLES.byEmail = ROLES.byEmail || {};
  // махаме стария имейл за този цех
  Object.keys(ROLES.byEmail).forEach(e => { if (ROLES.byEmail[e].workshop === ws) delete ROLES.byEmail[e]; });
  const e = (email || "").toLowerCase();
  if (e) ROLES.byEmail[e] = { workshop: ws };
  await tSaveRoles();
}
function slugWs(ws) {
  const map = { "Лазери": "laseri", "CNC цех": "cnc", "Преси": "presi", "Абкант": "abkant", "Заваръчно": "zavarka", "Занитване": "zanitvane", "Бояджийно": "boyadjiino" };
  return map[ws] || "cex";
}

/* ---------- Зареждане / запис ---------- */
async function tLoadWorkers() {
  const { data } = await sb.from("app_config").select("*").eq("id", "workers").maybeSingle();
  const cfg = (data && data.data) || {};
  WORKERS = cfg.workshops || {};
  workersSeededV1 = !!cfg.seeded_v1;

  if (!workersSeededV1) {
    // Свързване на старите имена на цехове към новите
    for (const [oldN, newN] of Object.entries(WORKSHOP_RENAME)) {
      if (WORKERS[oldN]) {
        WORKERS[newN] = WORKERS[newN] || [];
        WORKERS[oldN].forEach(n => { if (!WORKERS[newN].includes(n)) WORKERS[newN].push(n); });
        delete WORKERS[oldN];
      }
    }
    // Еднократно въвеждане на служителите по цехове
    for (const [ws, names] of Object.entries(DEFAULT_EMPLOYEES)) {
      WORKERS[ws] = WORKERS[ws] || [];
      names.forEach(n => { if (!WORKERS[ws].includes(n)) WORKERS[ws].push(n); });
    }
    // Премахване на празни стари цехове, които не са в списъка
    Object.keys(WORKERS).forEach(w => {
      if (!TASK_DEFAULT_WORKSHOPS.includes(w) && (WORKERS[w] || []).length === 0) delete WORKERS[w];
    });
    workersSeededV1 = true;
    await tSaveWorkers();
  }
  TASK_DEFAULT_WORKSHOPS.forEach(w => { if (!WORKERS[w]) WORKERS[w] = []; });

  // Гарантирано добавяне на служители за нови цехове (извън seeded_v1 guard-а, за
  // да важи и за вече инициализирани инсталации). Идемпотентно.
  const ENSURE_WORKERS = {
    "ЦЕХ РОГОШ": ["Илияна Колева", "Лилия Атанасова", "Румяна Сулакова"],
  };
  let ensured = false;
  for (const [ws, names] of Object.entries(ENSURE_WORKERS)) {
    WORKERS[ws] = WORKERS[ws] || [];
    names.forEach(n => { if (!WORKERS[ws].includes(n)) { WORKERS[ws].push(n); ensured = true; } });
  }
  if (ensured) await tSaveWorkers();

  // Почистване на грешно добавени „служители“, които са само числа
  let cleaned = false;
  Object.keys(WORKERS).forEach(w => {
    const before = (WORKERS[w] || []).length;
    WORKERS[w] = (WORKERS[w] || []).filter(n => !/^\s*\d+([.,]\d+)?\s*$/.test(String(n)));
    if (WORKERS[w].length !== before) cleaned = true;
  });
  if (cleaned) await tSaveWorkers();
}
async function tSaveWorkers() {
  const { error } = await sb.from("app_config")
    .upsert({ id: "workers", data: { workshops: WORKERS, seeded_v1: workersSeededV1 }, updated_at: new Date().toISOString() });
  if (error) alert("Грешка при запис на служителите: " + error.message);
}
let TASKS_INCOMPLETE = null;   // {expected, got} — ако базата има повече задачи, отколкото сме изтеглили

async function tLoadTasks() {
  // Странициране (базата връща макс. 1000 наведнъж): без него задачите над
  // 1000 просто липсваха. erpSelectAll тегли страниците паралелно И сверява
  // броя с базата — при разминаване вдига белег, който излиза на екрана.
  let data, error;
  TASKS_INCOMPLETE = null;
  if (typeof erpSelectAll === "function") {
    const r = await erpSelectAll("tasks", "id,data,done,updated_at");
    data = r.data; error = r.error;
    if (r.truncated) TASKS_INCOMPLETE = { expected: r.expected, got: r.got };
    if (!error) data = (data || []).slice().sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
  } else {
    const r = await sb.from("tasks").select("*").order("updated_at", { ascending: false });
    data = r.data; error = r.error;
  }
  if (error) { alert("Грешка при зареждане на задачите: " + error.message); return; }
  TASKS = (data || []).map(r => {
    const t = { ...r.data, id: r.id };
    if (WORKSHOP_RENAME[t.workshop]) t.workshop = WORKSHOP_RENAME[t.workshop];
    t.files = t.files || [];
    t.logs = t.logs || [];
    return t;
  });
}
async function tSaveTask(t) {
  t.updatedAt = new Date().toISOString();
  const qty = Number(t.qty) || 0, prod = Number(t.produced) || 0;
  const done = !!t.closed || (qty > 0 && prod >= qty);
  const { error } = await sb.from("tasks").update({ data: t, done, updated_at: t.updatedAt }).eq("id", t.id);
  if (error) console.error("save task", error);
}

function workshopList() {
  const extra = Object.keys(WORKERS).filter(w => !TASK_DEFAULT_WORKSHOPS.includes(w));
  return [...TASK_DEFAULT_WORKSHOPS, ...extra];
}
// Източниците, от които тази поточна стъпка чака детайли (предната операция и/или
// вложените части) — с цех, операция и готовност. За информационния надпис „чака от".
function flowWaitSources(t, seriesInfo, flowMap) {
  const src = t && t.source;
  if (!src || !src.flow) return [];
  // Гейтът може да носи низове (стар формат) или { key, need } (нужното за ТОЗИ
  // възел). Нормализираме до { key, need } и не дублираме ключове.
  const items = [];
  const seen = {};
  const push = (key, need) => { if (!key || seen[key]) return; seen[key] = 1; items.push({ key, need }); };
  if (src.prevKey) push(src.prevKey, null);
  if (Array.isArray(src.gate)) src.gate.forEach(entry => {
    if (typeof entry === "string") push(entry, null);
    else if (entry && entry.key) push(entry.key, Number(entry.need) || 0);
  });
  return items.map(({ key, need }) => {
    const info = (seriesInfo && seriesInfo[key]) || {};
    const g = (flowMap && flowMap[key]) || {};
    const parts = String(key).split("¦");
    const target = (need != null && need > 0) ? Math.min(need, Number(g.qty) || 0) : (Number(g.qty) || 0);
    return {
      workshop: info.workshop || "", operation: info.operation || parts[1] || "",
      code: info.code || parts[0] || "", product: info.product || "",
      produced: Number(g.produced) || 0, qty: target,
    };
  });
}
// Форматира бройка/кг (материалите може да са дробни).
function matQtyFmt(n) {
  if (typeof erpNum === "function") return erpNum(n);
  const x = Number(n) || 0;
  return (Math.round(x * 1000) / 1000).toLocaleString("bg-BG");
}
// Липсва ли материал за ОСТАВАЩОТО количество на тази задача (за 1-ва операция).
// Връща списък недостигащи материали или null. Ползва живите наличности от ERP.
function taskMaterialShort(t) {
  const src = t && t.source;
  if (!src || !src.flow || !Array.isArray(src.materials) || !src.materials.length) return null;
  if (typeof ERP === "undefined" || !ERP.matById) return null;
  const remaining = Math.max(0, (Number(t.qty) || 0) - (Number(t.produced) || 0));
  if (remaining <= 0) return null;
  const short = [];
  src.materials.forEach(m => {
    const mat = ERP.matById[m.mid] || {};
    const need = (Number(m.per) || 0) * remaining;
    const have = Number(mat.stock) || 0;
    if (need > 0 && have < need) short.push({ code: mat.code || "", name: mat.name || "", unit: mat.unit || "", need, have, short: need - have });
  });
  return short.length ? short : null;
}
/* Поточна ли е задачата — пусната от заявка по рецепта (има връзки нагоре и
   надолу по веригата). Такава НЕ се трие поединично. */
function isFlowTask(t) {
  const s = t && t.source;
  return !!(s && (s.flow || s.kind === "series" || s.seq));
}

/* Какво зависи от тази задача: следващата операция (prevKey) и сглобяванията,
   които я чакат (gate). За обяснението защо не се трие. */
function flowTaskDependents(t) {
  const key = t && t.source && t.source.seriesKey;
  if (!key) return { next: [], gates: [] };
  const next = [], gates = [];
  (TASKS || []).forEach(x => {
    const s = x.source; if (!s || String(x.id) === String(t.id)) return;
    if (s.prevKey === key) next.push(x);
    if (Array.isArray(s.gate) && s.gate.some(g => (typeof g === "string" ? g : (g && g.key)) === key)) gates.push(x);
  });
  return { next, gates };
}

/* Прозорецът вместо триене: обяснява и предлага правилните два изхода. */
function flowTaskCloseDialog(t) {
  const d = flowTaskDependents(t);
  const nos = (typeof taskOrderNos === "function") ? taskOrderNos(t) : [];
  const line = x => `<div class="erp-lp-item" style="cursor:default"><b>${escapeHtml(x.workshop || "")}</b> · ${escapeHtml(x.operation || "")} — ${escapeHtml(x.code || "")} ${escapeHtml(x.product || "")}</div>`;
  const { wrap, close } = erpDialog(`
    <h3>⛔ Поточна задача не се трие</h3>
    <p class="hint" style="margin:-4px 0 8px">
      <b>${escapeHtml(t.code || "")} ${escapeHtml(t.product || "")}</b> · ${escapeHtml(t.operation || "")} · ${escapeHtml(t.workshop || "")}
      ${nos.length ? `<br>Заявка № ${escapeHtml(nos.join(", "))}` : ""}</p>
    <p class="hint">Тази задача е брънка от веригата на заявката. Изтриването ѝ:</p>
    <ul class="hint" style="margin:0 0 8px 18px">
      <li>оставя <b>следващата операция да чака вечно</b> (чете „произведени 0" от липсващата);</li>
      <li>кара <b>сглобяването да спре да чака</b> тази част (мисли я за налична);</li>
      <li>оставя движенията ѝ в склада — при повторно пускане бройките влизат <b>втори път</b>.</li>
    </ul>
    ${(d.next.length || d.gates.length) ? `<h4 class="erp-group-head">Зависят от нея (${d.next.length + d.gates.length})</h4>
      <div class="erp-lp-list" style="max-height:24vh;overflow:auto">${d.next.map(line).join("")}${d.gates.map(line).join("")}</div>` : ""}
    <h4 class="erp-group-head">Правилните два изхода</h4>
    <p class="hint" style="margin:0 0 8px">
      <b>1. Спиране на цялата заявка</b> — ЕРП → Заявки → „↩ Изтегли от производство". Маха всички задачи наведнъж и освобождава резервираната наличност; готовото (заприходеното) остава в склада, анулира се само недовършената работа.<br>
      <b>2. Само да се махне от екрана</b> — „🗄 Закрий" отдолу. Отива в 🗄 Архив производство, веригата остава цяла, връща се по всяко време.</p>
    <div class="erp-dialog-actions">
      <button class="btn" id="ftc-x">Отказ</button>
      <button class="btn btn-primary" id="ftc-close">🗄 Закрий задачата</button>
    </div>`);
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-wide");
  wrap.querySelector("#ftc-x").addEventListener("click", close);
  wrap.querySelector("#ftc-close").addEventListener("click", async () => {
    if (!confirm(`Да закрия ли задачата?\n\nОтива в 🗄 Архив производство. Нищо не се трие — отчетите, движенията и веригата остават. Може да я върнеш от „🧹 Стари задачи → Виж закритите".`)) return;
    t.closed = true; t.closedAt = new Date().toISOString();
    await tSaveTask(t);
    close(); renderTasks();
    if (PROD_MODE) renderProdWsBar();
  });
}

function taskStatus(t) {
  if (t && t.closed) return "done";   // ръчно закрита (🧹 Стари задачи) — отива в архива
  const qty = Number(t.qty) || 0, prod = Number(t.produced) || 0;
  if (qty > 0 && prod >= qty) return "done";
  if (prod > 0) return "progress";
  return "todo";
}
/* ЖИВА ли е задачата (още се работи по нея).
   ВАЖНО: колоната „done" от базата НЕ влиза в обекта на задачата (той се
   гради от data), затова проверки от типа „!t.done" пропускаха ВСИЧКО —
   включително отдавна произведените. Оттук нататък се пита само това. */
function taskIsOpen(t) { return taskStatus(t) !== "done"; }

/* ---------- Отваряне / изгледи ---------- */
async function openTasks() {
  if (typeof sb === "undefined" || !sb) { alert("Първо влез в приложението."); return; }
  const wasHidden = document.getElementById("tasks-modal").hidden;
  if (wasHidden) WS_PICKED = false;   // ново влизане → първо екранът с цеховете
  document.getElementById("tasks-modal").hidden = false;
  showSub("tasks");
  if (!tasksLoaded) {
    // Четирите зареждания са независими → ПАРАЛЕЛНО (преди се чакаха едно
    // друго и отварянето на Цехове се бавеше).
    await Promise.all([tLoadWorkers(), tLoadRoles(), tLoadTasks(), mLoad()]);
    tasksLoaded = true; subscribeTasks(); subscribeMessages();
  }
  // Чертежите на бързите изделия се опресняват при ВСЯКО отваряне (иначе
  // изделие, създадено след първото отваряне, оставаше без 📄 до презареждане).
  tLoadQuickDrawings().then(() => {
    const tv = document.getElementById("tasks-view");
    if (tv && !tv.hidden) renderTasks();
  }).catch(() => {});
  msgNotifyState = snapshotNotify();
  requestNotifyPermission();
  applyTasksAccess();
  renderWorkshopSelect();
  renderWorkerFilter();
  mUpdateBadge();
  renderTasks();
  // 🎨 Авто-боя: избутай натрупаното в Бояджийно (фонoво, после пре-рисува).
  if (typeof erpAutoPaint === "function") {
    erpAutoPaint().then(n => { if (n && !document.getElementById("tasks-modal").hidden) renderTasks(); }).catch(() => {});
  }
  // 🎨 „Склад Боя“ (прахово по снимка) → разнеси неприложените отчети към Бояджийно.
  if (typeof reconcilePaintJournal === "function") { reconcilePaintJournal().catch(() => {}); }
  // 🪚 Еднократно: заблудени „лентоотрезни“ задачи → РАЗКРОЙ ТРЪБИ (само админ).
  lentoMigrate().catch(() => {});
  // Зареждаме наличностите на материалите за индикатора „чака материал" (без да
  // бавим таблицата) и пре-рисуваме, щом дойдат.
  if (typeof erpEnsureLoaded === "function") {
    erpEnsureLoaded().then(() => { if (typeof erpRefreshMatStock === "function") return erpRefreshMatStock(); })
      .then(() => { if (!document.getElementById("tasks-modal").hidden) renderTasks(); })
      .catch(() => {});
  }
}

/* ---------- 🏭 ПРОИЗВОДСТВО (админски изглед) ----------
   СЪЩИТЕ данни, същите бутони и същите действия като „Цехове" — само
   подредени за офиса: цеховете са бутони, редовете са стегнати, всичко
   се побира на екран. Затова всяка корекция минава през същата логика
   (отчитане, брак, преместване, вериги, склад) — няма втора истина. */
let PROD_MODE = false;
let PROD_FREE_FIRST = true;       // неразпределените най-горе
/* Филтър по ОПЕРАЦИЯ през всички цехове. Рецептите пращат една и съща
   операция (напр. „набиване на гайка") в различни цехове; така се вижда
   цялата ѝ картина наведнъж и се събира на едно място. */
let PROD_OP = "";
function opNorm(s) { return String(s || "").trim().toLowerCase().replace(/\s+/g, " "); }

/* ---------- Семейства цехове (само в Планиране) ----------
   Рецептите пращат заваряването в няколко цеха („Заваръчно", „Заваряване",
   „Заваръчно роботи"…). В Планирането те са ЕДНО общо ЗАВАРЯВАНЕ — както
   служителят го вижда в Цехове. Стойността на филтъра е „__fam:зав". */
const WS_FAMILIES = [
  { key: "__fam:зав", label: "ЗАВАРЯВАНЕ", re: /^зав/ },
];
function wsNorm(s) { return String(s || "").trim().toLowerCase().replace(/\s+/g, " "); }
function wsFamilyOf(name) { const n = wsNorm(name); const f = WS_FAMILIES.find(x => x.re.test(n)); return f ? f.key : ""; }
function wsFamilyLabel(key) { const f = WS_FAMILIES.find(x => x.key === key); return f ? f.label : key; }
function wsIsFamily(sel) { return String(sel || "").startsWith("__fam:"); }
// Реалните цехове зад избора (за списъците със служители).
function wsMembers(sel) {
  if (!wsIsFamily(sel)) return [sel];
  return [...new Set([...workshopList(), ...(TASKS || []).map(t => t.workshop || "")])].filter(w => w && wsFamilyOf(w) === sel);
}
// Влиза ли задачата в избрания цех/семейство.
function wsInScope(taskWs, sel) {
  if (!sel || sel === "__all") return true;
  if (wsIsFamily(sel)) return wsFamilyOf(taskWs) === sel;
  return taskWs === sel;
}
// Служителите на избраното (цех, семейство или всички).
let WS_WORKERS_MEMO = {};   // нулира се в renderTasks
function wsWorkersOf(sel) {
  const k = String(sel || "__all");
  if (WS_WORKERS_MEMO[k]) return WS_WORKERS_MEMO[k];
  let out;
  if (!sel || sel === "__all") out = [...new Set(Object.values(WORKERS).flat())];
  else if (sel === "__mine") out = [...new Set(myWorkshops().flatMap(w => WORKERS[w] || []))];
  else out = [...new Set(wsMembers(sel).flatMap(w => WORKERS[w] || []))];
  return (WS_WORKERS_MEMO[k] = out);
}
let WORKER_CAP = { def: 8, byWorker: {} };   // часове/ден за планиране

async function openProduction() {
  PROD_MODE = true;
  await openTasks();
  try { await loadWorkerCap(); } catch (e) {}
  const box = document.querySelector("#tasks-modal .tasks-box");
  if (box) box.classList.add("prod-mode");
  const h = document.querySelector("#tasks-modal .tasks-head h2");
  if (h) h.textContent = "📊 Планиране на производство — раздаване на задачите по служители";
  renderProdWsBar();
  prodSplitLegacySeries();   // старите ОБЩИ серии (отпреди 29.08.2026) → по заявки
}

/* ✂ Разделя старите ОБЩИ серии (еднакви детайли от НЯКОЛКО заявки в един ред,
   пуснати преди правилото „една задача = една заявка" от 29.08.2026) — всяка
   заявка получава собствена задача, за да се раздават поотделно на хората.
   Пуска се фоново при отваряне на Планирането; щом не останат общи серии,
   не прави нищо (проверката е върху вече заредените задачи — без заявка към
   базата на всяко отваряне). */
async function prodSplitLegacySeries() {
  if (typeof erpFlowSplitSharedSeries !== "function") return;
  const has = (TASKS || []).some(t => t.source && t.source.kind === "series"
    && !String(t.source.seriesKey || "").includes("¦арх:")
    && (t.source.orders || []).filter(o => (Number(o && o.qty) || 0) > 0).length >= 2);
  if (!has) return;
  try {
    const res = await erpFlowSplitSharedSeries();
    if (res && res.error) { console.error("split series", res.error); return; }
    if (!res || !res.series) return;
    await tLoadTasks();
    if (PROD_MODE && !document.getElementById("tasks-modal").hidden) renderTasks();
    alert(`✂ Старите общи серии са разделени по заявки: ${res.series} серии → ${res.split} задачи.\nВсяка заявка вече има собствени редове в цеховете — раздават се поотделно.`);
  } catch (e) { console.error("split series", e); }
}
// Изключва админския режим (при връщане към обикновените Цехове).
function prodModeOff() {
  PROD_MODE = false;
  PROD_OP = "";
  const asgTh = document.querySelector('.tasks-table thead th[data-sort="assignee"]');
  if (asgTh) asgTh.textContent = "Отговорник";
  const box = document.querySelector("#tasks-modal .tasks-box");
  if (box) box.classList.remove("prod-mode");
  const h = document.querySelector("#tasks-modal .tasks-head h2");
  if (h) h.textContent = "🏭 Производство по цехове";
  const bar = document.getElementById("prod-ws-bar"); if (bar) bar.remove();
}

// Брой служители в текущия цех — до бутона „👤 Служители".
function updateWorkersCount() {
  const el = document.getElementById("workers-count");
  if (!el) return;
  if (!PROD_MODE) { el.textContent = ""; return; }   // само в Планиране
  const ws = currentWorkshop();
  const n = wsWorkersOf(ws).length;
  el.textContent = n ? ` (${n})` : "";
}

/* Опис на живите операции през ВСИЧКИ цехове: колко задачи има всяка и в
   кои цехове е разпръсната. Имената се сравняват без разлика в главни букви
   и интервали (същата операция често е изписана по няколко начина). */
function prodOpIndex() {
  const by = {};
  (TASKS || []).forEach(t => {
    if (!taskIsOpen(t)) return;
    if (t.source && t.source.kind === "extra") return;
    const key = opNorm(t.operation);
    if (!key) return;
    const e = by[key] || (by[key] = { key, label: String(t.operation || "").trim(), n: 0, ws: {} });
    e.n++;
    e.ws[t.workshop || ""] = (e.ws[t.workshop || ""] || 0) + 1;
  });
  return Object.values(by).map(e => {
    e.shops = Object.keys(e.ws).map(w => ({ ws: w, n: e.ws[w] })).sort((a, b) => b.n - a.n);
    return e;
  }).sort((a, b) => (b.shops.length - a.shops.length) || a.label.localeCompare(b.label, "bg"));
}

// Лентата с цеховете като бутони + брой активни задачи във всеки.
function renderProdWsBar() {
  if (!PROD_MODE) return;
  // В планирането колоната е за раздаване на задачите → „Възложи на".
  const asgTh = document.querySelector('.tasks-table thead th[data-sort="assignee"]');
  if (asgTh) asgTh.textContent = "Възложи на";
  updateWorkersCount();
  const host = document.querySelector("#tasks-modal .tasks-controls");
  if (!host) return;
  let bar = document.getElementById("prod-ws-bar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "prod-ws-bar";
    bar.className = "prod-ws-bar";
    host.parentNode.insertBefore(bar, host);
  }
  const sel = document.getElementById("task-workshop");
  const cur = sel ? sel.value : "__all";
  const cnt = {};
  (TASKS || []).forEach(t => { if (taskIsOpen(t)) { const k = wsFamilyOf(t.workshop) || t.workshop; cnt[k] = (cnt[k] || 0) + 1; } });
  const btn = (val, label, n) =>
    `<button type="button" class="prod-ws${cur === val ? " active" : ""}" data-ws="${escapeAttr(val)}">${escapeHtml(label)}${n ? ` <span class="prod-ws-n">${n}</span>` : ""}</button>`;
  // Заваряванията са ЕДИН чип (семейство) — както е в Цехове.
  const chips = [];
  const famDone = {};
  workshopList().forEach(w => {
    const f = wsFamilyOf(w);
    if (f) { if (!famDone[f]) { famDone[f] = 1; chips.push({ val: f, label: wsFamilyLabel(f) }); } }
    else chips.push({ val: w, label: w });
  });
  WS_FAMILIES.forEach(f => { if (!famDone[f.key] && cnt[f.key]) chips.push({ val: f.key, label: f.label }); });
  // Операциите през ВСИЧКИ цехове (една и съща операция често е разпръсната).
  const ops = prodOpIndex();
  const opSel = `<label class="prod-op-lbl">⚙ Операция
      <select id="prod-op" title="Показва тази операция във ВСИЧКИ цехове — така се вижда цялата ѝ картина наведнъж">
        <option value="">— всички операции —</option>
        ${ops.map(o => `<option value="${escapeAttr(o.key)}"${PROD_OP === o.key ? " selected" : ""}>${escapeHtml(o.label)} (${o.n})${o.shops.length > 1 ? ` · ${o.shops.length} цеха` : ""}</option>`).join("")}
      </select></label>`;
  const curOp = PROD_OP ? ops.find(o => o.key === PROD_OP) : null;
  const opInfo = curOp ? `<div class="prod-op-info">
      <b>${escapeHtml(curOp.label)}</b> — ${curOp.n} задачи в ${curOp.shops.length} ${curOp.shops.length === 1 ? "цех" : "цеха"}:
      ${curOp.shops.map(s => `<button type="button" class="prod-op-ws${cur === s.ws ? " active" : ""}" data-ows="${escapeAttr(s.ws)}" title="Само този цех">${escapeHtml(s.ws || "— без цех —")} <b>${s.n}</b></button>`).join("")}
      ${cur !== "__all" ? `<button type="button" class="prod-op-ws" data-ows="__all">↺ всички цехове</button>` : ""}
      <span class="prod-op-tip">Маркирай редовете и ги събери с „🔀 Прехвърли в цех".</span>
    </div>` : "";
  bar.innerHTML = chips.map(c => btn(c.val, c.label, cnt[c.val] || 0)).join("") + opSel + opInfo;
  renderProdLoadBar();
  const opEl = bar.querySelector("#prod-op");
  if (opEl) opEl.addEventListener("change", () => {
    PROD_OP = opEl.value;
    // Операцията се гледа през всички цехове — иначе филтърът се самоограничава.
    if (PROD_OP) { const s = document.getElementById("task-workshop"); if (s) s.value = "__all"; }
    selectedTasks.clear();
    renderWorkerFilter();
    renderTasks();
    renderProdWsBar();
  });
  bar.querySelectorAll("[data-ows]").forEach(b => b.addEventListener("click", () => {
    const s = document.getElementById("task-workshop");
    if (s) s.value = b.dataset.ows;
    selectedTasks.clear();
    renderWorkerFilter();
    renderTasks();
    renderProdWsBar();
  }));
  bar.querySelectorAll(".prod-ws").forEach(b => b.addEventListener("click", () => {
    const s = document.getElementById("task-workshop");
    if (s) { s.value = b.dataset.ws; }
    selectedTasks.clear();
    renderWorkerFilter();
    renderTasks();
    renderProdWsBar();
  }));
}

/* Дневен капацитет (часове/ден) по служител — за да се вижда „N дни работа".
   Пази се в app_config → worker_capacity. По подразбиране 8 ч/ден. */
async function loadWorkerCap() {
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "worker_capacity").maybeSingle();
    const d = (data && data.data) || {};
    WORKER_CAP = { def: Number(d.def) > 0 ? Number(d.def) : 8, byWorker: d.byWorker || {} };
  } catch (e) {}
}
function capOf(worker) {
  const v = Number((WORKER_CAP.byWorker || {})[worker]);
  return v > 0 ? v : (Number(WORKER_CAP.def) > 0 ? Number(WORKER_CAP.def) : 8);
}
async function workerCapDialog() {
  const ws = currentWorkshop();
  const names = wsWorkersOf(ws);
  const { wrap, close } = erpDialog(`
    <h3>⚙ Дневен капацитет (часове/ден)</h3>
    <p class="hint" style="margin:-4px 0 8px">Спрямо него се смята „~N дни работа" на всеки служител. Празно = по подразбиране.</p>
    <label class="erp-inline">По подразбиране за всички <input type="number" id="wc-def" min="1" step="0.5" value="${WORKER_CAP.def}" style="width:80px" /> ч/ден</label>
    <div class="erp-lp-list" style="max-height:46vh;overflow:auto;margin-top:8px">
      ${names.map(n => `<label class="erp-inline" style="display:flex;justify-content:space-between;gap:8px;padding:3px 0">
        <span>${escapeHtml(n)}</span>
        <input type="number" class="wc-w" data-w="${escapeAttr(n)}" min="0" step="0.5" value="${escapeAttr(String((WORKER_CAP.byWorker || {})[n] || ""))}" placeholder="${WORKER_CAP.def}" style="width:80px" /></label>`).join("") || '<p class="erp-muted">Няма служители в този цех.</p>'}
    </div>
    <div class="erp-dialog-actions"><button class="btn" id="wc-cancel">Отказ</button><button class="btn btn-primary" id="wc-save">Запази</button></div>`);
  wrap.querySelector("#wc-cancel").addEventListener("click", close);
  wrap.querySelector("#wc-save").addEventListener("click", async () => {
    const def = Number(wrap.querySelector("#wc-def").value) || 8;
    const by = { ...(WORKER_CAP.byWorker || {}) };
    wrap.querySelectorAll(".wc-w").forEach(i => {
      const v = Number(i.value);
      if (v > 0) by[i.dataset.w] = v; else delete by[i.dataset.w];
    });
    WORKER_CAP = { def, byWorker: by };
    try { await sb.from("app_config").upsert({ id: "worker_capacity", data: WORKER_CAP, updated_at: new Date().toISOString() }); } catch (e) {}
    close(); renderProdLoadBar();
  });
}

/* ⚙ Сливане: ИНФОРМАЦИОНЕН прозорец. От 29.08.2026 правилото е фиксирано —
   задачите се сливат само в рамките на ЕДНА заявка; две заявки никога не
   делят серия (виж erpFlowApply). Старата настройка series_off не се чете. */
async function seriesMergeDialog() {
  const { wrap, close } = erpDialog(`
    <h3>⚙ Сливане на задачите</h3>
    <p class="hint" style="margin:-4px 0 8px">Правилото е едно и също за всички цехове:<br><br>
      • Еднаквите детайли от <b>няколко механизма на ЕДНА заявка</b> се обединяват в един ред — операторът вижда една бройка и една настройка.<br>
      • Две <b>различни заявки никога</b> не делят задача, дори за идентични детайли — всяка заявка има собствени редове в цеховете.</p>
    <p class="hint">Така всяка задача има точно един собственик: отчитането, Мастер отчитането, отмяната и изтеглянето не преплитат заявки. Стари ОБЩИ серии (отпреди правилото) се разделят автоматично по заявки при отваряне на „Планиране на производство".</p>
    <div class="erp-dialog-actions"><button class="btn btn-primary" id="sm-cancel">Разбрах</button></div>`);
  wrap.querySelector("#sm-cancel").addEventListener("click", close);
}

/* Планът за смяната за САМИЯ служител — БЕЗ да сменяме изгледа му:
   само бутон в лентата горе, който отваря списъка. Редът е същият,
   зададен от офиса в „Планиране на производство". */
/* За кой ден има ЗАПИСАН план от офиса: днес, иначе утре, иначе няма. */
function myPlanDay() {
  const me = MY_WORKER || "";
  if (!me) return "";
  const has = d => (TASKS || []).some(t => taskIsOpen(t) && t.plan && t.plan.worker === me && t.plan.day === d);
  const today = todayStr();
  if (has(today)) return today;
  const tom = shiftDayISO(1);
  if (has(tom)) return tom;
  return "";
}
/* Задачите за прозореца. С ден → планираните за него, в реда на офиса.
   БЕЗ ден (офисът още не е записал план) → всичките му възложени задачи по
   срок, за да не остава служителят без списък. */
function myShiftPlanTasks(day) {
  const me = MY_WORKER || "";
  if (!me) return [];
  if (day) {
    return (TASKS || []).filter(t => taskIsOpen(t) && t.plan && t.plan.worker === me && t.plan.day === day)
      .sort((a, b) => (Number(a.plan.seq) || 0) - (Number(b.plan.seq) || 0));
  }
  return (TASKS || []).filter(t => taskIsOpen(t) && taskAssignees(t).includes(me))
    .sort((a, b) => String(a.due || "9999").localeCompare(String(b.due || "9999")));
}
function renderMyShiftPlan() {
  const btn = document.getElementById("tasks-myplan");
  if (!btn) return;
  const me = MY_WORKER || "";
  const day = myPlanDay();
  const list = me ? myShiftPlanTasks(day) : [];
  btn.hidden = !me || !list.length;
  if (btn.hidden) return;
  const dTxt = d => (typeof erpDMY === "function" ? erpDMY(d) : d);
  btn.textContent = day
    ? (day === todayStr() ? `📅 План за смяната (${list.length})` : `📅 План за ${dTxt(day)} (${list.length})`)
    : `📅 Моите задачи (${list.length})`;
  btn.title = day
    ? "Планът за смяната, зададен от офиса"
    : "Офисът още не е записал ред за днес — това са всичките ти задачи, подредени по срок";
}
function myShiftPlanDialog() {
  const day = myPlanDay();
  const list = myShiftPlanTasks(day);
  const today = day || todayStr();
  if (!list.length) { alert("Нямаш възложени задачи в момента."); return; }
  const rows = list.map((t, i) => {
    const rem = Math.max(0, (Number(t.qty) || 0) - (Number(t.produced) || 0));
    const nos = taskOrderNos(t);
    const cl = t.client || [...new Set(taskSeriesOrders(t).map(o => (o.client || "").trim()).filter(Boolean))].join(", ");
    return `<div class="msp-row"><span class="msp-n">${i + 1}</span>
      <span class="msp-b"><b>${escapeHtml(t.code || "")}</b> ${escapeHtml(t.product || "")}
      <small>${cl ? "👤 " + escapeHtml(cl) + " · " : ""}${nos.length ? "📋 № " + escapeHtml(nos.join(", ")) + " · " : ""}${escapeHtml(t.operation || "")} · остават <b>${matQtyFmt(rem)}</b> бр.${t.due ? " · срок " + (typeof erpDMY === "function" ? erpDMY(t.due) : t.due) : ""}</small></span></div>`;
  }).join("");
  const { wrap, close } = erpDialog(`
    <h3>${day ? "📅 План за смяната" : "📅 Моите задачи"} — ${escapeHtml(MY_WORKER || "")} · ${typeof erpDMY === "function" ? erpDMY(today) : today}</h3>
    <p class="hint" style="margin:-4px 0 8px">${day
      ? "Работи по този ред. Отчитането е както обикновено — от таблицата със задачите."
      : "Офисът още не е записал ред за деня — това са всичките ти задачи, подредени по срок. Отчитането е както обикновено, от таблицата."}</p>
    <div class="erp-lp-list" style="max-height:60vh;overflow:auto">${rows}</div>
    <div class="erp-dialog-actions"><button class="btn btn-primary" id="msp-close">Затвори</button></div>`);
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-wide");
  wrap.querySelector("#msp-close").addEventListener("click", close);
}

/* 📅 ПЛАН ЗА СМЯНАТА — подреждане на задачите на един служител за днес/утре.
   Редът се пази В ЗАДАЧАТА (t.plan = {worker, day, seq}), затова се вижда и
   в Цехове, и в разпечатката за бригадира. Тук само подреждаме — отчита цехът. */
function shiftDayISO(offset) {
  const d = new Date(); d.setDate(d.getDate() + (offset || 0));
  return d.toISOString().slice(0, 10);
}
function shiftPlanDialog(preWorker) {
  const ws = currentWorkshop();
  const names = wsWorkersOf(ws);
  if (!names.length) { alert("В този цех още няма служители — добави ги от бутона Служители."); return; }
  let worker = preWorker || names[0];
  let day = shiftDayISO(0);
  const { wrap, close } = erpDialog(`
    <h3>📅 План за смяната</h3>
    <div class="erp-toolbar" style="margin-bottom:6px">
      <label class="erp-inline">Служител <select id="sp-worker">${names.map(n => `<option${n === worker ? " selected" : ""}>${escapeHtml(n)}</option>`).join("")}</select></label>
      <label class="erp-inline">Ден <select id="sp-day">
        <option value="${shiftDayISO(0)}">Днес · ${typeof erpDMY === "function" ? erpDMY(shiftDayISO(0)) : shiftDayISO(0)}</option>
        <option value="${shiftDayISO(1)}">Утре · ${typeof erpDMY === "function" ? erpDMY(shiftDayISO(1)) : shiftDayISO(1)}</option>
        <option value="${shiftDayISO(2)}">Вдругиден · ${typeof erpDMY === "function" ? erpDMY(shiftDayISO(2)) : shiftDayISO(2)}</option>
      </select></label>
      <span class="spacer" style="flex:1"></span>
      <span class="erp-muted" id="sp-sum"></span>
    </div>
    <p class="hint" style="margin:0 0 8px">Подреди с ВЛАЧЕНЕ (или с ▲▼) реда, в който да се работи. „➖" маха задачата от плана за деня (остава възложена). Записаният ред се вижда и в Цехове, и в разпечатката за бригадира.</p>
    <div id="sp-list" class="erp-lp-list" style="max-height:64vh;overflow:auto"></div>
    <div class="erp-dialog-actions">
      <button class="btn" id="sp-close">Затвори</button>
      <button class="btn" id="sp-print">🖨 Разпечатай за бригадира</button>
      <button class="btn btn-primary" id="sp-save">💾 Запази реда</button>
    </div>`);
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-xwide");
  let order = [];      // id-та в избрания ред
  const capH = () => capOf(worker);
  const secOfTask = t => {
    const rem = Math.max(0, (Number(t.qty) || 0) - (Number(t.produced) || 0));
    const times = (typeof ERP !== "undefined" && ERP.prodTimes && ERP.prodTimes.byCode) || null;
    if (!rem || !times) return 0;
    const c = times[String(t.code || "").trim()];
    const op = c && c.ops && c.ops[String(t.operation || "—")];
    return (op && op.per > 0) ? rem * op.per : 0;
  };
  const build = () => {
    const mine = (TASKS || []).filter(t => taskIsOpen(t) && wsInScope(t.workshop, ws) && taskAssignees(t).includes(worker));
    // Първо вече планираните за деня (по seq), после останалите (по срок).
    const planned = mine.filter(t => t.plan && t.plan.day === day && t.plan.worker === worker)
      .sort((a, b) => (Number(a.plan.seq) || 0) - (Number(b.plan.seq) || 0));
    const rest = mine.filter(t => !(t.plan && t.plan.day === day && t.plan.worker === worker))
      .sort((a, b) => String(a.due || "9999").localeCompare(String(b.due || "9999")));
    order = [...planned.map(t => t.id), ...rest.map(t => t.id)];
    draw();
  };
  const draw = () => {
    const list = wrap.querySelector("#sp-list");
    let acc = 0;
    const rows = order.map((id, i) => {
      const t = (TASKS || []).find(x => String(x.id) === String(id)); if (!t) return "";
      const rem = Math.max(0, (Number(t.qty) || 0) - (Number(t.produced) || 0));
      const sec = secOfTask(t); acc += sec;
      const over = acc / 3600 > capH();
      const inPlan = t.plan && t.plan.day === day && t.plan.worker === worker;
      return `<div class="sp-row${over ? " sp-over" : ""}${inPlan ? " sp-in" : ""}" data-id="${id}" draggable="true" title="Влачи, за да преместиш">
        <span class="sp-grip" title="Влачи">⠿</span>
        <span class="sp-n">${i + 1}</span>
        <span class="sp-main"><b>${escapeHtml(t.code || "")}</b> ${escapeHtml(t.product || "")}
          <small>${(function () {
            const nos = taskOrderNos(t);
            const cl = t.client || [...new Set(taskSeriesOrders(t).map(o => (o.client || "").trim()).filter(Boolean))].join(", ");
            return `${cl ? "👤 " + escapeHtml(cl) + " · " : ""}${nos.length ? "📋 № " + escapeHtml(nos.join(", ")) + " · " : ""}`;
          })()}${escapeHtml(t.operation || t.workshop || "")} · остават <b>${matQtyFmt(rem)}</b> бр.${t.due ? " · срок " + (typeof erpDMY === "function" ? erpDMY(t.due) : t.due) : ""}${sec ? " · ~" + (Math.round(sec / 360) / 10) + " ч" : ""}</small></span>
        <span class="sp-acts">
          <button class="btn btn-small" draggable="false" data-up="${id}" title="Нагоре">▲</button>
          <button class="btn btn-small" draggable="false" data-down="${id}" title="Надолу">▼</button>
          <button class="btn btn-small" draggable="false" data-drop="${id}" title="Махни от плана за деня">➖</button>
        </span></div>`;
    }).join("") || `<p class="erp-muted">Този служител няма възложени задачи в цеха. Възложи му от таблицата („Възложи на") и се върни тук.</p>`;
    list.innerHTML = rows;
    const sum = wrap.querySelector("#sp-sum");
    if (sum) sum.textContent = `общо ~${Math.round(acc / 360) / 10} ч · капацитет ${capH()} ч/ден`;
    // ВАЖНО: id-тата на задачите са UUID (текст) — сравняваме като низове.
    // (С Number(...) ставаха NaN и нито стрелките, нито влаченето работеха.)
    const idx = id => order.findIndex(x => String(x) === String(id));
    list.querySelectorAll("[data-up]").forEach(b => b.addEventListener("click", e => {
      e.preventDefault(); e.stopPropagation();
      const i = idx(b.dataset.up); if (i > 0) { [order[i - 1], order[i]] = [order[i], order[i - 1]]; draw(); }
    }));
    list.querySelectorAll("[data-down]").forEach(b => b.addEventListener("click", e => {
      e.preventDefault(); e.stopPropagation();
      const i = idx(b.dataset.down); if (i >= 0 && i < order.length - 1) { [order[i + 1], order[i]] = [order[i], order[i + 1]]; draw(); }
    }));
    list.querySelectorAll("[data-drop]").forEach(b => b.addEventListener("click", e => {
      e.preventDefault(); e.stopPropagation();
      order = order.filter(x => String(x) !== String(b.dataset.drop)); draw();
    }));
    // Влачене на реда: пуснатият застава ПРЕД реда, върху който го пускаш.
    let dragId = null;
    list.querySelectorAll(".sp-row").forEach(row => {
      row.addEventListener("dragstart", e => {
        // Клик върху бутон (▲▼ / ➖) НЕ започва влачене.
        if (e.target.closest("button")) { e.preventDefault(); return; }
        dragId = String(row.dataset.id); e.dataTransfer.effectAllowed = "move";
        try { e.dataTransfer.setData("text/plain", dragId); } catch (err) {}
        row.classList.add("sp-dragging");
      });
      row.addEventListener("dragend", () => { row.classList.remove("sp-dragging"); list.querySelectorAll(".sp-row").forEach(r => r.classList.remove("sp-drop")); });
      row.addEventListener("dragover", e => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; row.classList.add("sp-drop"); });
      row.addEventListener("dragleave", () => row.classList.remove("sp-drop"));
      row.addEventListener("drop", e => {
        e.preventDefault();
        const target = String(row.dataset.id);
        const moved = dragId || (() => { try { return e.dataTransfer.getData("text/plain"); } catch (err) { return ""; } })();
        if (!moved || moved === target) return;
        order = order.filter(x => String(x) !== moved);
        const at = order.findIndex(x => String(x) === target);
        order.splice(at < 0 ? order.length : at, 0, moved);
        dragId = null; draw();
      });
    });
  };
  wrap.querySelector("#sp-worker").addEventListener("change", e => { worker = e.target.value; build(); });
  wrap.querySelector("#sp-day").addEventListener("change", e => { day = e.target.value; build(); });
  wrap.querySelector("#sp-close").addEventListener("click", close);
  wrap.querySelector("#sp-print").addEventListener("click", () => {
    // Печат само за ТОЗИ служител и ТОЗИ ден — по реда от списъка отляво,
    // включително още незаписаните размествания.
    printDayPlan(day, worker, order.slice());
  });
  wrap.querySelector("#sp-save").addEventListener("click", async () => {
    const btn = wrap.querySelector("#sp-save"); btn.disabled = true; btn.textContent = "Записва…";
    // Първо чистим стария план за този служител/ден, после пишем новия ред.
    for (const t of (TASKS || [])) {
      const had = t.plan && t.plan.day === day && t.plan.worker === worker;
      const idx = order.findIndex(x => String(x) === String(t.id));
      if (idx >= 0) { t.plan = { worker, day, seq: idx + 1 }; await tSaveTask(t); }
      else if (had) { delete t.plan; await tSaveTask(t); }
    }
    btn.disabled = false; btn.textContent = "💾 Запази реда";
    renderTasks();
    alert(`✓ Планът за ${worker} (${typeof erpDMY === "function" ? erpDMY(day) : day}) е записан — ${order.length} задачи.`);
  });
  build();
}

/* Дневен план за печат — лист за таблото в цеха: кой какво има за днес. */
function printDayPlan(dayISO, onlyWorker, seqIds) {
  if (typeof dayISO !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dayISO)) dayISO = "";   // пази от подаден event
  const ws = currentWorkshop();
  const all = (TASKS || []).filter(t => taskIsOpen(t) && wsInScope(t.workshop, ws));
  let rows = all, note = "";
  // Печат за ЕДИН служител (от прозореца „План за смяната"): само неговите
  // задачи, в реда от списъка — дори още незаписан.
  if (onlyWorker) {
    const ids = (seqIds || []).map(String);
    rows = all.filter(t => taskAssignees(t).includes(onlyWorker) && (!ids.length || ids.includes(String(t.id))));
    if (ids.length) rows.sort((a, b) => ids.indexOf(String(a.id)) - ids.indexOf(String(b.id)));
  } else if (dayISO) {
    // Ако има планиран ден — печатаме САМО планираното за него (по реда на плана).
    const planned = all.filter(t => t.plan && t.plan.day === dayISO);
    if (planned.length) rows = planned;
    else { rows = all; note = " (няма записан план за деня — показани са всички възложени задачи)"; }
  }
  const by = {};
  if (onlyWorker) by[onlyWorker] = rows.slice();
  else rows.forEach(t => {
    const asg = taskAssignees(t);
    (asg.length ? asg : ["— неразпределени —"]).forEach(w => (by[w] = by[w] || []).push(t));
  });
  const names = Object.keys(by).sort((a, b) => a.localeCompare(b, "bg"));
  const d = typeof erpDMY === "function" ? erpDMY(dayISO || todayStr()) : (dayISO || todayStr());
  const body = names.map(w => {
    // При печат за един служител редът вече е зададен (от списъка).
    const ids0 = (seqIds || []).map(String);
    const seqOf = t => (t.plan && t.plan.worker === w && (!dayISO || t.plan.day === dayISO)) ? (Number(t.plan.seq) || 0) : 9999;
    const list = (onlyWorker && ids0.length)
      ? by[w].slice()
      : by[w].slice().sort((x, y) => (seqOf(x) - seqOf(y)) || String(x.due || "9999").localeCompare(String(y.due || "9999")));
    const rowsH = list.map((t, i) => {
      const rem = Math.max(0, (Number(t.qty) || 0) - (Number(t.produced) || 0));
      const cl2 = t.client || [...new Set(taskSeriesOrders(t).map(o => (o.client || "").trim()).filter(Boolean))].join(", ") || "СЕРИЯ";
      const nos2 = taskOrderNos(t);
      return `<tr><td>${i + 1}</td><td>${escapeHtml(cl2)}${nos2.length ? `<br><small>№ ${escapeHtml(nos2.join(", "))}</small>` : ""}</td><td>${escapeHtml(t.code || "")}</td>
        <td>${escapeHtml(t.product || "")}</td><td>${escapeHtml(t.operation || t.workshop || "")}</td>
        <td class="r">${rem}</td><td>${t.due ? (typeof erpDMY === "function" ? erpDMY(t.due) : t.due) : "—"}</td><td style="width:90px"></td></tr>`;
    }).join("");
    return `<h3>${escapeHtml(w)} <span style="font-weight:400;font-size:13px;color:#555">— ${list.length} задачи</span></h3>
      <table><thead><tr><th>№</th><th>Клиент</th><th>Код</th><th>Продукт</th><th>Операция</th><th>Остават</th><th>Срок</th><th>Готово ✓</th></tr></thead><tbody>${rowsH}</tbody></table>`;
  }).join("") || "<p>Няма задачи за този цех.</p>";
  const html = `<!doctype html><html lang="bg"><head><meta charset="utf-8"><title>Дневен план ${d}</title>
    <style>body{font-family:Arial,sans-serif;margin:16px 22px;color:#111}
    h1{font-size:19px;margin:0 0 2px}h3{font-size:15px;margin:14px 0 4px;background:#eef2ff;padding:5px 8px;border-radius:6px}
    table{width:100%;border-collapse:collapse;margin-bottom:8px}th,td{border:1px solid #94a3b8;padding:4px 6px;font-size:12px;text-align:left}
    th{background:#f1f5f9}td.r{text-align:right}
    @page{size:A4 portrait;margin:10mm}@media print{.noprint{display:none}}</style></head><body>
    <div class="noprint" style="text-align:center;margin-bottom:8px"><button onclick="window.print()" style="padding:8px 18px;font-size:14px">🖨 Печат</button></div>
    <h1>${onlyWorker ? "План за смяната — " + escapeHtml(onlyWorker) : "Дневен план"} · ${escapeHtml(ws === "__all" ? "всички цехове" : (wsIsFamily(ws) ? wsFamilyLabel(ws) : ws))} · ${d}</h1>${note ? `<p style="color:#92400e;font-size:12px;margin:0 0 8px">${escapeHtml(note.trim())}</p>` : ""}${body}</body></html>`;
  const w = window.open("", "_blank");
  if (!w) { alert("Изскачащият прозорец е блокиран. Разреши popup за сайта."); return; }
  w.document.write(html); w.document.close(); w.focus();
}

/* 🧹 СТАРИ ЗАДАЧИ — тези, които стоят в цеховете, без да могат да свършат.
   Задача изчезва от активния списък САМО когато количеството е > 0 и
   произведеното е ≥ него. Затова тук излизат двата случая, в които това
   никога не се случва:
     • Количество 0 — няма какво да се произведе, но редът стои вечно.
     • Заявката им е ЗАВЪРШЕНА (доставена) — приключването на заявка сменя
       само статуса ѝ; задачите по цеховете НЕ се пипат (махат се само с
       „Изтегли от производство" или при триене на заявката).
     • Заявката им е ИЗТРИТА — старите изтривания не махаха задачите,
       и те останаха сираци (по Данко, 14.12.2026).
   Закриването е ОБРАТИМО: задачата отива в 🗄 Архив производство. Нищо не се
   трие — отчетите, движенията и вечният дневник остават непокътнати. */
/* Чистката е САМО за Данко и Григор (по Данко, 14.12.2026) — масово
   закриване на задачи не е за всеки офис-акаунт. */
function staleTasksAllowed() {
  const e = ((typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.email) || "").toLowerCase();
  return e === "dankog@gmail.com" || e === "grigor.baykov@dankosystems.com";
}
async function staleTasksDialog() {
  if (!staleTasksAllowed()) { alert("„🧹 Стари задачи“ е само за Данко и Григор."); return; }
  const { wrap, close } = erpDialog(`<h3>🧹 Стари задачи</h3><div id="st-body"><p class="erp-muted">Проверявам заявките…</p></div>
    <div class="erp-dialog-actions">
      <button class="btn" id="st-closed">🗄 Виж закритите</button>
      <span class="spacer" style="flex:1"></span>
      <button class="btn" id="st-x">Затвори</button>
      <button class="btn btn-primary" id="st-do">🗄 Закрий избраните</button>
    </div>`);
  const box = wrap.querySelector(".erp-dialog-box"); if (box) box.classList.add("erp-dialog-xwide");
  wrap.querySelector("#st-x").addEventListener("click", close);

  // Статусите на клиентските заявки (за да знаем кои са приключени).
  const ordMap = {};
  try {
    const { data } = await erpSelectAll("customer_orders", "id,data");
    (data || []).forEach(r => { ordMap[String(r.id)] = r.data || {}; });
  } catch (e) {}
  const ordDone = d => {
    if (!d) return false;
    if (String(d.status || "") === "завършена") return true;
    const lines = d.lines || [];
    const num = v => (typeof erpToNum === "function" ? erpToNum(v) : Number(v)) || 0;
    return lines.length > 0 && lines.every(l => (Number(l.delivered) || 0) >= num(l.qty) - 1e-9);
  };
  const reasonOf = t => {
    if ((Number(t.qty) || 0) <= 0) return "нулево количество";
    // Производството за склад (серии „склад:“) не е по заявка — не го съдим тук.
    const ids = taskSeriesOrders(t).map(o => String(o.id)).filter(id => id && !/^stock/i.test(id));
    if (!ids.length) return "";
    const known = ids.filter(id => ordMap[id]);
    // Заявката е ИЗТРИТА → задачите ѝ са сираци и стоят вечно (по Данко, 14.12.2026).
    if (!known.length) return "заявката е изтрита (няма я в Заявки)";
    if (known.every(id => ordDone(ordMap[id]))) {
      return known.length === ids.length
        ? "заявката е приключена (доставена)"
        : "заявките са приключени или изтрити";
    }
    return "";
  };

  let showClosed = false;
  const render = () => {
    const body = wrap.querySelector("#st-body");
    const list = showClosed
      ? (TASKS || []).filter(t => t.closed)
      : (TASKS || []).filter(t => taskIsOpen(t) && !(t.source && t.source.kind === "extra")).map(t => Object.assign({ _r: reasonOf(t) }, t)).filter(t => t._r);
    wrap.querySelector("#st-do").textContent = showClosed ? "↩ Върни избраните в цеха" : "🗄 Закрий избраните";
    wrap.querySelector("#st-closed").textContent = showClosed ? "← Назад към старите" : "🗄 Виж закритите";
    if (!list.length) {
      body.innerHTML = showClosed
        ? `<p class="erp-muted">Няма закрити задачи.</p>`
        : `<p class="erp-muted">✅ Няма стари задачи — всичко в цеховете е живо.</p>`;
      return;
    }
    const rows = list.map(t => {
      const t0 = (TASKS || []).find(x => String(x.id) === String(t.id)) || t;
      const qty = Number(t0.qty) || 0, prod = Number(t0.produced) || 0;
      const cl = t0.client || [...new Set(taskSeriesOrders(t0).map(o => (o.client || "").trim()).filter(Boolean))].join(", ") || "СЕРИЯ";
      const nos = taskOrderNos(t0);
      return `<tr>
        <td><input type="checkbox" class="st-c" data-id="${escapeAttr(String(t0.id))}" checked /></td>
        <td>${escapeHtml(t0.workshop || "")}</td>
        <td>${escapeHtml(cl)}${nos.length ? `<div class="erp-muted">№ ${escapeHtml(nos.join(", "))}</div>` : ""}</td>
        <td><b>${escapeHtml(t0.code || "")}</b> ${escapeHtml(t0.product || "")}</td>
        <td>${escapeHtml(t0.operation || "")}</td>
        <td class="num">${matQtyFmt(qty)}</td>
        <td class="num">${matQtyFmt(prod)}</td>
        <td class="num">${matQtyFmt(Math.max(0, qty - prod))}</td>
        <td>${escapeHtml(showClosed ? "закрита ръчно" : t._r)}</td></tr>`;
    }).join("");
    body.innerHTML = `<p class="hint" style="margin:-2px 0 8px">${showClosed
      ? `Закритите задачи стоят в 🗄 Архив производство. Върнатите пак излизат в цеха.`
      : `Задача слиза от списъка само когато <b>произведено ≥ количество</b>. Тези не могат да го стигнат. Закриването ги маха от цеховете и от планирането — <b>без да трие нищо</b> (отчети, движения и дневник остават).`}</p>
      <div style="max-height:56vh;overflow:auto"><table class="erp-table">
        <thead><tr><th><input type="checkbox" id="st-all" checked /></th><th>Цех</th><th>Клиент</th><th>Код / продукт</th><th>Операция</th><th class="num">Кол.</th><th class="num">Произв.</th><th class="num">Остатък</th><th>Причина</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
      <p class="erp-muted" style="margin:6px 0 0">Общо: <b>${list.length}</b></p>`;
    const all = body.querySelector("#st-all");
    if (all) all.addEventListener("change", () => body.querySelectorAll(".st-c").forEach(c => { c.checked = all.checked; }));
  };
  render();
  wrap.querySelector("#st-closed").addEventListener("click", () => { showClosed = !showClosed; render(); });
  wrap.querySelector("#st-do").addEventListener("click", async () => {
    const ids = [...wrap.querySelectorAll(".st-c")].filter(c => c.checked).map(c => c.dataset.id);
    if (!ids.length) { alert("Не си избрал нито една задача."); return; }
    const back = showClosed;
    if (!confirm(back
      ? `Да върна ли ${ids.length} задачи обратно в цеховете?`
      : `Да закрия ли ${ids.length} задачи?\n\nОтиват в 🗄 Архив производство и изчезват от цеховете и от планирането.\nНищо не се трие — отчетите и движенията остават. Може да ги върнеш по всяко време.`)) return;
    const btn = wrap.querySelector("#st-do"); btn.disabled = true; btn.textContent = "Записвам…";
    for (const id of ids) {
      const t = (TASKS || []).find(x => String(x.id) === String(id));
      if (!t) continue;
      if (back) { delete t.closed; delete t.closedAt; }
      else { t.closed = true; t.closedAt = new Date().toISOString(); }
      await tSaveTask(t);
    }
    btn.disabled = false;
    render();
    renderTasks();
    if (PROD_MODE) renderProdWsBar();
    alert(back ? `Върнати ${ids.length} задачи.` : `Закрити ${ids.length} задачи.`);
  });

  // ↩ Връщане на прехвърлянията по железните правила (ако има снимка и
  // още не е ползвана) — по един ред за всяко правило.
  (async () => {
    for (let i = 0; i < WS_HARD_MIGR.length; i++) {
      const rule = WS_HARD_MIGR[i];
      try {
        const { data } = await sb.from("app_config").select("data").eq("id", rule.id).maybeSingle();
        const b = data && data.data;
        if (!b || !(b.moved || []).length || b.restored) continue;
        const body = wrap.querySelector("#st-body");
        if (!body) continue;
        body.insertAdjacentHTML("afterend",
          `<p class="hint">🪚 На ${escapeHtml(String(b.saved || "").slice(0, 10))} ${b.moved.length} задачи „${escapeHtml(rule.label)}“ бяха прехвърлени в ${escapeHtml(rule.target)}. <button class="btn btn-small st-hard-undo" data-ri="${i}">↩ Върни ги в предишния им цех</button></p>`);
      } catch (e) {}
    }
    wrap.querySelectorAll(".st-hard-undo").forEach(btn => btn.addEventListener("click", () => {
      close();
      lentoRestore(WS_HARD_MIGR[Number(btn.dataset.ri)]);
    }));
  })();
}

/* ---------- 🪚 Железни правила за цеха на операцията (Данко, 14.12.2026) ----------
   „Рязане лентоотрезна“ → РАЗКРОЙ ТРЪБИ; „Заваряване точково“ → Заготовки.
   Правилото за НОВИТЕ задачи живее в erpEffectiveRoute (erp-operations.js,
   erpHardRoute). Тук се прехвърлят ВЕЧЕ създадените задачи: еднократна
   проверка при отваряне на Цеховете (само за админ). Масов запис → снимка
   в app_config (по правило) + „↩ Върни“ в „🧹 Стари задачи“. */
const WS_HARD_MIGR = [
  { id: "lento_ws_backup", label: "Рязане лентоотрезна", target: "РАЗКРОЙ ТРЪБИ", fallback: "Заготовки", test: s => /лент[а-я]*рез/i.test(s) },
  { id: "tochkovo_ws_backup", label: "Заваряване точково", target: "Заготовки", fallback: "Заваръчно", test: s => /завар/i.test(s) && /точков/i.test(s) },
];
function lentoMatch(t, rule) {
  return taskIsOpen(t)
    && rule.test(String(t.operation || ""))
    && String(t.workshop || "") !== rule.target;
}
let LENTO_ASKED = false;
async function lentoMigrate() {
  if (LENTO_ASKED || amWorker()) return;
  LENTO_ASKED = true;
  let movedAny = false;
  for (const rule of WS_HARD_MIGR) {
    const list = (TASKS || []).filter(t => lentoMatch(t, rule));
    if (!list.length) continue;
    // Ако Данко вече е ползвал „↩ Върни“ за това правило, не предлагаме пак.
    try {
      const { data } = await sb.from("app_config").select("data").eq("id", rule.id).maybeSingle();
      if (data && data.data && data.data.restored) continue;
    } catch (e) {}
    const wss = [...new Set(list.map(t => t.workshop || "—"))].join(", ");
    const lines = list.slice(0, 15).map(t => {
      const left = Math.max(0, (Number(t.qty) || 0) - (Number(t.produced) || 0));
      return ` • ${t.code || t.product || "?"} — ${left} бр. (${t.workshop || "—"})`;
    });
    if (!confirm(`🪚 ${list.length} задачи с операция „${rule.label}“ стоят в друг цех (${wss}), а мястото им е в ${rule.target}:\n\n${lines.join("\n")}${list.length > 15 ? `\n … и още ${list.length - 15}` : ""}\n\nДа ги прехвърля ли СЕГА в ${rule.target}?\n(Пази се снимка — връщат се от „🧹 Стари задачи“ → „↩ Върни“.)`)) continue;
    const backup = { saved: new Date().toISOString(), moved: list.map(t => ({ id: t.id, ws: t.workshop || "" })) };
    try {
      const { error } = await sb.from("app_config").upsert({ id: rule.id, data: backup, updated_at: backup.saved });
      if (error) throw error;
    } catch (e) { alert("Снимката за връщане не се записа (" + ((e && e.message) || e) + ") — НИЩО не е прехвърлено."); continue; }
    let ok = 0; const bad = [];
    for (const t of list) {
      const prev = t.workshop;
      t.workshop = rule.target;
      t.updatedAt = new Date().toISOString();
      const qty = Number(t.qty) || 0, prod = Number(t.produced) || 0;
      const done = !!t.closed || (qty > 0 && prod >= qty);
      const { error } = await sb.from("tasks").update({ data: t, done, updated_at: t.updatedAt }).eq("id", t.id);
      if (error) { t.workshop = prev; bad.push(t.code || t.product || String(t.id)); } else ok++;
    }
    movedAny = movedAny || ok > 0;
    alert(`✅ Прехвърлени ${ok} задачи в ${rule.target}.`
      + (bad.length ? `\n⚠ Неуспешни ${bad.length}: ${bad.join(", ")}` : "")
      + `\n\nАко нещо не е наред: „🧹 Стари задачи“ → „↩ Върни“.`);
  }
  if (movedAny) renderTasks();
}
async function lentoRestore(rule) {
  if (amWorker()) return;
  rule = rule || WS_HARD_MIGR[0];
  let b = null;
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", rule.id).maybeSingle();
    b = data && data.data;
  } catch (e) {}
  if (!b || !(b.moved || []).length || b.restored) { alert("Няма снимка за връщане."); return; }
  if (!confirm(`↩ Връщам ${b.moved.length} задачи „${rule.label}“ в предишния им цех (снимка от ${String(b.saved || "").slice(0, 10)}).\n\nНОВИТЕ задачи пак ще отиват в ${rule.target} — правилото остава.\nПродължавам ли?`)) return;
  let ok = 0, miss = 0;
  for (const m of b.moved) {
    const t = (TASKS || []).find(x => String(x.id) === String(m.id));
    if (!t) { miss++; continue; }
    t.workshop = m.ws || rule.fallback;
    await tSaveTask(t); ok++;
  }
  b.restored = new Date().toISOString();
  try { await sb.from("app_config").upsert({ id: rule.id, data: b, updated_at: b.restored }); } catch (e) {}
  alert(`↩ Върнати ${ok} задачи.` + (miss ? ` ${miss} не бяха намерени (вероятно закрити или изтрити).` : ""));
  renderTasks();
}

/* Натовареност по служител в текущия цех: колко задачи, колко бройки
   остават и колко ЧАСА е това по измерените времена (Продукти → ⏱).
   Това е същината на планирането — кой е претоварен и кой е свободен. */
function renderProdLoadBar() {
  if (!PROD_MODE) return;
  const host = document.getElementById("prod-ws-bar");
  if (!host) return;
  let bar = document.getElementById("prod-load-bar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "prod-load-bar";
    bar.className = "prod-load-bar";
    host.insertAdjacentElement("afterend", bar);
  }
  const ws = currentWorkshop();
  const rows = (TASKS || []).filter(t => taskIsOpen(t) && wsInScope(t.workshop, ws));
  const times = (typeof ERP !== "undefined" && ERP.prodTimes && ERP.prodTimes.byCode) || null;
  const secOf = t => {
    const rem = Math.max(0, (Number(t.qty) || 0) - (Number(t.produced) || 0));
    if (!rem || !times) return 0;
    const c = times[String(t.code || "").trim()];
    const op = c && c.ops && c.ops[String(t.operation || "—")];
    return (op && op.per > 0) ? rem * op.per : 0;
  };
  const per = {};
  let freeN = 0, freeQty = 0, freeSec = 0;
  rows.forEach(t => {
    const rem = Math.max(0, (Number(t.qty) || 0) - (Number(t.produced) || 0));
    const sec = secOf(t);
    const asg = taskAssignees(t);
    if (!asg.length) { freeN++; freeQty += rem; freeSec += sec; return; }
    asg.forEach(w => {
      const p = per[w] || (per[w] = { n: 0, qty: 0, sec: 0 });
      p.n++; p.qty += rem / asg.length; p.sec += sec / asg.length;
    });
  });
  const h = sec => sec > 0 ? " · ~" + (Math.round(sec / 360) / 10) + " ч" : "";
  const names = Object.keys(per).sort((a, b) => per[b].sec - per[a].sec || per[b].qty - per[a].qty);
  const chip = (label, p, cls, worker) => {
    const days = (worker && p.sec > 0) ? p.sec / 3600 / capOf(worker) : 0;
    const load = days > 3 ? " is-over" : (days > 1 ? " is-busy" : "");
    const dTxt = days > 0 ? ` · <b>~${Math.round(days * 10) / 10} дни</b>` : "";
    return `<button type="button" class="prod-load${cls || ""}${load}" data-lw="${escapeAttr(label === "— свободни —" ? "" : label)}" title="Клик: показва само задачите на ${escapeHtml(label)}${worker ? ` (капацитет ${capOf(worker)} ч/ден)` : ""}">${escapeHtml(label)} <b>${p.n}</b> зад. · ${matQtyFmt(Math.round(p.qty))} бр.${h(p.sec)}${dTxt}</button>`;
  };
  const selW = (document.getElementById("task-worker-filter") || {}).value || "";
  bar.innerHTML = `<span class="prod-load-lbl">👥 Натовареност:</span>`
    + (selW ? `<button type="button" class="btn btn-small btn-primary" id="prod-shift-sel">📅 Дневен план на ${escapeHtml(selW)}</button>` : "")
    + (freeN ? chip("— свободни —", { n: freeN, qty: freeQty, sec: freeSec }, " is-free") : "")
    + names.map(n => chip(n, per[n], "", n)).join("")
    + `<span class="spacer" style="flex:1"></span>`
    + `<button type="button" class="btn btn-small btn-primary" id="prod-shift" title="Подреди задачите на служител за днес/утре и разпечатай за бригадира">📅 План за смяната</button>`
    + `<button type="button" class="btn btn-small" id="prod-merge" title="В кои цехове поръчките да НЕ се сливат в обща серия">⚙ Сливане</button>`
    + `<button type="button" class="btn btn-small" id="prod-cap">⚙ Капацитет</button>`
    + (staleTasksAllowed() ? `<button type="button" class="btn btn-small" id="prod-stale" title="Задачи, които не могат да свършат: с нулево количество, от вече приключени (доставени) или от изтрити заявки">🧹 Стари задачи</button>` : "")
    + `<button type="button" class="btn btn-small" id="prod-print">🖨 Дневен план</button>`
    + (times ? "" : `<span class="erp-muted" style="font-size:11.5px">(часовете идват от Продукти → „⏱ Обнови времената")</span>`);
  const sb2 = bar.querySelector("#prod-shift"); if (sb2) sb2.addEventListener("click", () => shiftPlanDialog());
  const sb3 = bar.querySelector("#prod-shift-sel"); if (sb3) sb3.addEventListener("click", () => shiftPlanDialog(selW));
  const mb = bar.querySelector("#prod-merge"); if (mb) mb.addEventListener("click", seriesMergeDialog);
  const cb = bar.querySelector("#prod-cap"); if (cb) cb.addEventListener("click", workerCapDialog);
  const stb = bar.querySelector("#prod-stale"); if (stb) stb.addEventListener("click", staleTasksDialog);
  const pb2 = bar.querySelector("#prod-print"); if (pb2) pb2.addEventListener("click", () => printDayPlan());
  bar.querySelectorAll(".prod-load").forEach(b => b.addEventListener("dblclick", () => { if (b.dataset.lw) shiftPlanDialog(b.dataset.lw); }));
  bar.querySelectorAll(".prod-load").forEach(b => b.addEventListener("click", () => {
    const f = document.getElementById("task-worker-filter");
    if (f) { f.value = (f.value === b.dataset.lw) ? "" : b.dataset.lw; renderTasks(); }
  }));
}

// Отваря директно даден цех (за линк ?cex=Лазери на телефон/таблет)
async function openWorkshopDirect(ws) {
  if (!ws) return;
  await openTasks();
  const sel = document.getElementById("task-workshop");
  if (sel && [...sel.options].some(o => o.value === ws)) {
    sel.value = ws;
    WS_PICKED = true;   // директен вход в цех → без екрана-избор
    selectedTasks.clear();
    renderWorkerFilter();
    renderTasks();
  }
}

/* ---------- 🏭 ЕКРАН-ИЗБОР НА ЦЕХ (по Данко, 14.12.2026) ----------
   При влизане в „Производство по цехове" първо излиза екран с ВСИЧКИ цехове
   като големи плочки (картинка + име + брой задачи) — цъкаш плочката и
   влизаш в цеха. Бутонът „🏭 Цехове“ в лентата връща към плочките.
   Планирането (PROD_MODE) и директните входове прескачат екрана. */
let WS_PICKED = false;
const WS_TILE_ICONS = {
  "лазери": "🔦", "разкрой тръби": "🪚", "cnc цех": "🖥️", "преси": "🗜️",
  "абкант": "📐", "заваръчно": "⚡", "занитване": "🔩", "бояджийно": "🎨",
  "заготовки": "🧰", "цех рогош": "🔧", "сглобяване": "🧩",
  "опаковане/експедиция": "🚚",
};
function wsTileIcon(v, label) {
  if (v === "__all") return "🏭";
  if (v === "__mine") return "👷";
  return WS_TILE_ICONS[wsNorm(label || v)] || WS_TILE_ICONS[wsNorm(v)] || "🏭";
}
// Реалистични картинки (SVG в репото, ws-img/) — за цеховете, които ги имат;
// останалите си остават с емоджи. Данко, 14.12.2026.
const WS_TILE_IMGS = {
  "лазери": "ws-img/laser.svg", "разкрой тръби": "ws-img/tubes.svg",
  "cnc цех": "ws-img/cnc.svg", "преси": "ws-img/presa.svg",
  "абкант": "ws-img/abkant.svg", "заваръчно": "ws-img/zavarka.svg",
};
function wsTileImg(v, label) {
  if (v === "__all" || v === "__mine") return "";
  return WS_TILE_IMGS[wsNorm(label || v)] || WS_TILE_IMGS[wsNorm(v)] || "";
}
/* 🔔 Ивица на екрана „Избери цех“ (Данко, 16.12.2026): банерът за нови
   въпроси/поръчки за снабдяване стои на ОСНОВНИЯ екран, а той е скрит,
   докато е отворен модулът Цехове — затова поръчките се изпускаха.
   Същото известие излиза и тук, най-отгоре, и се опреснява в реално време. */
function wsPickAlertHtml() {
  if (amWorker()) {
    const { q, s, i } = msgCounts();
    const n = q + s + i;
    return n ? `🔔 Имаш <b>${n}</b> ${n === 1 ? "ново съобщение" : "нови съобщения"} — натисни, за да видиш.` : "";
  }
  const co = companyOpenCount();
  if (!co.total) return "";
  const parts = [];
  if (co.q) parts.push(`<b>${co.q}</b> ${co.q === 1 ? "нов въпрос" : "нови въпроса"}`);
  if (co.s) parts.push(`<b>${co.s}</b> ${co.s === 1 ? "поръчка за снабдяване" : "поръчки за снабдяване"}`);
  return `🔔 Има ${parts.join(" и ")} — натисни, за да видиш.`;
}
function wsPickAlertOpen() {
  const co = companyOpenCount();
  msgType = amWorker() ? "question" : ((co.q > 0 || co.s === 0) ? "question" : "supply");
  msgFilterTask = null; msgView = "active";
  renderMessages();
  markMessagesSeen();
}
function wsPickAlertRefresh() {
  const host = document.getElementById("ws-picker");
  if (!host || !host.innerHTML) return;   // плочките още не са рендерирани
  const txt = wsPickAlertHtml();
  let al = document.getElementById("ws-pick-alert");
  if (!txt) { if (al) al.remove(); return; }
  if (!al) {
    host.insertAdjacentHTML("afterbegin", '<div id="ws-pick-alert" class="msg-alert" role="button"></div>');
    al = document.getElementById("ws-pick-alert");
    al.addEventListener("click", wsPickAlertOpen);
  }
  al.innerHTML = txt;
}
function renderWsPicker() {
  const host = document.getElementById("ws-picker");
  const sel = document.getElementById("task-workshop");
  if (!host || !sel) return;
  const cnt = v => (TASKS || []).filter(t => {
    // Броят се само АКТИВНИТЕ задачи (както в списъка на цеха) — готовите и
    // закритите (🗄 архива) не влизат. Иначе плочките показваха всичко от
    // базата и числата изглеждаха огромни дори след чистка.
    if (!taskIsOpen(t)) return false;
    if (t.source && t.source.kind === "extra") return false;
    if (v === "__mine") return myWorkshops().includes(t.workshop);
    return wsInScope(t.workshop, v);
  }).length;
  host.innerHTML = `<h3 class="ws-pick-title">Избери цех</h3><div class="ws-pick-grid">` +
    [...sel.options].map(o => {
      const n = cnt(o.value);
      const img = wsTileImg(o.value, o.textContent);
      return `<button type="button" class="ws-tile" data-ws="${escapeAttr(o.value)}">
        <span class="ws-tile-ico">${img ? `<img class="ws-tile-img" src="${img}" alt="" loading="lazy" />` : wsTileIcon(o.value, o.textContent)}</span>
        <span class="ws-tile-name">${escapeHtml(o.textContent)}</span>
        <span class="ws-tile-cnt">${n ? n + (n === 1 ? " задача" : " задачи") : "няма задачи"}</span>
      </button>`;
    }).join("") + `</div>`;
  host.querySelectorAll(".ws-tile").forEach(b => b.addEventListener("click", () => {
    sel.value = b.dataset.ws;
    WS_PICKED = true;
    selectedTasks.clear();
    renderWorkerFilter();
    renderTasks();
  }));
  wsPickAlertRefresh();
}
/* ---------- 🔦 ЛАЗЕРИ V2 (проба, по Данко 12.10.2026) ----------
   Детайлите на цех Лазери в ПАПКИ по клиент — цъкаш папката, отварят се
   редовете както са си. На мястото на приоритета (★) стои „Лист/Тръба",
   защото тръбните детайли не касаят Димитър Павлов и Кръстьо. Пуска се с
   бутона „🔦 Лазери V2" горе; одобрят ли го операторите — става основен. */
let LASERS_V2 = false;
const LV2_OPEN = new Set();   // кои папки (клиенти) са отворени
let LV2_KIND_FILTER = "";     // "" = всички · "sheet" = само листове · "pipe" = само тръби
function lv2ClientOf(t) {
  if (t.client) return t.client;
  const cls = [...new Set(taskSeriesOrders(t).map(o => (o.client || "").trim()).filter(Boolean))];
  return cls.length === 1 ? cls[0] : (cls.length ? "СЕРИЯ — " + cls.length + " клиента" : "СЕРИЯ / без клиент");
}
// Тръба или Лист: по името на детайла („Тр. 50 x 1.4…", „…тръба…"). Ако някой
// детайл се разпознае грешно — кажи на Данко как се познават, ще прецизираме.
function lv2Kind(t) {
  const p = String(t.product || "").toLowerCase();
  return (/^тр[\s.]/.test(p.trim()) || /тръб/.test(p)) ? "pipe" : "sheet";
}
function lv2KindBadge(t) {
  return lv2Kind(t) === "pipe"
    ? `<span class="lv2-kind lv2-pipe" title="Тръбен детайл — не е за Димитър Павлов и Кръстьо">Тръба</span>`
    : `<span class="lv2-kind lv2-sheet" title="Листов детайл">Лист</span>`;
}

/* ---------- 📐 МИНИАТЮРИ ОТ ЧЕРТЕЖИТЕ ----------
   Основният изглед на ВСИЧКИ цехове (по Данко: проба в Абкант 14.12.2026,
   после за всички): едър код на детайла + МИНИАТЮРА от чертежа направо в
   реда, за да се познава детайлът от пръв поглед при отчитане. Снимките
   излизат директно; PDF чертежите се рендерират лениво (първата страница,
   pdf.js на canvas, по един наведнъж) и се кешират по url за цялата сесия.
   Само Планирането (PROD_MODE) остава със стегнатата клетка-кламер. */
const ABK_THUMBS = {};          // url → dataURL на миниатюрата (null = неуспех)
const ABK_PENDING = new Set();  // url-и, които в момента се рендерират
const ABK_QUEUE = [];           // опашка — по един PDF наведнъж, да не задави таблета
let ABK_BUSY = false;
let ABK_PDFJS = null;           // Promise за зареждането на pdf.js

function abkPdfJs() {
  if (ABK_PDFJS) return ABK_PDFJS;
  ABK_PDFJS = new Promise((res, rej) => {
    if (window.pdfjsLib) { window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js"; res(window.pdfjsLib); return; }
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
    s.onload = () => {
      if (!window.pdfjsLib) { rej(new Error("pdf.js не се зареди")); return; }
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      res(window.pdfjsLib);
    };
    s.onerror = () => rej(new Error("pdf.js не се зареди"));
    document.head.appendChild(s);
  });
  return ABK_PDFJS;
}

async function abkRenderPdfThumb(url) {
  const lib = await abkPdfJs();
  const pdf = await lib.getDocument({ url }).promise;
  try {
    const page = await pdf.getPage(1);
    const v1 = page.getViewport({ scale: 1 });
    const scale = 320 / Math.max(v1.width, v1.height);   // ~320px по дългата страна
    const vp = page.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return c.toDataURL("image/png");
  } finally {
    try { pdf.destroy(); } catch (e) { /* няма значение */ }
  }
}

function abkQueuePdf(url) {
  if (!url || ABK_PENDING.has(url) || ABK_THUMBS[url] !== undefined) return;
  ABK_PENDING.add(url);
  ABK_QUEUE.push(url);
  abkPump();
}
async function abkPump() {
  if (ABK_BUSY) return;
  ABK_BUSY = true;
  while (ABK_QUEUE.length) {
    const url = ABK_QUEUE.shift();
    try { ABK_THUMBS[url] = await abkRenderPdfThumb(url); }
    catch (e) { ABK_THUMBS[url] = null; }
    ABK_PENDING.delete(url);
    abkApplyThumbs();
  }
  ABK_BUSY = false;
}

// Слага готовите миниатюри в чакащите клетки (и заявява рендер на новите).
function abkApplyThumbs() {
  document.querySelectorAll("a.abk-thumb.abk-ispdf").forEach(a => {
    const url = a.dataset.url;
    const got = ABK_THUMBS[url];
    if (typeof got === "string") {
      a.innerHTML = `<img src="${got}" alt="" />`;
      a.classList.remove("abk-ispdf");
    } else if (got === null) {
      a.innerHTML = `<span class="abk-pdf-wait" title="Миниатюрата не се зареди — клик отваря чертежа">📄 PDF</span>`;
      a.classList.remove("abk-ispdf");
    } else {
      abkQueuePdf(url);
    }
  });
}

// Първият подходящ чертеж на задачата: снимка с предимство, после PDF;
// резерва — чертежът на бързото изделие (QUICK_DRAW) по код.
function abkThumbFile(t) {
  const kindOf = f => {
    const s = ((f.type || "") + " " + (f.url || "") + " " + (f.name || "")).toLowerCase();
    if (/pdf/.test(s)) return "pdf";
    if (/image|\.(png|jpe?g|gif|webp|bmp)(\?|$)/.test(s)) return "image";
    return "other";
  };
  const files = (t.files || []).filter(f => f && f.url);
  let f = files.find(x => kindOf(x) === "image") || files.find(x => kindOf(x) === "pdf");
  if (!f) {
    const qd = (typeof QUICK_DRAW !== "undefined" && QUICK_DRAW) ? QUICK_DRAW[String(t.code || "").trim()] : null;
    if (qd) f = { url: qd, name: t.product || "", type: "" };
  }
  return f ? { url: f.url, name: f.name || "", type: f.type || "", kind: kindOf(f) } : null;
}

function abkThumbCell(t) {
  const f = abkThumbFile(t);
  // Офисът пази бутоните „Прикачи“ и 🔄 (презареждане от продукта) и тук —
  // класовете са същите като в стандартната клетка, закачането им важи.
  const tools = amWorker() ? "" : `<div class="abk-tools"><button type="button" class="btn btn-small tf-add">${f ? "+" : "Прикачи"}</button>${t.code ? `<button type="button" class="btn btn-small tf-sync" title="Презарежда чертежите от продукта (Склад детайли) за ВСИЧКИ операции на детайла — ако миниатюрата носи стар или грешен чертеж от пускането">🔄</button>` : ""}</div>`;
  if (!f) return `<span class="abk-nothumb" title="Детайлът няма прикачен чертеж">— няма чертеж —</span>` + tools;
  const inner = f.kind === "image"
    ? `<img src="${escapeAttr(f.url)}" alt="" loading="lazy" />`
    : `<span class="abk-pdf-wait">⏳ зарежда…</span>`;
  return `<a href="${escapeAttr(f.url)}" target="_blank" rel="noopener" class="dp-file abk-thumb${f.kind === "pdf" ? " abk-ispdf" : ""}" data-url="${escapeAttr(f.url)}" data-name="${escapeAttr(f.name)}" data-type="${escapeAttr(f.type)}" data-code="${escapeAttr(t.code || "")}" title="${escapeAttr(f.name || "Чертеж")} — посочи за голям преглед, клик за отваряне">${inner}</a>` + tools;
}

function applyTasksAccess() {
  const w = amWorker();
  ["btn-add-task", "btn-times", "btn-planning", "btn-workers", "btn-task-report", "tasks-close"].forEach(id => {
    const el = document.getElementById(id); if (el) el.style.display = w ? "none" : "";
  });
  // „Мастер отчитане" — за офиса/админ + изрично за grigor.baykov (дори с цехов достъп).
  const meEmail = ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase();
  const masterOk = !w || meEmail === "grigor.baykov@dankosystems.com";
  const mBtn = document.getElementById("btn-master"); if (mBtn) mBtn.style.display = masterOk ? "" : "none";
  const lo = document.getElementById("tasks-logout"); if (lo) lo.hidden = !w;
  // „🔦 Лазери V2" — за админи и за лазерните служители (пробният изглед).
  const lv2b = document.getElementById("tasks-lasers-v2");
  if (lv2b) {
    lv2b.hidden = !(!w || MY_ACCESS.workshop === "Лазери" || (MY_ACCESS.workshops || []).includes("Лазери"));
    lv2b.classList.toggle("btn-primary", LASERS_V2);
    lv2b.textContent = LASERS_V2 ? "↩ Лазери V1" : "🔦 Лазери V2";
    lv2b.title = LASERS_V2 ? "Връща стария изглед на Лазерите (с филтрите)" : lv2b.title;
    if (!lv2b._wired) {
      lv2b._wired = true;
      lv2b.addEventListener("click", () => {
        LASERS_V2 = !LASERS_V2;
        if (!LASERS_V2) LV2_KIND_FILTER = "";   // излизане от V2 → филтърът пада
        if (LASERS_V2) {
          const sel = document.getElementById("task-workshop");
          if (sel && [...sel.options].some(o => o.value === "Лазери")) sel.value = "Лазери";
        }
        lv2b.classList.toggle("btn-primary", LASERS_V2);
        lv2b.textContent = LASERS_V2 ? "↩ Лазери V1" : "🔦 Лазери V2";
        renderTasks();
      });
    }
  }
  // „🪚 Прост Разкрой тръби“ — връщане към простия изглед, ако е изключен
  // с „↩ Обикновен изглед“. За админи и за служителите на цеха.
  const tv2b = document.getElementById("tasks-tubes-v2");
  if (tv2b) {
    const tubeW = MY_ACCESS && (MY_ACCESS.workshop === "РАЗКРОЙ ТРЪБИ" || (MY_ACCESS.workshops || []).includes("РАЗКРОЙ ТРЪБИ"));
    tv2b.hidden = !(!w || tubeW) || (typeof TUBES_V2 !== "undefined" && TUBES_V2);
    if (!tv2b._wired) {
      tv2b._wired = true;
      tv2b.addEventListener("click", () => {
        TUBES_V2 = true;
        try { localStorage.setItem("tubes_v2", "1"); } catch (e) {}
        const sel = document.getElementById("task-workshop");
        if (sel && [...sel.options].some(o => o.value === "РАЗКРОЙ ТРЪБИ")) sel.value = "РАЗКРОЙ ТРЪБИ";
        WS_PICKED = true;
        applyTasksAccess();
        renderTasks();
      });
    }
  }
  // „🔥 Прост Заваръчно“ — връщане към простия изглед на заварчиците.
  const wv2b = document.getElementById("tasks-weld-v2");
  if (wv2b) {
    const weldW = MY_ACCESS && [MY_ACCESS.workshop, ...(MY_ACCESS.workshops || [])]
      .some(x => /^зав/.test(wsNorm(x || "")));
    wv2b.hidden = !(!w || weldW) || (typeof WELD_V2 !== "undefined" && WELD_V2);
    if (!wv2b._wired) {
      wv2b._wired = true;
      wv2b.addEventListener("click", () => {
        WELD_V2 = true;
        try { localStorage.setItem("weld_v2", "1"); } catch (e) {}
        const sel = document.getElementById("task-workshop");
        if (sel && [...sel.options].some(o => o.value === "Заваръчно")) sel.value = "Заваръчно";
        WS_PICKED = true;
        applyTasksAccess();
        renderTasks();
      });
    }
  }
  // „Отчет боядисване“ — за админи и за служители от Цех Боя (Бояджийно)
  const pb = document.getElementById("tasks-painting");
  if (pb) pb.hidden = !(!w || MY_ACCESS.workshop === "Бояджийно");
  const pbm = document.getElementById("tasks-painting-manual");
  if (pbm) pbm.hidden = !(!w || MY_ACCESS.workshop === "Бояджийно");
  // „🔧 Пусни заседнали вериги" — само за админи (ремонтен инструмент).
  const fxc = document.getElementById("tasks-fix-chains");
  if (fxc) fxc.hidden = w;
  // „🧹 Стари задачи" — само Данко и Григор (масово закриване).
  const stl = document.getElementById("tasks-stale");
  if (stl) stl.hidden = w || !staleTasksAllowed();
  // „Заваръчно роботи“ — за админи и за служители от цех Заваръчно
  const wr = document.getElementById("tasks-welding-roboti");
  if (wr) wr.hidden = !(!w || MY_ACCESS.workshop === "Заваръчно");
  const wm = document.getElementById("tasks-welding-rachno");
  if (wm) wm.hidden = !(!w || MY_ACCESS.workshop === "Заваръчно");
  // „ЦЕХ РОГОШ" (сериен монтаж — отчет) — за админи (служителите му влизат директно).
  const rg = document.getElementById("tasks-rogosh");
  if (rg) rg.hidden = !!w;
  // „ЗАНИТВАНЕ" (сглобяване — отчет) — за админи (служителите му влизат директно).
  const nt = document.getElementById("tasks-nit");
  if (nt) nt.hidden = !!w;
  // „Excel (за печат)“ — скрит за заваръчния служител, за Лазерите и за Пресите
  // (Лазери/Преси вместо него имат бутон „ПЪЛНЕЖ").
  const ex = document.getElementById("btn-export-tasks");
  const em = ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase();
  const isFillWorker = w && (
    em === "laseri@danko.local" || MY_ACCESS.workshop === "Лазери" || (MY_ACCESS.workshops || []).includes("Лазери") ||
    em === "presi@danko.local" || MY_ACCESS.workshop === "Преси" || (MY_ACCESS.workshops || []).includes("Преси"));
  if (ex) ex.style.display = (w && (em === "zavarka@danko.local" || MY_ACCESS.workshop === "Заваръчно" || isFillWorker)) ? "none" : "";
  // „ПЪЛНЕЖ" — за Лазери/Преси (на мястото на Excel) и за админите (слагат кода и заприходяват).
  const lfb = document.getElementById("btn-laser-fill");
  if (lfb) lfb.hidden = !(isFillWorker || !w);
  // 🚨 Аларма за натрупан ПЪЛНЕЖ (повече от 4 чакащи реда).
  if (typeof lfillAlarmRefresh === "function" && lfb && !lfb.hidden) lfillAlarmRefresh().catch(() => {});
  else { const la = document.getElementById("lfill-alarm"); if (la) { la.hidden = true; la.innerHTML = ""; } }
  const erp = document.querySelector('label[for="erp-file"]'); if (erp) erp.style.display = w ? "none" : "";
  // при цехов достъп крием филтъра/лентата със служители (заместени от „кой си ти“)
  document.getElementById("task-worker-filter").style.display = w ? "none" : "";
  document.getElementById("task-search").style.display = "";   // търсачката е достъпна за всички
  document.getElementById("worker-bar").style.display = w ? "none" : "";
  document.querySelector(".tasks-head h2").textContent = w
    ? "🏭 " + (amMultiWorkshop() ? "Моите цехове" : (MY_ACCESS.workshop || "Цех")) : "🏭 Производство по цехове";
}

function renderIdentityPicker() {
  document.getElementById("tasks-daily").hidden = true;
  document.querySelector(".tasks-table").style.display = "none";
  document.getElementById("tasks-empty").hidden = true;
  const box = document.getElementById("identity-picker");
  box.hidden = false;
  const names = amMultiWorkshop() ? [...new Set(myWorkshops().flatMap(w => WORKERS[w] || []))] : (WORKERS[MY_ACCESS.workshop] || []);
  box.innerHTML = `<h3>Кой си ти?</h3>
    <div class="identity-list">${names.map(n =>
      `<button class="identity-btn" data-name="${escapeAttr(n)}"><span class="wav">${escapeHtml((n.trim()[0] || "?").toUpperCase())}</span>${escapeHtml(n)}</button>`
    ).join("") || "<em>Няма въведени служители за този цех.</em>"}</div>`;
  box.querySelectorAll(".identity-btn").forEach(b => b.addEventListener("click", () => {
    MY_WORKER = b.dataset.name;
    box.hidden = true;
    document.querySelector(".tasks-table").style.display = "";
    msgNotifyState = snapshotNotify();   // вече знаем кой е служителят — нулираме базата за известия
    mUpdateBadge();
    renderTasks();
  }));
}
function showSub(which) {
  document.getElementById("tasks-view").hidden = which !== "tasks";
  document.getElementById("workers-view").hidden = which !== "workers";
  document.getElementById("report-view").hidden = which !== "report";
  const mv = document.getElementById("messages-view"); if (mv) mv.hidden = which !== "messages";
  const tv = document.getElementById("times-view"); if (tv) tv.hidden = which !== "times";
  const pv = document.getElementById("planning-view"); if (pv) pv.hidden = which !== "planning";
  const bv = document.getElementById("board-view"); if (bv) bv.hidden = which !== "board";
}

/* ---------- Падащи менюта ---------- */
function currentWorkshop() {
  const el = document.getElementById("task-workshop");
  return el.value || "__all";
}
function renderWorkshopSelect() {
  const sel = document.getElementById("task-workshop");
  if (amWorker()) {
    const mine = myWorkshops();
    if (mine.length > 1) {
      const cur = sel.value;
      sel.innerHTML = `<option value="__mine">Моите цехове</option>` + mine.map(w => `<option value="${escapeAttr(w)}">${escapeHtml(w)}</option>`).join("");
      sel.value = (cur && [...sel.options].some(o => o.value === cur)) ? cur : "__mine";
      sel.disabled = false;
      return;
    }
    sel.innerHTML = `<option>${escapeHtml(MY_ACCESS.workshop)}</option>`;
    sel.value = MY_ACCESS.workshop;
    sel.disabled = true;
    return;
  }
  sel.disabled = false;
  const cur = sel.value;
  sel.innerHTML = `<option value="__all">Всички цехове</option>` +
    workshopList().map(w => `<option value="${escapeAttr(w)}">${escapeHtml(w)}</option>`).join("")
    // В Планиране заваряванията са едно общо (стойността се пази тук).
    + (PROD_MODE ? WS_FAMILIES.map(f => `<option value="${escapeAttr(f.key)}">${escapeHtml(f.label)} (всички заваръчни)</option>`).join("") : "");
  sel.value = cur || workshopList()[0] || "__all";
}
function renderWorkerFilter() {
  const sel = document.getElementById("task-worker-filter");
  const cur = sel.value;
  const ws = currentWorkshop();
  const names = wsWorkersOf(ws);
  sel.innerHTML = `<option value="">Всички служители</option>` +
    names.map(n => `<option>${escapeHtml(n)}</option>`).join("");
  sel.value = [...sel.options].some(o => o.value === cur) ? cur : "";
}

/* ---------- Лента с служители (икони) ---------- */
let workerBarOpen = false;   // за админите лентата е СГЪНАТА по подразбиране (заема много място)
function renderWorkerBar() {
  const bar = document.getElementById("worker-bar");
  if (!bar) return;
  const ws = currentWorkshop();
  const names = wsWorkersOf(ws);
  const active = document.getElementById("task-worker-filter").value;
  // 🔦 V2: филтър Лист/Тръба до „Служители" (по Данко, 12.10.2026).
  const v2here = LASERS_V2 && ws === "Лазери";
  const kindChips = v2here
    ? ` <button class="wchip ${LV2_KIND_FILTER === "sheet" ? "active" : ""}" id="lv2-f-sheet" title="Показва само ЛИСТОВИТЕ детайли">▭ Само листове</button>`
      + `<button class="wchip ${LV2_KIND_FILTER === "pipe" ? "active" : ""}" id="lv2-f-pipe" title="Показва само ТРЪБНИТЕ детайли">⬛ Само тръби</button>`
    : "";
  const wireKind = () => {
    const sh = bar.querySelector("#lv2-f-sheet"), pp = bar.querySelector("#lv2-f-pipe");
    if (sh) sh.addEventListener("click", () => { LV2_KIND_FILTER = LV2_KIND_FILTER === "sheet" ? "" : "sheet"; renderTasks(); });
    if (pp) pp.addEventListener("click", () => { LV2_KIND_FILTER = LV2_KIND_FILTER === "pipe" ? "" : "pipe"; renderTasks(); });
  };
  if (!names.length) { bar.innerHTML = `<span class="wbar-hint">Добави служители от бутона „👤 Служители“</span>${kindChips}`; wireKind(); return; }
  if (!workerBarOpen) {
    // Сгънат изглед: само бутон (+ активният филтър, ако има).
    bar.innerHTML = `<button class="btn btn-small" id="wbar-toggle" title="Показва служителите за филтриране на задачите">👥 Служители (${names.length}) ▾</button>`
      + (active ? ` <button class="wchip active" id="wbar-clear" title="Махни филтъра по служител"><span class="wav">${escapeHtml((active.trim()[0] || "?").toUpperCase())}</span>${escapeHtml(active)} ✕</button>` : "")
      + kindChips;
    const t = bar.querySelector("#wbar-toggle"); if (t) t.addEventListener("click", () => { workerBarOpen = true; renderWorkerBar(); });
    const c = bar.querySelector("#wbar-clear"); if (c) c.addEventListener("click", () => { document.getElementById("task-worker-filter").value = ""; renderTasks(); });
    wireKind();
    return;
  }
  bar.innerHTML = kindChips + `<button class="btn btn-small" id="wbar-hide" title="Скрий списъка със служители">▴ Скрий</button>`
    + `<button class="wchip wchip-all ${!active ? "active" : ""}" data-name="">Всички</button>` +
    names.map(n => {
      const init = (n.trim()[0] || "?").toUpperCase();
      return `<button class="wchip ${n === active ? "active" : ""}" data-name="${escapeAttr(n)}"><span class="wav">${escapeHtml(init)}</span>${escapeHtml(n)}</button>`;
    }).join("");
  const h = bar.querySelector("#wbar-hide"); if (h) h.addEventListener("click", () => { workerBarOpen = false; renderWorkerBar(); });
  wireKind();
  // Само служителските чипове (имат data-name) — Лист/Тръба са си отделни.
  bar.querySelectorAll(".wchip[data-name]").forEach(b => b.addEventListener("click", () => {
    const filter = document.getElementById("task-worker-filter");
    filter.value = (filter.value === b.dataset.name) ? "" : b.dataset.name;
    workerBarOpen = false;   // избра ли — лентата се сгъва, филтърът остава видим като чип
    renderTasks();
  }));
}

/* ---------- Списък със задачи ---------- */
// Прогрес на цялото изделие (детайл) по операциите му: всяка операция е отделна
// поточна задача, затова ги събираме по код на детайла. Връща брой операции,
// коя е текущата и % готово (по произведено спрямо количество на всички операции).
/* Индексът се строи ВЕДНЪЖ на рисуване (нулира се в renderTasks) — иначе
   всеки ред от таблицата обхождаше всички задачи и списъкът ставаше квадратен. */
let FD_IDX = null;
// Ключ на веригата: код + собственика от ключа на серията (¦зая:/¦склад:) —
// иначе прогресът на изделието смесваше различни заявки и стари/закрити
// вериги със същия код на детайла.
function fdKey(s) {
  const own = (String(s.seriesKey || "").match(/¦(?:зая|склад|арх):[^¦]*/) || [""])[0];
  return s.code + "|" + (!!s.stock) + "|" + own;
}
function flowDetailIndex() {
  if (FD_IDX) return FD_IDX;
  FD_IDX = {};
  (TASKS || []).forEach(x => {
    const s = x.source; if (!s || !s.flow || !s.code) return;
    if (x.closed) return;   // закритите (🗄) редове не влизат в прогреса
    const k = fdKey(s);
    const g = FD_IDX[k] || (FD_IDX[k] = { total: 0, doneOps: 0, prodSum: 0, qtySum: 0 });
    const q = Number(x.qty) || 0, p = Number(x.produced) || 0;
    g.total++; if (q > 0 && p >= q) g.doneOps++;
    g.prodSum += Math.min(p, q); g.qtySum += q;
  });
  return FD_IDX;
}
function flowDetailProgress(t) {
  const src = t && t.source;
  if (!src || !src.flow || !src.code) return null;
  const g = flowDetailIndex()[fdKey(src)];
  if (!g || !g.total) return null;
  return { total: g.total, doneOps: g.doneOps, pct: g.qtySum > 0 ? Math.round(g.prodSum / g.qtySum * 100) : 0, step: (Number(src.step) || 0) + 1 };
}

// Видимо предупреждение, ако НЕ всички задачи са изтеглени (по-добре шумно,
// отколкото цехът да работи по непълен списък).
function renderTasksIncompleteWarn() {
  const host = document.getElementById("tasks-view");
  if (!host) return;
  let box = document.getElementById("tasks-incomplete");
  if (!TASKS_INCOMPLETE) { if (box) box.remove(); return; }
  if (!box) {
    box = document.createElement("div");
    box.id = "tasks-incomplete";
    box.className = "tasks-incomplete";
    host.insertBefore(box, host.firstChild);
  }
  box.innerHTML = `⚠ <b>ВНИМАНИЕ: списъкът може да е непълен</b> — заредени ${TASKS_INCOMPLETE.got} от ${TASKS_INCOMPLETE.expected} задачи в базата.
    Не работи по този списък, докато не се зареди докрай.
    <button class="btn btn-small" id="tasks-reload-now">↻ Зареди наново</button>`;
  const b = document.getElementById("tasks-reload-now");
  if (b) b.addEventListener("click", async () => {
    b.disabled = true; b.textContent = "Зарежда…";
    await tLoadTasks();
    renderTasks();
  });
}

/* Чертежи на „бързите изделия" (Нестандартни поръчки) по код на детайла —
   работникът ги отваря направо от реда на задачата (📄). Зарежда се веднъж. */
let QUICK_DRAW = null;
async function tLoadQuickDrawings() {
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "quick_items").maybeSingle();
    const by = (data && data.data && data.data.byId) || {};
    QUICK_DRAW = {};
    Object.values(by).forEach(e => {
      const c = String(e.code || "").trim();
      if (c && e.files && e.files[0] && e.files[0].url) QUICK_DRAW[c] = e.files[0].url;
    });
  } catch (e) { QUICK_DRAW = {}; }
}

let TASKS_ARCHIVE = false;   // 🗄 изглед „Архив производство" (само изпълнените)
function renderTasks() {
  showSub("tasks");
  FD_IDX = null; MSG_TASK_IDX = null; WS_WORKERS_MEMO = {};
  // 🪟/🛞 Бутоните „Прозорец“/„Планка за колело“ излизат само в Преси (parts-report.js).
  if (typeof tasksPartsRefresh === "function") tasksPartsRefresh();
  // Планирането: натовареността по служител се опреснява при всяко рисуване.
  if (PROD_MODE) setTimeout(renderProdLoadBar, 0);
  updateWorkersCount();
  setTimeout(renderMyShiftPlan, 0);

  // 🪚 РАЗКРОЙ ТРЪБИ V2: класът и контейнерът падат на ВСЕКИ друг екран
  // (кой си ти, плочките, другите цехове) — включват се само в tubesV2Render.
  const tubesOff = () => {
    const tmx = document.getElementById("tasks-modal");
    if (tmx) tmx.classList.remove("tubes2-mode", "weld2-mode");
    const tvx = document.getElementById("tubes-v2");
    if (tvx) tvx.hidden = true;
    const wvx = document.getElementById("weld-v2");
    if (wvx) wvx.hidden = true;
  };
  // Цехов достъп: първо избор „кой си ти“
  if (amWorker() && !MY_WORKER) { tubesOff(); renderIdentityPicker(); return; }
  document.getElementById("identity-picker").hidden = true;
  // 🏭 Екран-избор на цех: плочките излизат първи (не и в Планирането и
  // не за служител с един-единствен цех — той влиза направо в него).
  const tmPick = document.getElementById("tasks-modal");
  const selPick = document.getElementById("task-workshop");
  const pickMode = !WS_PICKED && !PROD_MODE && selPick && selPick.options.length > 1;
  if (tmPick) tmPick.classList.toggle("ws-pick-mode", pickMode);
  if (pickMode) { tubesOff(); renderWsPicker(); return; }
  // 🪚 РАЗКРОЙ ТРЪБИ — простият изглед за оператора (големите правоъгълници).
  if (typeof tubesV2Active === "function" && tubesV2Active()) { tubesV2Render(); return; }
  // 🔥 ЗАВАРЪЧНО — простият изглед за заварчиците (weld-v2.js).
  if (typeof weldV2Active === "function" && weldV2Active()) { weldV2Render(); return; }
  tubesOff();
  renderTasksIncompleteWarn();

  renderWorkerBar();
  const tbody = document.getElementById("tasks-body");
  const ws = currentWorkshop();
  const isW = amWorker();
  const worker = isW ? MY_WORKER : document.getElementById("task-worker-filter").value;
  const term = (document.getElementById("task-search").value || "").trim().toLowerCase();
  const readyOnly = !!(document.getElementById("task-ready-filter") || {}).checked;
  // Филтър по клиент — падащо меню с клиентите на всички пуснати заявки (с №).
  const clientSel = document.getElementById("task-client-filter");
  let clientFilter = "";
  if (clientSel) {
    const cur = clientSel.value;
    const clientOrders = {};
    TASKS.forEach(t => {
      const nos = taskOrderNos(t);
      taskClients(t).forEach(c => { if (!c) return; const set = clientOrders[c] || (clientOrders[c] = new Set()); nos.forEach(n => set.add(n)); });
    });
    const clients = Object.keys(clientOrders).sort((a, b) => a.localeCompare(b, "bg"));
    clientSel.innerHTML = `<option value="">Всички клиенти</option>` + clients.map(c => {
      const nos = [...clientOrders[c]].filter(Boolean)
        .map(n => String(n).replace(/\s*за склад$/i, ""));   // „102743 за склад" → „102743"
      // Етикетът се реже до 5 номера: иначе „ЗА СКЛАД" събира десетки
      // „№… за склад" в ЕДНА опция и гигантското меню чупи целия екран
      // на цеховите компютри (оплакване от 27.10.2026).
      const shown = nos.slice(0, 5);
      const label = c + (nos.length ? ` (№${shown.join(", №")}${nos.length > shown.length ? ` … и още ${nos.length - shown.length}` : ""})` : "");
      return `<option value="${escapeAttr(c)}" ${c === cur ? "selected" : ""}>${escapeHtml(label)}</option>`;
    }).join("");
    clientFilter = clientSel.value;
  }
  // Филтър по НАШ № на заявка — падащо меню с номерата на всичко пуснато
  // (най-новите отгоре), с клиента до номера за ориентир.
  const orderSel = document.getElementById("task-order-filter");
  let orderFilter = "";
  if (orderSel) {
    const cur = orderSel.value;
    const byNo = {};   // № -> клиенти
    TASKS.forEach(t => {
      const cls = taskClients(t);
      taskOrderNos(t).forEach(n => {
        const set = byNo[n] || (byNo[n] = new Set());
        cls.forEach(c => { if (c) set.add(c); });
      });
    });
    const nos = Object.keys(byNo).sort((a, b) => String(b).localeCompare(String(a), "bg", { numeric: true }));
    orderSel.innerHTML = `<option value="">Всички №</option>` + nos.map(n => {
      const cls = [...byNo[n]];
      const label = "№" + n + (cls.length ? " · " + (cls.length === 1 ? cls[0] : cls.length + " клиента") : "");
      return `<option value="${escapeAttr(n)}" ${n === cur ? "selected" : ""}>${escapeHtml(label)}</option>`;
    }).join("");
    orderFilter = orderSel.value;
  }
  tbody.innerHTML = "";

  const flowMap = (typeof erpSeriesProduced === "function") ? erpSeriesProduced(TASKS) : {};
  // Карта seriesKey → цех/операция (за да покажем „чака от кой цех").
  const seriesInfo = {};
  TASKS.forEach(tk => { const s = tk.source; if (s && s.flow && s.seriesKey && !seriesInfo[s.seriesKey]) seriesInfo[s.seriesKey] = { workshop: tk.workshop || "", operation: tk.operation || "", product: tk.product || "", code: tk.code || "" }; });
  let rows = TASKS.filter(t => {
    if (t.source && t.source.kind === "extra") return false;   // скрити записи „Допълнителна дейност"
    if (ws === "__mine") { if (!myWorkshops().includes(t.workshop)) return false; }
    else if (!wsInScope(t.workshop, ws)) return false;
    if (isW) {
      // Цеховият изглед показва ВСИЧКИ задачи на цеха — същото, което вижда
      // офисът (преди чуждите се криеха и списъците се разминаваха).
      // Чуждите само се избледняват (клас task-foreign в рендера).
    } else if (worker && !taskHasWorker(t, worker)) {
      return false;
    }
    if (PROD_MODE && PROD_OP && opNorm(t.operation) !== PROD_OP) return false;   // ⚙ операция през всички цехове
    if (term && !taskSearchHay(t).includes(term)) return false;
    if (clientFilter && !taskClients(t).includes(clientFilter)) return false;   // всичко пуснато за избрания клиент
    if (orderFilter && !taskOrderNos(t).includes(orderFilter)) return false;    // всичко по избраната наша заявка
    if (readyOnly && !taskIsReady(t, flowMap)) return false;   // само готовите за работа (не чакат друг цех)
    // 🔦 V2: филтър „Само листове" / „Само тръби" (чиповете до Служители).
    if (LASERS_V2 && ws === "Лазери" && LV2_KIND_FILTER && lv2Kind(t) !== LV2_KIND_FILTER) return false;
    return true;
  });

  // 🗄 Архив производство: изпълнените задачи НЕ стоят в активния списък —
  // живеят в архива (same изглед, по цехове), превключван с бутона.
  const doneHidden = rows.filter(t => taskStatus(t) === "done").length;
  rows = TASKS_ARCHIVE ? rows.filter(t => taskStatus(t) === "done") : rows.filter(t => taskStatus(t) !== "done");
  const dc = document.getElementById("done-count");
  if (dc) dc.textContent = doneHidden ? ` (${doneHidden})` : "";
  const ab = document.getElementById("task-archive-btn");
  if (ab) { ab.classList.toggle("btn-primary", TASKS_ARCHIVE); ab.firstChild.textContent = TASKS_ARCHIVE ? "🗄 Архив — назад към активните" : "🗄 Архив производство"; }

  // Приоритетните задачи винаги изплуват най-горе; в рамките на еднакъв приоритет —
  // по избраната колона (по подразбиране по срок).
  const selKey = (sortState.key && SORT_KEYS[sortState.key]) ? sortState.key : "due";
  const f = SORT_KEYS[selKey];
  rows.sort((a, b) => {
    // Изпълнените (когато се показват) винаги най-долу.
    const da = taskStatus(a) === "done" ? 1 : 0, db = taskStatus(b) === "done" ? 1 : 0;
    if (da !== db) return da - db;
    // ПЛАНИРАНЕ: неразпределените изплуват най-горе — те чакат решение.
    if (PROD_MODE && PROD_FREE_FIRST && !sortState.key) {
      const fa = taskAssignees(a).length ? 1 : 0, fb = taskAssignees(b).length ? 1 : 0;
      if (fa !== fb) return fa - fb;
    }
    if (selKey !== "priority") {
      const pa = priLevel(a), pb = priLevel(b);
      if (pa !== pb) return pb - pa;
    }
    const va = f(a), vb = f(b);
    if (va < vb) return -1 * sortState.dir;
    if (va > vb) return 1 * sortState.dir;
    return 0;
  });
  updateSortIndicators();
  // 🔦 Лазери V2: папки по клиент + „Вид" (Лист/Тръба) на мястото на ★.
  // ВАЖНО: v2 се дефинира ТУК (преди сорта) — декларация по-долу гърмеше.
  const v2 = LASERS_V2 && ws === "Лазери";
  // 📐 Миниатюри от чертежите: за всички цехови изгледи; Планирането — не.
  const v2abk = !PROD_MODE;
  // V2: групиране по клиент — стабилният сорт пази реда по срок ВЪТРЕ в папката.
  if (v2) rows.sort((a, b) => lv2ClientOf(a).localeCompare(lv2ClientOf(b), "bg"));
  let lv2LastClient = null;

  // Цехове без колона „Дебелина" (не им трябва дебелина на материала).
  const isZavView = ws === "Заваръчно";
  // 🔦 V2: чист операторски екран — филтърните ленти (цех/служител/клиент/№/
  // търсене) се крият; остават горните табове, бутоните и списъкът-папки.
  const tmEl = document.getElementById("tasks-modal");
  if (tmEl) tmEl.classList.toggle("lv2-mode", v2);
  if (tmEl) tmEl.classList.toggle("abk2-mode", v2abk);
  const thPrio = document.querySelector('.tasks-table th[data-sort="priority"]');
  if (thPrio) { thPrio.textContent = v2 ? "Вид" : "★"; thPrio.title = v2 ? "Лист или Тръба — тръбните не са за Димитър Павлов и Кръстьо" : "Приоритет"; }
  const tbl = document.querySelector(".tasks-table");
  if (tbl) tbl.classList.toggle("hide-thickness", HIDE_THICKNESS_WORKSHOPS.includes(ws));
  // Колона „Взимам" — само за Лазери/Абкант/Преси. Заглавието се добавя/маха динамично.
  const showClaim = CLAIM_WORKSHOPS.includes(ws);
  if (tbl) tbl.classList.toggle("has-claim", showClaim);
  const headRow = document.querySelector(".tasks-table thead tr");
  let thClaim = document.getElementById("th-claim");
  if (showClaim && !thClaim && headRow) {
    thClaim = document.createElement("th"); thClaim.id = "th-claim"; thClaim.textContent = "Взимам";
    const asgTh = headRow.querySelector('th[data-sort="assignee"]');
    if (asgTh) asgTh.insertAdjacentElement("afterend", thClaim); else headRow.appendChild(thClaim);
  } else if (!showClaim && thClaim) { thClaim.remove(); }
  // ВАЖНО: при table-layout:fixed всяка колона трябва да има <col>. Без него
  // добавената колона „Взимам" изместваше последната (Действия/ЗАПИШИ) в слот без
  // ширина и бутонът изчезваше. Затова добавяме/махаме и <col> за колоната.
  const colgroup = document.querySelector(".tasks-table colgroup");
  let colClaim = colgroup ? colgroup.querySelector("col.col-claim") : null;
  if (showClaim && !colClaim && colgroup) {
    colClaim = document.createElement("col"); colClaim.className = "col-claim"; colClaim.style.width = "8%";
    const cols = colgroup.querySelectorAll("col");
    if (cols[10]) cols[10].insertAdjacentElement("afterend", colClaim); else colgroup.appendChild(colClaim);
  } else if (!showClaim && colClaim) { colClaim.remove(); }
  // 📐 Миниатюри: „Чертеж" остава ШИРОК (16%), а всички колони СЛЕД него се
  // стесняват, за да се вижда цялата последна колона с инструментите
  // (Запиши/Брак/QR/✎ — и прехвърлянето по цехове). Данко, 14.12.2026.
  if (colgroup) {
    const cols = colgroup.querySelectorAll("col:not(.col-claim)");
    const W = v2abk
      ? ["4%", "8%", "10%", "16%", "4.5%", "6%", "4.5%", "4.5%", "4.5%", "5.5%", "7.5%", "5%", "20%"]
      : ["4%", "9%", "10%", "6%", "6%", "6%", "6%", "6%", "5%", "7%", "13%", "6%", "16%"];
    cols.forEach((c, i) => { if (W[i]) c.style.width = W[i]; });
  }
  // Цех Заваряване: „Коментар" вместо „Въпрос".
  const thQ = document.getElementById("th-question");
  if (thQ) thQ.textContent = isZavView ? "Коментар" : "Въпрос";

  document.getElementById("tasks-empty").hidden = rows.length > 0;
  if (typeof renderFlowArrivals === "function") renderFlowArrivals(ws);   // известие за пристигнали детайли
  // Аларма за спешни задачи (напр. брак за нарязване) — мигаща лента над списъка.
  const ua = document.getElementById("urgent-alarm");
  if (ua) {
    const html = (typeof urgentAlarmHtml === "function") ? urgentAlarmHtml(ws, false) : "";
    ua.innerHTML = html; ua.hidden = !html;
    if (typeof wireAlarmAck === "function") wireAlarmAck(ua, ws);
    if (typeof updateAlarmSound === "function") updateAlarmSound(ws);
  }

  // Дневно обобщение, когато е избран конкретен служител
  const daily = document.getElementById("tasks-daily");
  if (worker) {
    const today = todayStr();
    let total = 0, cnt = 0;
    rows.forEach(t => (t.logs || []).forEach(l => {
      if (l.date === today && l.worker === worker) { total += Number(l.qty) || 0; cnt++; }
    }));
    daily.hidden = false;
    const change = isW ? ` <button id="who-change" class="btn btn-small">Смени служител</button>` : "";
    const lbl = isW ? "Ти си" : "👷";
    const badge = WORKER_BADGE[worker];
    const badgeImg = badge ? `<img class="worker-badge" src="${escapeAttr(badge.img)}" alt="${escapeAttr(badge.alt || "")}" title="${escapeAttr(badge.title || "")}" onerror="this.style.display='none'" />` : "";
    daily.classList.toggle("has-badge", !!badge);
    daily.innerHTML = `${badgeImg}<span>${lbl} <strong>${escapeHtml(worker)}</strong> — днес произведено: <strong>${total}</strong> бр. (${cnt} вписвания)${change}</span>`;
    const cb = daily.querySelector("#who-change");
    if (cb) cb.addEventListener("click", () => { MY_WORKER = null; renderTasks(); });
  } else {
    daily.hidden = true;
  }

  rows.forEach(t => {
    // 🔦 V2: ред-ПАПКА при смяна на клиента; затворена папка крие редовете си.
    if (v2) {
      const cl = lv2ClientOf(t);
      if (cl !== lv2LastClient) {
        lv2LastClient = cl;
        const n = rows.reduce((s, x) => s + (lv2ClientOf(x) === cl ? 1 : 0), 0);
        const open = LV2_OPEN.has(cl);
        const fr = document.createElement("tr");
        fr.className = "lv2-folder";
        fr.innerHTML = `<td colspan="20">${open ? "📂" : "📁"} <b>${escapeHtml(cl)}</b> — ${n} ${n === 1 ? "детайл" : "детайла"} <span class="lv2-hint">${open ? "цъкни за свиване ▴" : "цъкни за отваряне ▾"}</span></td>`;
        fr.addEventListener("click", () => { if (LV2_OPEN.has(cl)) LV2_OPEN.delete(cl); else LV2_OPEN.add(cl); renderTasks(); });
        tbody.appendChild(fr);
      }
      if (!LV2_OPEN.has(cl)) return;
    }
    const qty = Number(t.qty) || 0, prod = Number(t.produced) || 0;
    const rem = Math.max(qty - prod, 0);
    // „налично" показваме само за операции, които ЧАКАТ предната (поточно) — за
    // първата операция то е равно на цялото количество и само дублира остатъка.
    const flowGated = t.source && t.source.flow && (t.source.prevKey || (Array.isArray(t.source.gate) && t.source.gate.length));
    const flowAvail = (flowGated && typeof erpFlowAvailable === "function") ? erpFlowAvailable(t, flowMap) : null;
    // „Чака от кой цех" — източниците на предната операция / вложените части.
    const waitSrc = flowGated ? flowWaitSources(t, seriesInfo, flowMap) : [];
    const waitShops = [...new Set(waitSrc.map(s => s.workshop).filter(Boolean))];
    const waitTitle = waitSrc.map(s => `${s.code || ""}${s.product ? " " + s.product : ""} · ${s.operation || "?"}: готови ${s.produced}/${s.qty}${s.workshop ? " (цех " + s.workshop + ")" : ""}`).join("\n");
    const waitHtml = waitShops.length ? `<div class="t-flow-from" title="${escapeAttr(waitTitle)}">⏳ чака от: ${waitShops.map(escapeHtml).join(", ")}</div>` : "";
    // „Чака материал" — за първата операция (рязане), ако материалът не стига.
    const matShort = (typeof taskMaterialShort === "function") ? taskMaterialShort(t) : null;
    const matTitle = matShort ? matShort.map(m => `${m.code ? m.code + " " : ""}${m.name}: налично ${matQtyFmt(m.have)}, липсват ${matQtyFmt(m.short)} ${m.unit || ""}`).join("\n") : "";
    const matHtml = matShort ? `<div class="t-mat-wait" title="${escapeAttr(matTitle)}">⏳ чака материал: ${matShort.map(m => escapeHtml((m.code ? m.code + " " : "") + m.name) + " (липсват " + matQtyFmt(m.short) + " " + escapeHtml(m.unit || "") + ")").join(", ")}</div>` : "";
    // ✅/⚠/⛔ Материалът в ПРЕСИ — под кода на изделието (Данко, 14.12.2026):
    // същата сметка като сивата лента в Разкрой тръби (tv2GroupMat за една
    // задача). Показва се винаги, щом задачата носи материал по рецепта;
    // при недостиг замества „⏳ чака материал" (да не са два реда).
    const pressMat = (/преси/i.test(String(t.workshop || "")) && typeof tv2GroupMat === "function") ? tv2GroupMat([t]) : null;
    const pressMatHtml = pressMat ? (function () {
      const tip = `${pressMat.code ? pressMat.code + " " : ""}${pressMat.name}: налично ${matQtyFmt(pressMat.have)} ${pressMat.unit}, трябват ~${matQtyFmt(Math.ceil(pressMat.need))} ${pressMat.unit} за оставащите ${matQtyFmt(pressMat.rem)} бр.`;
      return pressMat.enough
        ? `<div class="t-mat-chk t-mat-chk-ok" title="${escapeAttr(tip)}">✅ материал: има (${matQtyFmt(pressMat.have)} ${escapeHtml(pressMat.unit || "")})</div>`
        : pressMat.approx > 0
          ? `<div class="t-mat-chk t-mat-chk-low" title="${escapeAttr(tip)}">⚠ материал за ~${matQtyFmt(pressMat.approx)} от ${matQtyFmt(pressMat.rem)} бр.</div>`
          : `<div class="t-mat-chk t-mat-chk-no" title="${escapeAttr(tip)}">⛔ няма материал в склада</div>`;
    })() : "";
    // „в склада: N" — колко вече са заприходени в Склад детайли от последната операция.
    const stockedN = (t.source && t.source.flow && t.source.last) ? (Number(t.source.stocked) || 0) : 0;
    const stockedHtml = stockedN > 0 ? `<div class="t-stocked" title="Толкова бройки от този детайл вече са заприходени в Склад детайли (при последната операция)">📥 в склада: ${matQtyFmt(stockedN)}</div>` : "";
    const st = taskStatus(t);
    const today = todayStr();
    const todayQty = (t.logs || []).filter(l => l.date === today).reduce((a, l) => a + (Number(l.qty) || 0), 0);
    // При обединено ЗАВАРЯВАНЕ служителите идват от всички заваръчни цехове,
    // за да може задачата да се възложи и когато цехът ѝ е записан с друго име.
    const fam = wsFamilyOf(t.workshop);
    const wsWorkers = fam ? wsWorkersOf(fam) : (WORKERS[t.workshop] || []);
    const assignees = taskAssignees(t);
    const addOpts = [`<option value="">+ служител…</option>`]
      .concat(wsWorkers.filter(n => !assignees.includes(n)).map(n => `<option>${escapeHtml(n)}</option>`));

    const pi = priInfo(t);
    // Цеховете/служителите с Отчетен прозорец нямат нужда от инлайн поле „днес“ (бройката се въвежда в прозореца)
    const rowWho = MY_WORKER || t.assignee || "";
    // Всички цехове отчитат през Отчетния прозорец (машина/време) — за да
    // събираме времена за всяка операция (нужно за ценообразуването).
    const usesDialog = true;
    const prioCell = v2
      ? `<td class="t-prio-cell" data-label="Вид">${lv2KindBadge(t)}</td>`
      : amWorker()
        ? `<td class="t-prio-cell ${pi.cls}" data-label="Приоритет">${pi.badge ? `<span class="t-prio-badge" title="${pi.label}">${pi.badge}</span>` : ""}</td>`
        : `<td class="t-prio-cell ${pi.cls}" data-label="Приоритет"><button type="button" class="t-prio" title="Приоритет: ${pi.label} (натисни за смяна)">${pi.icon}</button></td>`;

    const tr = document.createElement("tr");
    tr.className = "task-" + st + (pi.cls ? " " + pi.cls : "");
    // Чужда задача (възложена на друг) в цеховия изглед — вижда се, но бледа.
    if (isW) { const asg = taskAssignees(t); if (asg.length && !asg.includes(MY_WORKER)) tr.classList.add("task-foreign"); }
    tr.innerHTML = `
      ${prioCell}
      <td data-label="Клиент">${(t.plan && t.plan.seq) ? `<span class="t-planseq" title="Пореден номер в плана за смяната на ${escapeAttr(t.plan.worker || "")} за ${escapeAttr(typeof erpDMY === "function" ? erpDMY(t.plan.day) : t.plan.day)}">${t.plan.seq}</span> ` : ""}${amWorker() ? "" : `<input type="checkbox" class="t-sel" ${selectedTasks.has(t.id) ? "checked" : ""} /> `}${t.client ? escapeHtml(t.client) : (function () {
        const os = taskSeriesOrders(t);
        const cls = [...new Set(os.map(o => (o.client || "").trim()).filter(Boolean))];
        if (!cls.length) return `<span class="serie">СЕРИЯ</span>`;
        const lbl = cls.length === 1 ? cls[0] : (cls.length + " клиента");
        return `<span class="t-serie-cl" title="${escapeAttr(taskSeriesBreakdown(t))}">${escapeHtml(lbl)}</span>`;
      })()}${(function () {
        const n = taskOrderNos(t);
        if (!n.length) return "";
        // Поредността на операцията в потока на детайла (source.step, 0-базиран) →
        // след номера на поръчката: напр. 81/1 = рязане, 81/2 = следваща операция…
        const seq = (t.source && t.source.flow && t.source.step != null) ? (Number(t.source.step) + 1) : null;
        const label = (seq != null) ? n.map(x => x + "/" + seq).join(", ") : n.join(", ");
        const bd = (PROD_MODE && taskSeriesOrders(t).length > 1)
          ? `<div class="t-serie-bd" title="Разбивка на серията по поръчки">${taskSeriesOrders(t).map(o => `${escapeHtml(o.client || "—")} ${matQtyFmt(Number(o.qty) || 0)}бр${o.due ? " до " + (typeof erpDMY === "function" ? erpDMY(o.due) : o.due) : ""}`).join(" | ")}</div>`
          : "";
        return `<div class="t-orderno" title="Номер на поръчката / пореден номер на операцията в потока">📋 № ${escapeHtml(label)}</div>${bd}`;
      })()}</td>
      <td data-label="Продукт">${escapeHtml(t.product) || "—"}<div class="t-code">${escapeHtml(t.code || "")}</div>${pressMatHtml}${!amWorker() && isManualTask(t) ? `<div class="t-manual" title="Ръчно въведена — не е пусната в производство от системата. При отчитане НЕ влиза в Склад детайли.">✋ ръчна</div>` : ""}${(function () { const pr = flowDetailProgress(t); return pr ? `<div class="t-detail-pct" title="Готовност на цялото изделие по операциите му">✔ готово ${pr.pct}% · ${pr.total} оп.</div>` : ""; })()}${(Number(t.brakNeed) || 0) > 0 ? `<div class="t-brak-need" title="Спешно допълнително нарязване заради брак при настройка на следваща операция">🔴 брак: спешно +${Number(t.brakNeed)} нарязване</div>` : ""}${(Number(t.brak) || 0) > 0 ? `<div class="t-brak" title="Брак при настройка на тази операция — толкова допълнителни детайла се набавят от първата операция">♻ брак настройка: ${Number(t.brak)} бр.</div>` : ""}${stockedHtml}${pressMatHtml ? "" : matHtml}</td>
      <td class="t-files" data-label="Чертеж">${v2abk ? abkThumbCell(t) : taskFilesCell(t)}</td>
      <td data-label="Дебелина">${(amWorker() && t.workshop !== "Лазери")
        ? (escapeHtml(t.thickness) || "—")
        : `<select class="t-thick"><option value="">—</option>${THICKNESS_OPTIONS.map(v => `<option ${t.thickness === v ? "selected" : ""}>${v}</option>`).join("")}</select>`}</td>
      <td data-label="Операция" title="${escapeAttr(t.operation || t.workshop || "")}">${escapeHtml(t.operation) || (ws === "__all" || wsIsFamily(ws) ? escapeHtml(t.workshop) : "—")}${Number(t.opsPerUnit) > 1 ? ` <span class="t-opsper" title="Операцията се прави ${t.opsPerUnit} пъти на всеки брой (напр. ${t.opsPerUnit} огъвки)">×${t.opsPerUnit}/бр.</span>` : ""}</td>
      <td class="num" data-label="Количество">${qty || "—"}</td>
      <td class="num" data-label="Произведено">${(!isW && (Number(prod) || 0) > 0) ? `<a href="#" class="t-prod-log" data-id="${t.id}" title="Кога и колко е отчитано — по дати и служители"><strong>${prod}</strong></a>` : `<strong>${prod}</strong>`}${todayQty ? `<div class="t-today-info">днес +${todayQty}</div>` : ""}</td>
      <td class="num ${rem === 0 && qty > 0 ? "rem-done" : ""}" data-label="Остатък">${rem}${flowAvail != null ? `<div class="t-flow-avail" title="Толкова са произведени в предната операция и чакат за тази">↧ налично ${flowAvail}</div>` : ""}${waitHtml}</td>
      <td data-label="Срок">${t.due
        ? (typeof erpDMY === "function" ? erpDMY(t.due) : escapeHtml(t.due))
        : (function () {
            const d = taskEarliestDue(t);
            if (!d) return `<span class="serie">СЕРИЯ</span>`;
            const late = d < todayStr();
            return `<span class="t-serie-due${late ? " is-late" : ""}" title="Най-ранен срок в серията:\n${escapeAttr(taskSeriesBreakdown(t))}">${typeof erpDMY === "function" ? erpDMY(d) : escapeHtml(d)} <small>(серия)</small></span>`;
          })()}</td>
      ${amWorker()
        ? `<td class="t-assignee-ro" data-label="Отговорник">${assignees.length ? assignees.map(escapeHtml).join(", ") : "—"}</td>`
        : `<td data-label="Отговорник" class="t-asg-cell">
            <span class="t-asg-list">${assignees.map(w => `<span class="t-asg-chip">${escapeHtml(w)}<button type="button" class="t-asg-rm" data-w="${escapeAttr(w)}" title="Махни">×</button></span>`).join("") || `<span class="t-asg-none">— никой —</span>`}</span>
            <select class="t-asg-add" title="Добави отговорник (може двама на една задача)">${addOpts.join("")}</select>
          </td>`}
      ${showClaim ? (function () {
        const me = isW ? MY_WORKER : (worker || "");
        const mine = me && assignees.includes(me);
        // Показва всички, които са я взели (видимо за всички), без да я заключва.
        const tags = assignees.map(w => `<span class="t-claimed${w === me ? " is-me" : ""}" title="Взе задачата">✓ ${escapeHtml(w)}</span>`).join(" ");
        return `<td class="t-claim-cell" data-label="Взимам">${tags}${mine ? "" : `${tags ? " " : ""}<button type="button" class="btn btn-small t-claim">✋ Взимам</button>`}</td>`;
      })() : ""}
      <td class="t-q" data-label="${t.workshop === "Заваръчно" ? "Коментар" : "Въпрос"}">${t.workshop === "Заваръчно" ? taskCommentCell(t) : taskQuestionCell(t)}</td>
      <td class="t-actions" data-label="">
        ${usesDialog ? "" : `<input type="number" class="t-today" min="0" placeholder="бр. днес" />`}
        <button type="button" class="btn btn-small btn-primary t-add">Запиши</button>
        ${(t.source && t.source.flow) ? `<button type="button" class="btn btn-small t-scrap" title="Брак при настройка — връща спешно нарязване към първата операция">⚠ Брак</button><button type="button" class="btn btn-small t-qr" title="QR етикет за палета — лепи се на палета, сканира се с телефон за отчитане по целия път на детайла">🏷 QR</button>` : ""}
        ${amWorker() ? "" : `${(Number(t.produced) || 0) > 0 ? '<button type="button" class="btn btn-small t-fix" title="Поправка на сгрешено вписване (напр. 321 вместо 21) — връща и складовите движения">🩹</button>' : ""}
        <button type="button" class="btn btn-small t-edit" title="Редакция">✎</button>
        <button type="button" class="btn btn-small t-move" title="Прехвърли операцията в друг цех">🔀 Цех</button>
        ${isFlowTask(t)
          ? `<button type="button" class="btn btn-small t-del" title="Задачата е от заявка — не се трие. Тук се закрива (отива в архива), а веригата остава цяла.">🗄</button>`
          : `<button type="button" class="remove-row t-del" title="Изтрий ръчната задача">×</button>`}`}
      </td>`;
    const filesCell = tr.querySelector(".t-files");
    const addBtn = filesCell.querySelector(".tf-add");
    if (addBtn) addBtn.addEventListener("click", () => {
      taskFileTarget = t;
      document.getElementById("task-file").click();
    });
    filesCell.querySelectorAll(".tf-x").forEach(b =>
      b.addEventListener("click", () => removeTaskFile(t, Number(b.dataset.i))));
    const syncBtn = filesCell.querySelector(".tf-sync");
    if (syncBtn) syncBtn.addEventListener("click", () => refreshTaskDrawings(t));
    const asgAdd = tr.querySelector("select.t-asg-add");
    if (asgAdd) asgAdd.addEventListener("change", () => {
      if (amWorker()) return;
      const w = asgAdd.value; if (!w) return;
      taskSetAssignees(t, [...taskAssignees(t), w]); tSaveTask(t); renderTasks();
    });
    tr.querySelectorAll(".t-asg-rm").forEach(b => b.addEventListener("click", () => {
      if (amWorker()) return;
      taskSetAssignees(t, taskAssignees(t).filter(x => x !== b.dataset.w)); tSaveTask(t); renderTasks();
    }));
    const claimBtn = tr.querySelector(".t-claim");
    if (claimBtn) claimBtn.addEventListener("click", () => {
      const me = isW ? MY_WORKER : (document.getElementById("task-worker-filter").value || "");
      if (!me) { alert("Първо избери служител горе, за да се знае кой взима задачата."); return; }
      if (!taskAssignees(t).includes(me)) { taskSetAssignees(t, [...taskAssignees(t), me]); tSaveTask(t); }
      renderTasks();
    });
    const thk = tr.querySelector("select.t-thick");
    if (thk) thk.addEventListener("change", () => { t.thickness = thk.value; tSaveTask(t); });
    const sel = tr.querySelector(".t-sel");
    if (sel) sel.addEventListener("change", () => {
      if (sel.checked) selectedTasks.add(t.id); else selectedTasks.delete(t.id);
      const c = document.getElementById("bulk-count"); if (c) c.textContent = selectedTasks.size;
    });
    const input = tr.querySelector(".t-today");
    const submit = () => {
      // 🔍 КОНТРОЛ НА КАЧЕСТВОТО — преди всяко отчитане (всяко 3-то с 60 сек.).
      const go = () => {
        if (usesDialog) openProductionDialog(t, input ? input.value : "");
        else logProduction(t, input ? input.value : "");
      };
      if (typeof qcGate === "function") qcGate(go); else go();
    };
    tr.querySelector(".t-add").addEventListener("click", submit);
    if (input) input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
    const edit = tr.querySelector(".t-edit"); if (edit) edit.addEventListener("click", () => editTask(t));
    const fix = tr.querySelector(".t-fix"); if (fix) fix.addEventListener("click", () => fixLogDialog(t));
    const plg = tr.querySelector(".t-prod-log"); if (plg) plg.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); taskProdLogDialog(t); });
    const move = tr.querySelector(".t-move"); if (move) move.addEventListener("click", () => moveTaskWorkshop(t));
    const scrap = tr.querySelector(".t-scrap"); if (scrap) scrap.addEventListener("click", () => openScrapDialog(t));
    const qrb = tr.querySelector(".t-qr"); if (qrb) qrb.addEventListener("click", e => { e.stopPropagation(); if (typeof qrPrintLabels === "function") qrPrintLabels([t]); else alert("QR модулът не е зареден — презареди (F5)."); });
    const del = tr.querySelector(".t-del"); if (del) del.addEventListener("click", () => deleteTask(t));
    const ask = tr.querySelector(".t-ask"); if (ask) ask.addEventListener("click", () => askTaskQuestion(t));
    const qv = tr.querySelector(".t-qview"); if (qv) qv.addEventListener("click", () => { msgFilterTask = t.id; renderMessages(); markMessagesSeen(); });
    const ce = tr.querySelector(".t-comment-edit"); if (ce) ce.addEventListener("click", () => editTaskComment(t));
    const prio = tr.querySelector(".t-prio"); if (prio) prio.addEventListener("click", () => cyclePriority(t));
    tbody.appendChild(tr);
  });

  if (v2abk) abkApplyThumbs();   // 📐 PDF миниатюрите се рендерират лениво след показването

  renderBulkBar(rows, ws);
}

// Сваля показания списък със задачи като Excel (за печат). Спазва текущия
// филтър: избран цех, служител, търсене — и същата подредба като на екрана.
function exportWorkshopTasksExcel() {
  if (typeof XLSX === "undefined") { alert("Excel библиотеката не е заредена. Опитай пак след презареждане."); return; }
  const ws = currentWorkshop();
  const isW = amWorker();
  const worker = isW ? MY_WORKER : (document.getElementById("task-worker-filter").value || "");
  const term = (document.getElementById("task-search").value || "").trim().toLowerCase();
  let rows = TASKS.filter(t => {
    if (t.source && t.source.kind === "extra") return false;
    if (ws === "__mine") { if (!myWorkshops().includes(t.workshop)) return false; }
    else if (ws !== "__all" && t.workshop !== ws) return false;
    if (isW) { const as = taskAssignees(t); if (as.length && !as.includes(MY_WORKER)) return false; }
    else if (worker && !taskHasWorker(t, worker)) return false;
    if (term && !taskSearchHay(t).includes(term)) return false;
    return true;
  });
  const selKey = (sortState.key && SORT_KEYS[sortState.key]) ? sortState.key : "due";
  const f = SORT_KEYS[selKey];
  rows.sort((a, b) => {
    if (selKey !== "priority") { const pa = priLevel(a), pb = priLevel(b); if (pa !== pb) return pb - pa; }
    const va = f(a), vb = f(b);
    if (va < vb) return -1 * sortState.dir;
    if (va > vb) return 1 * sortState.dir;
    return 0;
  });
  if (!rows.length) { alert("Няма задачи за експорт по текущия филтър."); return; }

  const showWs = ws === "__all" || wsIsFamily(ws);
  const head = ["Поръчка №", "Клиент", "Продукт", "Код", "Операция", "Кол-во", "Произв.", "Остатък", "Срок", "Отговорник"];
  if (showWs) head.unshift("Цех");
  const title = "Задачи — " + (ws === "__all" ? "Всички цехове" : (wsIsFamily(ws) ? wsFamilyLabel(ws) : ws)) + (worker ? " · " + worker : "") + " · " + todayStr();
  const aoa = [[title], [], head];
  rows.forEach(t => {
    const qty = Number(t.qty) || 0, prod = Number(t.produced) || 0;
    const r = [
      taskOrderNos(t).join(", "), t.client || "СЕРИЯ", t.product || "", t.code || "", t.operation || "",
      qty || "", prod, Math.max(qty - prod, 0), t.due || "", taskAssignees(t).join(", "),
    ];
    if (showWs) r.unshift(t.workshop || "");
    aoa.push(r);
  });
  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  sheet["!cols"] = (showWs ? [{ wch: 12 }] : []).concat([{ wch: 12 }, { wch: 22 }, { wch: 30 }, { wch: 10 }, { wch: 20 }, { wch: 8 }, { wch: 8 }, { wch: 8 }, { wch: 12 }, { wch: 18 }]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, "Задачи");
  const wsName = (showWs ? "всички" : ws).replace(/[\\\/\?\*\[\]:]/g, "-");
  XLSX.writeFile(wb, `Задачи-${wsName}-${todayStr()}.xlsx`);
}

function renderBulkBar(rows, ws) {
  const bulk = document.getElementById("task-bulk");
  if (amWorker()) { bulk.hidden = true; return; }
  bulk.hidden = false;
  const wsNames = wsWorkersOf(ws);
  const manualRows = rows.filter(isManualTask);
  bulk.innerHTML = `Маркирани: <strong id="bulk-count">${selectedTasks.size}</strong> ·
    Възложи на: <select id="bulk-worker"><option value="">— избери —</option>${wsNames.map(n => `<option>${escapeHtml(n)}</option>`).join("")}</select>
    <button id="bulk-assign" class="btn btn-small btn-primary" title="ЗАМЕНЯ отговорниците на маркираните с избрания">Възложи избраните</button>
    <button id="bulk-assign-add" class="btn btn-small" title="ДОБАВЯ избрания към сегашните отговорници (двама на една задача)">➕ Добави към тях</button>
    <button id="bulk-unassign" class="btn btn-small" title="Маха всички отговорници на маркираните — задачата се връща като свободна">🧹 Освободи</button>
    <label style="font-size:12.5px">Срок: <input type="date" id="bulk-due" style="padding:4px 6px" /></label>
    <button id="bulk-setdue" class="btn btn-small" title="Задава този срок на всички маркирани">📅 Задай срок</button>
    <button id="bulk-selvis" class="btn btn-small">Маркирай показаните (${rows.length})</button>
    <button id="bulk-sel-manual" class="btn btn-small" title="Маркира показаните ръчно въведени задачи (не пуснати от системата)">✋ Маркирай ръчните (${manualRows.length})</button>
    <button id="bulk-clear" class="btn btn-small">Изчисти</button>
    ${PROD_MODE ? `<button id="bulk-print" class="btn btn-small btn-primary" title="Разпечатва маркираните задачи като работен лист за цеха">🖨 Разпечатай маркираните</button>` : ""}
    ${PROD_MODE ? `<button id="bulk-move" class="btn btn-small" title="Мести маркираните задачи в един цех — с възможност правилото да остане завинаги за детайл+операция">🔀 Прехвърли в цех</button>` : ""}
    <button id="bulk-del" class="btn btn-small btn-danger">🗑 Изтрий избраните</button>`;
  bulk.querySelector("#bulk-selvis").addEventListener("click", () => { rows.forEach(t => selectedTasks.add(t.id)); renderTasks(); });
  bulk.querySelector("#bulk-sel-manual").addEventListener("click", () => { manualRows.forEach(t => selectedTasks.add(t.id)); renderTasks(); });
  bulk.querySelector("#bulk-clear").addEventListener("click", () => { selectedTasks.clear(); renderTasks(); });
  bulk.querySelector("#bulk-assign").addEventListener("click", () => assignBulk(bulk.querySelector("#bulk-worker").value));
  bulk.querySelector("#bulk-assign-add").addEventListener("click", () => assignBulk(bulk.querySelector("#bulk-worker").value, true));
  bulk.querySelector("#bulk-unassign").addEventListener("click", unassignBulk);
  bulk.querySelector("#bulk-setdue").addEventListener("click", () => setDueBulk(bulk.querySelector("#bulk-due").value));
  bulk.querySelector("#bulk-del").addEventListener("click", deleteBulk);
  const mv = bulk.querySelector("#bulk-move"); if (mv) mv.addEventListener("click", moveBulkDialog);
  const pr = bulk.querySelector("#bulk-print"); if (pr) pr.addEventListener("click", () => printSelectedTasks(rows));
}

/* 🖨 Работен лист от МАРКИРАНИТЕ задачи — за раздаване в цеха.
   Редът е този от екрана (със сегашната подредба). При няколко цеха се
   разделя на цехове, за да отиде всеки лист където трябва. */
async function printSelectedTasks(visibleRows) {
  if (!selectedTasks.size) { alert("Първо маркирай задачи — с тикчетата отляво или с бутона за маркиране на показаните."); return; }
  const ids = new Set([...selectedTasks].map(String));
  let list = (visibleRows || []).filter(t => ids.has(String(t.id)));
  if (list.length < ids.size) {
    // Маркирани редове, които в момента не се виждат (сменен филтър) — добавяме ги накрая.
    const have = new Set(list.map(t => String(t.id)));
    (TASKS || []).forEach(t => { if (ids.has(String(t.id)) && !have.has(String(t.id))) list.push(t); });
  }
  if (!list.length) { alert("Маркираните задачи вече не съществуват."); return; }

  // Прозорецът се отваря ВЕДНАГА (иначе popup блокерът го спира), QR кодовете
  // се добавят след зареждане на библиотеката — сканират се направо от листа.
  const w = window.open("", "_blank");
  if (!w) { alert("Изскачащият прозорец е блокиран. Разреши popup за сайта."); return; }
  try { w.document.write('<p style="font-family:sans-serif;padding:20px">Подготвям работния лист…</p>'); } catch (e) {}
  let qrOn = false;
  if (typeof qrLibLoad === "function" && list.some(t => t.source && t.source.flow)) {
    try { await qrLibLoad(); qrOn = true; } catch (e) {}
  }

  const opsAll = [...new Set(list.map(t => String(t.operation || "").trim()).filter(Boolean))];
  const wsAll = [...new Set(list.map(t => t.workshop || ""))];
  const title = opsAll.length === 1 ? opsAll[0] : "Задачи за производство";
  const sub = `${wsAll.length === 1 ? "Цех " + (wsAll[0] || "—") : wsAll.length + " цеха"} · ${list.length} задачи · ${typeof erpDMY === "function" ? erpDMY(todayStr()) : todayStr()}`;
  const showWs = wsAll.length > 1;

  const rowH = (t, i) => {
    const qty = Number(t.qty) || 0, prod = Number(t.produced) || 0;
    const rem = Math.max(0, qty - prod);
    const cl = t.client || [...new Set(taskSeriesOrders(t).map(o => (o.client || "").trim()).filter(Boolean))].join(", ") || "СЕРИЯ";
    const nos = taskOrderNos(t);
    const asg = taskAssignees(t);
    const qrCell = (qrOn && t.source && t.source.flow)
      ? `<img src="${qrDataUrl(qrScanUrl(qrRootOf(t).id), 128)}" style="width:16mm;height:16mm;display:block" />`
      : "";
    return `<tr><td>${i + 1}</td>
      <td style="width:17mm;padding:2px">${qrCell}</td>
      <td>${escapeHtml(cl)}${nos.length ? `<br><small>№ ${escapeHtml(nos.join(", "))}</small>` : ""}</td>
      <td class="code">${escapeHtml(t.code || "")}</td>
      <td class="pname">${escapeHtml(t.product || "")}</td>
      <td>${escapeHtml(t.operation || "")}${showWs ? `<br><small>${escapeHtml(t.workshop || "")}</small>` : ""}</td>
      <td class="r">${matQtyFmt(qty)}</td><td class="r">${matQtyFmt(prod)}</td><td class="r"><b>${matQtyFmt(rem)}</b></td>
      <td>${t.due ? (typeof erpDMY === "function" ? erpDMY(t.due) : t.due) : "—"}</td>
      <td>${escapeHtml(asg.join(", "))}</td>
      <td style="width:64px"></td><td style="width:74px"></td></tr>`;
  };
  const head = `<thead><tr><th>№</th><th>QR</th><th>Клиент / заявка</th><th>Код</th><th>Изделие</th><th>Операция${showWs ? " · цех" : ""}</th>
    <th class="r">Кол.</th><th class="r">Готови</th><th class="r">Остават</th><th>Срок</th><th>Възложено на</th><th>Изработени</th><th>Подпис</th></tr></thead>`;

  let body = "";
  if (showWs) {
    const by = {};
    list.forEach(t => (by[t.workshop || "— без цех —"] = by[t.workshop || "— без цех —"] || []).push(t));
    body = Object.keys(by).sort((a, b) => a.localeCompare(b, "bg")).map(w =>
      `<h3>${escapeHtml(w)} <span style="font-weight:400;font-size:13px;color:#555">— ${by[w].length} задачи</span></h3>
       <table>${head}<tbody>${by[w].map(rowH).join("")}</tbody></table>`).join("");
  } else {
    body = `<table>${head}<tbody>${list.map(rowH).join("")}</tbody></table>`;
  }

  const html = `<!doctype html><html lang="bg"><head><meta charset="utf-8"><title>${escapeHtml(title)} — задачи</title>
    <style>body{font-family:Arial,sans-serif;margin:14px 18px;color:#111}
    h1{font-size:20px;margin:0 0 2px}h2{font-size:13px;font-weight:400;color:#555;margin:0 0 10px}
    h3{font-size:15px;margin:14px 0 4px;background:#eef2ff;padding:5px 8px;border-radius:6px}
    table{width:100%;border-collapse:collapse;margin-bottom:10px}
    th,td{border:1px solid #94a3b8;padding:4px 6px;font-size:12px;text-align:left;vertical-align:top}
    th{background:#f1f5f9}td.r,th.r{text-align:right}small{color:#555}
    td.code{font-weight:700;white-space:nowrap}
    td.pname{font-size:13.5px;font-weight:600;min-width:200px}
    .sign{margin-top:14px;font-size:12px;display:flex;gap:40px}
    @page{size:A4 landscape;margin:8mm}@media print{.noprint{display:none}}</style></head><body>
    <div class="noprint" style="text-align:center;margin-bottom:8px"><button onclick="window.print()" style="padding:8px 18px;font-size:14px">🖨 Печат</button></div>
    <h1>${escapeHtml(title)}</h1><h2>${escapeHtml(sub)}</h2>${body}
    <div class="sign"><span>Дал: ................................</span><span>Приел: ................................</span></div>
    </body></html>`;
  try { w.document.open(); w.document.write(html); w.document.close(); w.focus(); } catch (e) { alert("Печатният прозорец се затвори."); }
}

/* 🔀 Групово прехвърляне в цех — за събиране на разпръсната операция.
   „Постоянно" запомня правилото детайл+операция → цех (същото, което пази и
   единичното прехвърляне), затова и следващите заявки тръгват натам. */
async function moveBulkDialog() {
  if (amWorker()) return;
  if (!selectedTasks.size) { alert("Първо маркирай задачите — с тикчетата отляво или с бутона за маркиране на показаните."); return; }
  const ids = [...selectedTasks];
  const list = ids.map(id => (TASKS || []).find(t => String(t.id) === String(id))).filter(Boolean);
  if (!list.length) return;
  const froms = {};
  list.forEach(t => { froms[t.workshop || "— без цех —"] = (froms[t.workshop || "— без цех —"] || 0) + 1; });
  const opsN = [...new Set(list.map(t => opNorm(t.operation)))].length;
  const { wrap, close } = erpDialog(`
    <h3>🔀 Прехвърли ${list.length} задачи в цех</h3>
    <p class="hint" style="margin:-4px 0 8px">Сега са в: ${Object.keys(froms).map(w => `<b>${escapeHtml(w)}</b> (${froms[w]})`).join(" · ")}${opsN > 1 ? ` · <span class="pay-neg">внимание: ${opsN} различни операции</span>` : ""}</p>
    <label class="erp-inline">Нов цех <select id="mb-ws">${workshopList().map(w => `<option>${escapeHtml(w)}</option>`).join("")}</select></label>
    <div style="margin:10px 0 2px">
      <label style="display:block;padding:3px 0"><input type="radio" name="mb-mode" value="perm" checked /> <b>Постоянно</b> — тази операция на тези детайли ще отива там и при следващите заявки</label>
      <label style="display:block;padding:3px 0"><input type="radio" name="mb-mode" value="once" /> Само тези задачи (еднократно)</label>
    </div>
    <div class="erp-dialog-actions"><button class="btn" id="mb-x">Отказ</button><button class="btn btn-primary" id="mb-go">Прехвърли</button></div>`);
  wrap.querySelector("#mb-x").addEventListener("click", close);
  wrap.querySelector("#mb-go").addEventListener("click", async () => {
    const target = wrap.querySelector("#mb-ws").value;
    const perm = (wrap.querySelector('input[name="mb-mode"]:checked') || {}).value !== "once";
    if (!target) return;
    const btn = wrap.querySelector("#mb-go"); btn.disabled = true; btn.textContent = "Прехвърля…";
    for (const t of list) { t.workshop = target; await tSaveTask(t); }
    // Постоянните правила се пишат НАВЕДНЪЖ (иначе по едно четене+запис на задача).
    if (perm) {
      try {
        const { data } = await sb.from("app_config").select("data").eq("id", "erp_detail_routing").maybeSingle();
        const byKey = (data && data.data && data.data.byKey) || {};
        list.forEach(t => {
          const key = (typeof erpDetailRouteKey === "function")
            ? erpDetailRouteKey(t.code, t.product, t.operation)
            : ((t.code || t.product || "") + "¦" + (t.operation || ""));
          byKey[key] = target;
        });
        const { error } = await sb.from("app_config").upsert({ id: "erp_detail_routing", data: { byKey }, updated_at: new Date().toISOString() });
        if (error) alert("Задачите са преместени, но постоянното правило не се записа: " + (error.message || error));
        else if (typeof ERP !== "undefined") ERP.detailRouting = byKey;
      } catch (e) {}
    }
    close();
    selectedTasks.clear();
    renderTasks();
    if (PROD_MODE) renderProdWsBar();
    alert(`✓ ${list.length} задачи са в цех ${target}.` + (perm ? "\nПравилото е запомнено за следващите заявки." : ""));
  });
}

async function deleteBulk() {
  if (amWorker()) return;
  if (!selectedTasks.size) { alert("Първо маркирай задачи — с тикчетата отляво или бутона „✋ Маркирай ръчните\"."); return; }
  const marked = [...selectedTasks].map(id => (TASKS || []).find(x => String(x.id) === String(id))).filter(Boolean);
  const flowOnes = marked.filter(isFlowTask);
  const ids = marked.filter(t => !isFlowTask(t)).map(t => t.id);
  if (!ids.length) {
    alert(`Маркираните ${flowOnes.length} задачи са ПОТОЧНИ (пуснати от заявка) и не се трият оттук.\n\n`
      + `Триенето им къса веригата: следващата операция увисва, а сглобяването спира да чака частта.\n\n`
      + `Вместо това:\n`
      + `• спиране на цялата заявка → ЕРП → Заявки → „↩ Изтегли от производство"\n`
      + `• махане на един ред от екрана → „🗄 Закрий" (обратимо, веригата остава цяла)`);
    return;
  }
  if (!confirm(`Да изтрия ли ${ids.length} ръчни задачи?`
    + (flowOnes.length ? `\n\n⛔ ${flowOnes.length} поточни (от заявка) се ПРОПУСКАТ — те се спират от заявката.` : "")
    + `\n\nТова е необратимо. Ръчните не са в Склад детайли, така че складът не се променя.`)) return;
  let done = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const { error } = await sb.from("tasks").delete().in("id", chunk);
    if (error) { alert("Грешка при изтриване: " + error.message); break; }
    TASKS = TASKS.filter(t => !chunk.includes(t.id));
    done += chunk.length;
  }
  selectedTasks.clear();
  renderTasks();
  alert(`Изтрити ${done} задачи.`);
}

async function assignBulk(worker, addTo) {
  if (amWorker()) return;
  if (!selectedTasks.size) { alert("Първо маркирай задачи с тикчетата отляво."); return; }
  if (!worker) { alert("Избери служител от менюто „Възложи на“."); return; }
  const ids = [...selectedTasks];
  const picked = [];
  for (const id of ids) {
    const t = TASKS.find(x => x.id === id);
    if (!t) continue;
    const cur = taskAssignees(t);
    taskSetAssignees(t, addTo ? [...new Set([...cur, worker])] : [worker]);
    picked.push(t);
  }
  for (let i = 0; i < picked.length; i += 10) await Promise.all(picked.slice(i, i + 10).map(t => tSaveTask(t)));
  selectedTasks.clear();
  renderTasks();
  alert(`${addTo ? "Добавен" : "Възложени"} „${worker}“ ${addTo ? "към" : "на"} ${ids.length} задачи.`);
}
// Маха отговорниците на маркираните (задачата се връща като свободна).
async function unassignBulk() {
  if (amWorker()) return;
  if (!selectedTasks.size) { alert("Първо маркирай задачи с тикчетата отляво."); return; }
  const ids = [...selectedTasks];
  if (!confirm(`Да махна ли отговорниците на ${ids.length} маркирани задачи?`)) return;
  const picked = [];
  for (const id of ids) {
    const t = TASKS.find(x => x.id === id);
    if (t) { taskSetAssignees(t, []); picked.push(t); }
  }
  for (let i = 0; i < picked.length; i += 10) await Promise.all(picked.slice(i, i + 10).map(t => tSaveTask(t)));
  selectedTasks.clear();
  renderTasks();
  alert(`Освободени ${ids.length} задачи.`);
}
// Общ срок на маркираните — за планиране по дни.
async function setDueBulk(due) {
  if (amWorker()) return;
  if (!selectedTasks.size) { alert("Първо маркирай задачи с тикчетата отляво."); return; }
  if (!due) { alert("Избери дата в полето „Срок“."); return; }
  const ids = [...selectedTasks];
  const picked = [];
  for (const id of ids) {
    const t = TASKS.find(x => x.id === id);
    if (t) { t.due = due; picked.push(t); }
  }
  for (let i = 0; i < picked.length; i += 10) await Promise.all(picked.slice(i, i + 10).map(t => tSaveTask(t)));
  selectedTasks.clear();
  renderTasks();
  alert(`Зададен срок ${typeof erpDMY === "function" ? erpDMY(due) : due} на ${ids.length} задачи.`);
}

function todayStr() { return new Date().toISOString().slice(0, 10); }

/* ---------- 📜 Кога и колко е произвеждано (само админи) ---------- */
function taskProdLogDialog(t) {
  const logs = (t.logs || []).slice().reverse();   // най-новите отгоре
  const days = {};
  (t.logs || []).forEach(l => { days[l.date] = (days[l.date] || 0) + (Number(l.qty) || 0); });
  const rows = logs.map(l => `<tr${(Number(l.qty) || 0) < 0 ? ' class="pay-neg"' : ""}>
      <td>${escapeHtml(fmtLogDate ? fmtLogDate(l.date) : l.date)}</td>
      <td>${escapeHtml(l.worker || "—")}</td>
      <td class="num"><b>${Number(l.qty) || 0}</b></td>
      <td class="erp-muted">${escapeHtml(l.note || "")}${l.mOrder ? " · мастер" : ""}</td>
    </tr>`).join("");
  const { wrap, close } = erpDialog(`
    <h3>📜 Отчитания: ${escapeHtml(t.code || "")} ${escapeHtml(t.product || "")}</h3>
    <p class="hint" style="margin:0 0 6px">${escapeHtml(t.operation || "")}${t.workshop ? " · " + escapeHtml(t.workshop) : ""} · произведени <b>${Number(t.produced) || 0}</b> от ${Number(t.qty) || 0} бр. · ${logs.length} ${logs.length === 1 ? "вписване" : "вписвания"}</p>
    <div style="max-height:52vh;overflow:auto">
    <table class="report-table erp-table">
      <thead><tr><th>Дата</th><th>Служител</th><th class="num">Брой</th><th>Бележка</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="4" class="report-empty">Няма вписвания.</td></tr>`}</tbody>
    </table></div>
    <div class="erp-dialog-actions"><button class="btn" id="tpl-close">Затвори</button></div>`);
  wrap.querySelector("#tpl-close").addEventListener("click", close);
}

/* ---------- Чертежи към задача ---------- */
function taskFilesCell(t) {
  const files = t.files || [];
  let links = files.map((f, i) => {
    const x = amWorker() ? "" : `<button class="tf-x" data-i="${i}" title="Премахни">×</button>`;
    return `<span class="tf"><a href="${f.url}" target="_blank" class="dp-file" data-url="${escapeAttr(f.url)}" data-name="${escapeAttr(f.name || "")}" data-type="${escapeAttr(f.type || "")}" data-code="${escapeAttr(t.code || "")}" title="${escapeAttr(f.name)} — посочи за преглед, клик за отваряне">📎</a>${x}</span>`;
  }).join("");
  // Чертежът на бързото изделие (Нестандартни поръчки) — идва с изделието по код.
  const qd = QUICK_DRAW && QUICK_DRAW[String(t.code || "").trim()];
  if (qd) links += `<span class="tf"><a href="${escapeAttr(qd)}" target="_blank" rel="noopener" class="dp-file" data-url="${escapeAttr(qd)}" data-name="${escapeAttr(t.product || "")}" data-code="${escapeAttr(t.code || "")}" title="Чертеж на изделието (от Нестандартни поръчки) — посочи за преглед, клик за отваряне">📄</a></span>`;
  const add = amWorker() ? "" : `<button type="button" class="btn btn-small tf-add">${(files.length || qd) ? "+" : "Прикачи"}</button>`;
  // 🔄 (офис): кламерът е СНИМКА на чертежите от пускането — ако после чертежът
  // на продукта е сменен, тук виси старият/грешният. Бутонът ги презарежда.
  const sync = (amWorker() || !t.code) ? "" : `<button type="button" class="btn btn-small tf-sync" title="Презарежда чертежите от продукта (Склад детайли) за ВСИЧКИ операции на детайла — ако кламерът носи стар или грешен чертеж от пускането">🔄</button>`;
  return (links || (amWorker() ? "—" : "")) + add + sync;
}

/* Презарежда чертежите на задачата (и на всички операции на същия детайл)
   от АКТУАЛНИТЕ продуктови чертежи по кода. Ръчно качените на задачата
   файлове (tasks/…) се запазват. */
async function refreshTaskDrawings(t) {
  const code = String(t.code || "").trim();
  if (!code) { alert("Задачата няма код на детайл — няма откъде да взема чертежа."); return; }
  const { data, error } = await sb.from("products").select("id,drawings").eq("code", code).limit(2);
  if (error) { alert("Грешка при четене на продукта: " + error.message); return; }
  if (!data || !data.length) { alert("Няма продукт с код " + code + " — чертежите не са пипнати."); return; }
  const fresh = (Array.isArray(data[0].drawings) ? data[0].drawings : []).filter(f => f && f.url)
    .map(f => ({ name: f.name, type: f.type, path: f.path, url: f.url }));
  const apply = x => { x.files = (x.files || []).filter(f => String(f.path || "").startsWith("tasks/")).concat(fresh.map(f => ({ ...f }))); };
  apply(t); await tSaveTask(t);
  for (const x of detailFileSiblings(t)) { apply(x); await tSaveTask(x); }
  renderTasks();
  alert(`✅ Чертежите на „${code}" са презаредени от продукта (${fresh.length} ${fresh.length === 1 ? "файл" : "файла"}) — за всички операции на детайла. Ръчно качените на задачата файлове са запазени.`);
}
async function handleTaskFiles(t, files) {
  if (amWorker()) return;
  t.files = t.files || [];
  for (const file of files) {
    const path = `tasks/${t.id}/${Date.now()}-${safeName(file.name)}`;
    const { error } = await sb.storage.from(BUCKET).upload(path, file);
    if (error) { alert("Грешка при качване на „" + file.name + "“: " + error.message); continue; }
    const { data } = sb.storage.from(BUCKET).getPublicUrl(path);
    t.files.push({ name: file.name, type: file.type, path, url: data.publicUrl });
  }
  await tSaveTask(t);
  await propagateDetailFiles(t);   // чертежите пътуват с детайла по операциите
  renderTasks();
}

// Другите операции на СЪЩИЯ детайл (по код) в потока — за да пътуват чертежите
// (напр. закачен на Лазерно рязане да отиде и към Абкант и т.н.).
function detailFileSiblings(t) {
  const src = t && t.source;
  if (!src || !src.flow || !src.code) return [];
  return TASKS.filter(x => x.id !== t.id && x.source && x.source.flow && x.source.code === src.code && !!x.source.stock === !!src.stock);
}
// Придвижва чертежите на задачата към всички операции на същия детайл.
async function propagateDetailFiles(t) {
  for (const x of detailFileSiblings(t)) {
    x.files = x.files || [];
    let changed = false;
    (t.files || []).forEach(f => {
      if (f && f.path && !x.files.some(g => g.path === f.path)) { x.files.push({ ...f }); changed = true; }
    });
    if (changed) await tSaveTask(x);
  }
}
async function removeTaskFile(t, i) {
  if (amWorker()) return;
  const f = (t.files || [])[i];
  if (!f) return;
  const path = f.path;
  // От хранилището се трият САМО файловете, качени НА задачата (tasks/…).
  // Копията „от рецептата" сочат ПРОДУКТОВИЯ чертеж — триенето им от storage
  // чупеше чертежа на продукта в Склад детайли (Данко, 15.10.2026).
  if (path && String(path).startsWith("tasks/")) await sb.storage.from(BUCKET).remove([path]);
  t.files.splice(i, 1);
  await tSaveTask(t);
  // Махаме чертежа и от другите операции на детайла (пътува навсякъде).
  if (path) {
    for (const x of detailFileSiblings(t)) {
      const before = (x.files || []).length;
      x.files = (x.files || []).filter(g => g.path !== path);
      if (x.files.length !== before) await tSaveTask(x);
    }
  }
  renderTasks();
}

async function logProduction(t, qtyVal, extra, opts) {
  const silent = !!(opts && opts.silent);   // мастер режим: без диалози/подсказки
  const add = Number(String(qtyVal == null ? "" : qtyVal).replace(",", "."));
  if (!add || add <= 0) { if (!silent) alert("Въведи брой в полето „днес“."); return; }
  // Поточно производство: операция, която ЧАКА предната, не може да отчете
  // повече от произведеното преди нея. Първата операция (разкрой) може да
  // произведе и повече от нужното за поръчката — излишъкът влиза в Склад детайли.
  if (t.source && t.source.flow && typeof erpFlowAvailable === "function") {
    const gated = t.source.prevKey || (Array.isArray(t.source.gate) && t.source.gate.length);
    if (gated) {
      const map = typeof erpSeriesProduced === "function" ? erpSeriesProduced(TASKS) : {};
      const avail = erpFlowAvailable(t, map);
      if (add > avail) {
        if (!silent) {
          if (avail > 0) {
            alert(`Поточно производство: сега можеш да запишеш най-много ${avail} бр. (толкова са произведени в предната операция).`);
          } else {
            const pend = (typeof erpFlowGatePending === "function") ? erpFlowGatePending(t, map) : [];
            const detail = pend.length ? "\n\nЧака да се завършат:\n" + pend.map(p => `• ${p.code}${p.operation ? " · " + p.operation : ""}: готови ${p.produced}/${p.qty}`).join("\n") : "";
            alert(`Поточно производство: детайлите за тази стъпка още не са готови в предната операция.${detail}\n\nИзчакай съответния цех.`);
          }
        }
        return;
      }
    } else if (!t.source.toStock) {
      const q = Number(t.qty) || 0, pr = Number(t.produced) || 0;
      if (q > 0 && pr + add > q) {
        const over = (pr + add) - q;
        if (!silent && !confirm(`Записваш ${over} бр. повече от нужното за поръчката (${q}).\nИзлишъкът ще влезе в Склад детайли, след като детайлът мине последната операция.\n\nДа продължа ли?`)) return;
      }
    }
  }
  // Материал за рязането: ако не стига за това, което записваш — предупреждаваме
  // (складът ще отиде на минус), но позволяваме (ти преценяваш).
  if (!silent && typeof taskMaterialShort === "function") {
    const ms = taskMaterialShort(t);
    if (ms) {
      const txt = ms.map(m => `• ${m.code ? m.code + " " : ""}${m.name}: налично ${matQtyFmt(m.have)}, липсват ${matQtyFmt(m.short)} ${m.unit || ""}`).join("\n");
      if (!confirm(`⚠ Няма достатъчно материал за оставащото на този детайл:\n${txt}\n\nСкладът за материали ще отиде на минус. Да продължа ли с ${add} бр.?`)) return;
    }
  }
  let worker;
  if (silent) {
    worker = (opts && opts.worker) || t.assignee || "Мастер";
  } else if (opts && opts.worker) {
    // Отчет ОТ ИМЕТО на оператор, който не отчита сам (напр. Бинков, през
    // „Подготовка за производство") — диалозите/гейтовете си работят.
    worker = opts.worker;
  } else if (amWorker()) {
    worker = MY_WORKER;
    if (!taskHasWorker(t, MY_WORKER)) taskSetAssignees(t, [...taskAssignees(t), MY_WORKER]);   // поемаме незаета задача
  } else {
    worker = t.assignee || document.getElementById("task-worker-filter").value;
    if (!worker) worker = prompt("Кой служител?", "") || "";
  }
  t.produced = (Number(t.produced) || 0) + add;
  t.logs = t.logs || [];
  const entry = { date: todayStr(), worker, qty: add, lid: prodLogId() };
  if (extra) Object.assign(entry, extra);   // machine, tPiece, tSheet, tOrder, consumables...
  t.logs.push(entry);
  await tSaveTask(t);
  // Производствен дневник — ВЕЧЕН запис (оцелява триене/изтегляне на задачата).
  await prodLogWrite(t, entry);
  // Последователно производство: ако задачата стана готова — пусни следващата операция.
  if (typeof erpAdvanceSeq === "function") { try { await erpAdvanceSeq(t); } catch (e) { console.error("seq", e); } }
  // Заприходяване в Склад детайли (последна операция: всичкото произведено).
  if (typeof erpFlowStockIn === "function") { try { await erpFlowStockIn(t); } catch (e) { console.error("stock-in", e); } }
  // Изписване на вложените части при сглобяване (толкова, колкото сглобени).
  if (typeof erpFlowConsume === "function") { try { await erpFlowConsume(t); } catch (e) { console.error("consume", e); } }
  // Изписване на материала при рязане (толкова, колкото нарязано).
  if (typeof erpFlowMaterialConsume === "function") { try { await erpFlowMaterialConsume(t); } catch (e) { console.error("mat-consume", e); } }
  // 🎨 Авто-боя: ако този отчет отключи детайли за Бояджийно — отчети ги веднага.
  if (typeof erpAutoPaint === "function") { try { await erpAutoPaint(); } catch (e) {} }
  if (!silent) renderTasks();   // в мастер режим гридът се пре-рисува сам
}

/* ---------- Брак при настройка (връща спешно нарязване към първата операция) ----------
   При настройка на машина (напр. Абкант) първите детайли често излизат брак,
   докато се хване правилното огъване. Операторът сигнализира брака ОЩЕ В НАЧАЛОТО
   (преди да запише годната изработка), за да се нарежат наново липсващите бройки,
   докато серията още върви — не накрая. Механиката:
   1) първата операция на детайла (обикновено Лазери) получава +N бр. и става СПЕШНА;
   2) на текущата операция се записва брак N (изважда се от входа ѝ в потока), така
      че когато допълнителните N дойдат от лазера, тя ги обработва за годни. */

// Първата операция (корен) на веригата на този детайл — следва prevKey нагоре.
function flowChainRoot(t) {
  let cur = t;
  const seen = new Set();
  while (cur && cur.source && cur.source.prevKey && !seen.has(cur.source.seriesKey)) {
    seen.add(cur.source.seriesKey);
    const prev = (TASKS || []).find(x => x.source && x.source.flow && x.source.seriesKey === cur.source.prevKey);
    if (!prev) break;
    cur = prev;
  }
  return cur;
}

function openScrapDialog(t) {
  if (!t.source || !t.source.flow) { alert("Бракът при настройка се отчита само за детайли, пуснати през производството (поток)."); return; }
  const root = flowChainRoot(t);
  const isRoot = root && root.id === t.id;
  const targetTxt = isRoot
    ? `Тази операция е първата — допълнителните бройки ще се добавят към нея (${escapeHtml(t.operation || "")}).`
    : `Ще пусне спешно нарязване към <b>${escapeHtml(root ? (root.operation || "първата операция") : "първата операция")}</b>${root && root.workshop ? ` (цех ${escapeHtml(root.workshop)})` : ""}.`;
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box">
      <h3>⚠ Брак при настройка</h3>
      <div class="pd-task">
        <div><b>Детайл:</b> ${escapeHtml(t.product || "—")}${t.code ? ` <span class="muted">(${escapeHtml(t.code)})</span>` : ""}</div>
        <div><b>Операция:</b> ${escapeHtml(t.operation || "—")}</div>
        ${(Number(t.brak) || 0) > 0 ? `<div class="muted">Досега брак при настройка тук: <b>${Number(t.brak)}</b> бр.</div>` : ""}
      </div>
      <label>Колко детайла са брак при настройка? *<input id="sc-qty" type="number" min="1" step="1" inputmode="numeric" placeholder="напр. 10" /></label>
      <label>Причина / бележка<textarea id="sc-note" rows="2" placeholder="по желание — напр. „настройка на огъването“"></textarea></label>
      <p class="pd-hint">${targetTxt}<br>Бройките ще се нарежат наново, докато серията върви — не се чака края.</p>
      <div class="ask-actions">
        <button id="sc-save" class="btn btn-primary btn-scrap">⚠ Пусни спешно нарязване</button>
        <button id="sc-cancel" class="btn">Отказ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector("#sc-cancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  wrap.querySelector("#sc-save").addEventListener("click", async () => {
    const n = Math.floor(Number(String(wrap.querySelector("#sc-qty").value).replace(",", ".")) || 0);
    if (!n || n <= 0) { alert("Въведи брой брак (по-голям от 0)."); return; }
    const note = (wrap.querySelector("#sc-note").value || "").trim();
    close();
    await reportSetupScrap(t, n, note);
  });
  setTimeout(() => { const q = wrap.querySelector("#sc-qty"); if (q) q.focus(); }, 50);
}

async function reportSetupScrap(t, n, note) {
  n = Math.abs(Math.floor(Number(n) || 0));
  if (!n) return;
  const by = MY_WORKER || t.assignee || "";
  const root = flowChainRoot(t);
  const isRoot = root && root.id === t.id;

  // 1) Записваме брака на текущата операция (за проследяване + за потока).
  t.brakLog = t.brakLog || [];
  t.brakLog.push({ date: todayStr(), by, qty: n, note: note || "", toOp: root ? (root.operation || "") : "" });
  if (!isRoot) t.brak = (Number(t.brak) || 0) + n;   // коренът вместо brak си вдига qty

  // 2) Първата операция реже допълнителните бройки — спешно.
  if (root) {
    root.qty = (Number(root.qty) || 0) + n;
    root.priority = 2;                                // СПЕШНО
    root.brakNeed = (Number(root.brakNeed) || 0) + n; // за индикатор в списъка
    root.urgentAck = false;                           // нов брак → алармата пищи наново
    root.brakReqs = root.brakReqs || [];
    root.brakReqs.push({ date: todayStr(), from: t.operation || "", code: t.code || "", qty: n, by, note: note || "" });
    root.comment = `⚠ БРАК при настройка на „${t.operation || ""}“ — спешно допълнително нарязване: общо +${root.brakNeed} бр.`;
    if (!isRoot) await tSaveTask(root);
  }
  await tSaveTask(t);   // ако root === t, това записва и двете промени
  renderTasks();
  alert(`Отбелязах ${n} бр. брак при настройка.\n`
    + (root && !isRoot
      ? `Пуснах спешно нарязване на още ${n} бр. към „${root.operation || "първата операция"}“${root.workshop ? " (цех " + root.workshop + ")" : ""}. Ще дойдат, докато серията върви.`
      : `Добавих още ${n} бр. към тази операция (спешно).`));
}

/* ---------- Допълнителна дейност (извън стандартната работа) ----------
   Служителят ЗАПИСВА извънредна дейност (описание + време). Записът се пази
   като лог в скрита задача „Допълнителна дейност" за цеха и се показва във
   „Времена" (collectTimeRows го включва по полето activity/tOrder). */
// Прехвърля операция от цех в цех (само админ). Еднократно (само тази задача)
// или постоянно (тази операция на този детайл винаги отива в избрания цех).
function moveTaskWorkshop(t) {
  if (amWorker()) return;
  const detail = (t.code ? t.code + " " : "") + (t.product || "");
  const op = t.operation || "(операция)";
  const cur = t.workshop || "";
  const wss = (typeof TASK_DEFAULT_WORKSHOPS !== "undefined" && TASK_DEFAULT_WORKSHOPS.length)
    ? TASK_DEFAULT_WORKSHOPS
    : ["Лазери", "CNC цех", "Преси", "Абкант", "Заваръчно", "Занитване", "Бояджийно", "Заготовки", "Сглобяване", "Опаковане/Експедиция"];
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box pd-box">
      <h3>🔀 Прехвърли в цех</h3>
      <p class="pd-hint">Детайл: <b>${escapeHtml(detail)}</b><br>Операция: <b>${escapeHtml(op)}</b><br>Сега в цех: <b>${escapeHtml(cur)}</b></p>
      <label>Нов цех
        <select id="mv-ws">${wss.map(w => `<option ${w === cur ? "selected" : ""}>${escapeHtml(w)}</option>`).join("")}</select>
      </label>
      <div class="mv-mode">
        <label class="mv-radio"><input type="radio" name="mv-mode" value="perm" checked /> <span><b>Постоянно</b> — тази операция на този детайл винаги ще отива в избрания цех (и при следващи заявки)</span></label>
        <label class="mv-radio"><input type="radio" name="mv-mode" value="once" /> <span>Само тази задача (еднократно)</span></label>
      </div>
      <div class="ask-actions">
        <button id="mv-save" class="btn btn-primary">Прехвърли</button>
        <button id="mv-cancel" class="btn">Отказ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector("#mv-cancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  wrap.querySelector("#mv-save").addEventListener("click", async () => {
    const target = wrap.querySelector("#mv-ws").value;
    const mode = (wrap.querySelector('input[name="mv-mode"]:checked') || {}).value || "perm";
    if (!target) { alert("Избери цех."); return; }
    if (target === cur && mode === "once") { close(); return; }
    const btn = wrap.querySelector("#mv-save"); btn.disabled = true; btn.textContent = "Прехвърля…";
    // 1) Местим текущата задача в избрания цех.
    t.workshop = target;
    await tSaveTask(t);
    // 2) Постоянно: запомняме правилото за детайл+операция.
    if (mode === "perm" && typeof erpSaveDetailRoute === "function") {
      const key = (typeof erpDetailRouteKey === "function")
        ? erpDetailRouteKey(t.code, t.product, t.operation)
        : ((t.code || t.product || "") + "¦" + (t.operation || ""));
      const err = await erpSaveDetailRoute(key, target);
      if (err) alert("Задачата е преместена, но постоянното правило не се записа: " + (err.message || err));
    }
    close();
    renderTasks();
  });
}

function openExtraActivityDialog() {
  const worker = amWorker() ? MY_WORKER : (document.getElementById("task-worker-filter").value || "");
  if (amWorker() && !worker) { alert("Първо избери кой си (горе)."); return; }
  const ws = currentWorkshop();
  const wsName = (ws === "__all" || wsIsFamily(ws)) ? ((typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.workshop) || "") : ws;
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box pd-box">
      <h3>➕ Допълнителна дейност</h3>
      <p class="pd-hint">Запиши дейност, различна от стандартната ти работа.${wsName ? ` Цех: <b>${escapeHtml(wsName)}</b>.` : ""}</p>
      <label>Описание на дейността *<textarea id="ea-desc" rows="3" placeholder="Какво направи?"></textarea></label>
      <label>Време *
        <span class="pd-time">
          <input id="ea-time" type="number" min="0" step="any" inputmode="decimal" placeholder="0" />
          <select id="ea-unit"><option value="min" selected>мин</option><option value="hour">час</option><option value="sec">сек</option></select>
        </span>
      </label>
      ${!amWorker() ? `<label>Служител<input id="ea-worker" type="text" value="${escapeAttr(worker)}" placeholder="Име" /></label>` : ""}
      <div class="ask-actions">
        <button id="ea-save" class="btn btn-primary">Запиши</button>
        <button id="ea-cancel" class="btn">Отказ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector("#ea-cancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  setTimeout(() => { const d = wrap.querySelector("#ea-desc"); if (d) d.focus(); }, 50);
  wrap.querySelector("#ea-save").addEventListener("click", async () => {
    const desc = (wrap.querySelector("#ea-desc").value || "").trim();
    const v = Number(String(wrap.querySelector("#ea-time").value || "").replace(",", "."));
    const unit = wrap.querySelector("#ea-unit").value;
    const w = amWorker() ? worker : ((wrap.querySelector("#ea-worker") && wrap.querySelector("#ea-worker").value.trim()) || worker);
    if (!desc) { alert("Опиши дейността."); return; }
    if (!(v > 0)) { alert("Въведи време."); return; }
    if (!w) { alert("Кой служител?"); return; }
    const sec = Math.round(v * (unit === "hour" ? 3600 : unit === "min" ? 60 : 1));
    const btn = wrap.querySelector("#ea-save"); btn.disabled = true; btn.textContent = "Записва…";
    await saveExtraActivity(desc, sec, w, wsName);
    close();
  });
}
async function saveExtraActivity(desc, sec, worker, wsName) {
  const log = { date: todayStr(), worker, qty: 0, tOrder: { sec }, activity: desc };
  let t = TASKS.find(x => x.source && x.source.kind === "extra" && (x.workshop || "") === (wsName || ""));
  if (t) {
    t.logs = t.logs || []; t.logs.push(log);
    await tSaveTask(t);
  } else {
    const data = {
      workshop: wsName || "", client: "", product: "", code: "", operation: "Допълнителна дейност",
      qty: 0, produced: 0, due: "", assignee: "", logs: [log], files: [], createdAt: new Date().toISOString(),
      source: { kind: "extra" },
    };
    const { data: ins, error } = await sb.from("tasks").insert({ data }).select().single();
    if (error) { alert("Грешка при запис: " + error.message); return; }
    TASKS.unshift({ ...ins.data, id: ins.id });
  }
  alert("Записано ✓ Благодаря!");
  renderTasks();
}

// Задължителен прозорец за машина + времена (полетата може да зависят от машината)
function openProductionDialog(t, qtyPrefill) {
  // Персонален Отчетен прозорец (по служител) има предимство пред настройката на цеха.
  const wname = MY_WORKER || t.assignee || "";
  let wcfg = (FIELDS_BY_WORKER && FIELDS_BY_WORKER[wname]) || {};
  if (wcfg.byWorkshop) wcfg = wcfg.byWorkshop[t.workshop] || wcfg.byWorkshop["*"] || {};
  const byMachine = wcfg.byMachine || null;

  // Машини: масив → избор; ключовете на byMachine; false/[] → без поле; иначе по цеха (текст).
  let machines;
  if ("machines" in wcfg) machines = wcfg.machines;
  else if (byMachine) machines = Object.keys(byMachine);
  else machines = MACHINES_BY_WORKSHOP[t.workshop] || null;
  const hasMachineSelect = Array.isArray(machines) && machines.length > 0;
  const noMachine = machines === false || (Array.isArray(machines) && machines.length === 0);
  const machineField = hasMachineSelect
    ? `<select id="pd-machine"><option value="">— избери машина —</option>${machines.map(m => `<option>${escapeHtml(m)}</option>`).join("")}</select>`
    : (noMachine ? "" : `<input id="pd-machine" type="text" placeholder="На коя машина работи?" />`);

  // Конфигурация на полетата според избраната машина (byMachine) или базова.
  function cfgFor(machine) {
    let c = wcfg;
    if (byMachine && machine && byMachine[machine]) c = Object.assign({}, wcfg, byMachine[machine]);
    const timeFields = c.timeFields || TIME_FIELDS_BY_WORKSHOP[t.workshop] || [
      { key: "tPiece", label: "Време за 1 брой", unit: "sec" },
      { key: "tOrder", label: "Време за цялата поръчка", unit: "min" },
    ];
    const qtyLabel = c.qtyLabel || "Брой произведени сега";
    const countFields = c.countFields || [];
    const extraFields = (c.extraFields || EXTRA_FIELDS_BY_WORKSHOP[t.workshop] || []).slice();
    if (!extraFields.some(f => f.key === "specific") && NO_SPECIFIC_WORKSHOP.indexOf(t.workshop) === -1) {
      extraFields.push({ key: "specific", label: "Специфична работа (накратко — ако е различна от обичайното)", required: false });
    }
    return { timeFields, qtyLabel, countFields, extraFields };
  }
  const countRow = (f) => `
    <label>${escapeHtml(f.label)} *<input id="pd-c-${f.key}" type="number" min="0" step="1" inputmode="numeric" placeholder="0" /></label>`;
  const timeRow = (f, labelOverride) => `
    <label>${escapeHtml(labelOverride || f.label)}
      <span class="pd-time">
        <input id="pd-${f.key}-v" type="number" min="0" step="any" inputmode="decimal" placeholder="0" />
        <select id="pd-${f.key}-u">
          <option value="sec" ${f.unit === "sec" ? "selected" : ""}>сек</option>
          <option value="min" ${f.unit === "min" ? "selected" : ""}>мин</option>
          <option value="hour" ${f.unit === "hour" ? "selected" : ""}>час</option>
        </select>
      </span>
    </label>`;
  const textRow = (f) => `
    <label>${escapeHtml(f.label)}${f.required ? " *" : ""}
      <textarea id="pd-x-${f.key}" rows="2" placeholder="${f.required ? "" : "по желание"}"></textarea>
    </label>`;
  function fieldsHtml(machine, qtyValue) {
    const qLbl = (cfgFor(machine).qtyLabel);
    const qtyInput = `<label>${escapeHtml(qLbl)} *<input id="pd-qty" type="number" min="0" step="any" inputmode="decimal" value="${escapeAttr(String(qtyValue || ""))}" /></label>`;
    if (byMachine && !machine) {
      return qtyInput + `<p class="pd-hint">Избери машина, за да се покажат полетата за записване.</p>`;
    }
    const c = cfgFor(machine);
    const mLabels = MACHINE_TIME_LABELS[machine] || {};
    return c.countFields.map(countRow).join("")
      + qtyInput
      + (c.timeFields.length ? `<p class="pd-hint">⏱ Попълни поне едно от времената (другите може да оставиш празни):</p>` : "")
      + c.timeFields.map(f => timeRow(f, mLabels[f.key])).join("")
      + c.extraFields.map(textRow).join("");
  }

  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box pd-box">
      <h3>⏱ Записване на изработката</h3>
      <div class="pd-task">
        <div><b>Клиент:</b> ${escapeHtml(t.client || "СЕРИЯ")}</div>
        <div><b>Продукт:</b> ${escapeHtml(t.product || "—")}${t.code ? ` <span class="muted">(${escapeHtml(t.code)})</span>` : ""}</div>
        ${t.operation ? `<div><b>Операция:</b> ${escapeHtml(t.operation)}</div>` : ""}
        ${(function () { const pr = flowDetailProgress(t); return pr ? `<div class="pd-ops">🔢 Брой операции по изделието: <b>${pr.total}</b> · сега операция <b>${pr.step}</b> · готово <b>${pr.pct}%</b></div>` : ""; })()}
        ${(t.comment || "").trim() ? `<div class="pd-comment">💬 Коментар: ${escapeHtml(t.comment)}</div>` : ""}
      </div>
      ${machineField ? `<label>Машина *${machineField}</label>` : ""}
      <div id="pd-fields">${fieldsHtml("", qtyPrefill)}</div>
      <div class="ask-actions">
        <button id="pd-save" class="btn btn-primary">Запиши изработката</button>
        <button id="pd-cancel" class="btn">Отказ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector("#pd-cancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });

  const machineSel = wrap.querySelector("#pd-machine");
  const fieldsBox = wrap.querySelector("#pd-fields");
  const rebuild = () => {
    const m = (machineSel && machineSel.value) || "";
    const cur = (wrap.querySelector("#pd-qty") || {}).value || qtyPrefill || "";
    fieldsBox.innerHTML = fieldsHtml(m, cur);
  };
  if (machineSel) machineSel.addEventListener("change", rebuild);

  wrap.querySelector("#pd-save").addEventListener("click", async () => {
    // Машината е задължителна само когато има списък (падащо меню); при
    // цехове без машини полето е свободен текст и е по желание.
    const machineRequired = machineSel && machineSel.tagName === "SELECT";
    const machine = (machineSel && machineSel.value || "").trim();
    if (machineRequired && !machine) { alert("Избери машина."); return; }
    const c = cfgFor(machine);
    const qty = Number(String(wrap.querySelector("#pd-qty").value).replace(",", "."));
    if (!qty || qty <= 0) { alert("Въведи " + c.qtyLabel.toLowerCase() + "."); return; }
    const extra = {};
    if (machine) extra.machine = machine;
    for (const f of c.countFields) {
      const cv = Number(String(wrap.querySelector("#pd-c-" + f.key).value).replace(",", "."));
      if (!cv || cv <= 0) { alert("Въведи „" + f.label + "“."); return; }
      extra[f.key] = cv;
    }
    let timeCount = 0;
    for (const f of c.timeFields) {
      const v = Number(String(wrap.querySelector("#pd-" + f.key + "-v").value).replace(",", "."));
      const unit = wrap.querySelector("#pd-" + f.key + "-u").value;
      const mult = unit === "hour" ? 3600 : (unit === "min" ? 60 : 1);
      const sec = v > 0 ? Math.round(v * mult) : 0;
      if (sec) { extra[f.key] = { v, unit, sec }; timeCount++; }
    }
    if (c.timeFields.length && timeCount === 0) { alert("Попълни поне едно от полетата за време."); return; }
    for (const f of c.extraFields) {
      const el = wrap.querySelector("#pd-x-" + f.key);
      const val = (el && el.value || "").trim();
      if (f.required && !val) { alert("Попълни „" + f.label + "“."); return; }
      if (val) extra[f.key] = val;
    }
    close();
    await logProduction(t, qty, extra);
  });
  setTimeout(() => { const m = wrap.querySelector("#pd-machine"); if (m) m.focus(); }, 50);
}

async function editTask(t) {
  if (amWorker()) return;
  t.client = prompt("Клиент:", t.client || "") ?? t.client;
  t.product = prompt("Продукт:", t.product || "") ?? t.product;
  t.operation = prompt("Операция:", t.operation || "") ?? t.operation;
  const q = prompt("Количество:", t.qty || "");
  if (q !== null) t.qty = q;
  t.due = prompt("Срок (текст):", t.due || "") ?? t.due;
  // Смяна на цех (за да се пренасочи сгрешена при миграцията задача към правилния цех).
  const wsIn = prompt("Цех (напиши точно):\n" + workshopList().join(", "), t.workshop || "");
  if (wsIn !== null) {
    const w = wsIn.trim();
    if (w && w !== t.workshop) {
      if (workshopList().indexOf(w) === -1 && !confirm(`„${w}" не е в списъка с цехове. Да го запиша ли все пак?`)) {
        // остава старият цех
      } else {
        t.workshop = w;
        taskSetAssignees(t, []);   // нулираме отговорниците — старите са от друг цех
      }
    }
  }
  await tSaveTask(t);
  renderTasks();
}

async function deleteTask(t) {
  if (amWorker()) return;
  // ⛔ Поточна задача НЕ се трие: тя е брънка от веригата на заявката.
  // Триенето къса връзките (следващата операция увисва на 0, а сглобяването
  // спира да чака липсващата част) и оставя движенията ѝ в склада.
  if (isFlowTask(t)) { flowTaskCloseDialog(t); return; }
  if (!confirm("Изтриване на задачата?")) return;
  const { error } = await sb.from("tasks").delete().eq("id", t.id);
  if (error) { alert("Грешка: " + error.message); return; }
  TASKS = TASKS.filter(x => x.id !== t.id);
  renderTasks();
}

async function deleteWorkshop(ws) {
  if (amWorker()) return;
  const inWs = TASKS.filter(t => t.workshop === ws);
  const flowN = inWs.filter(isFlowTask).length;
  if (flowN) { alert(`Цех „${ws}" има ${flowN} ПОТОЧНИ задачи (от заявки) — не може да се изтрие.\n\nПърво спри или довърши заявките (ЕРП → Заявки → „↩ Изтегли от производство").`); return; }
  const ids = inWs.map(t => t.id);
  if (!confirm(`Да изтрия цех „${ws}“ и неговите ${ids.length} задачи?`)) return;
  for (let i = 0; i < ids.length; i += 100) {
    const { error } = await sb.from("tasks").delete().in("id", ids.slice(i, i + 100));
    if (error) { alert("Грешка: " + error.message); return; }
  }
  delete WORKERS[ws];
  await tSaveWorkers();
  let rolesChanged = false;
  Object.keys(ROLES.byEmail || {}).forEach(e => {
    if (ROLES.byEmail[e].workshop === ws) { delete ROLES.byEmail[e]; rolesChanged = true; }
  });
  if (rolesChanged) await tSaveRoles();
  await tLoadTasks();
  renderWorkshopSelect(); renderWorkerFilter(); renderWorkers();
  alert(`Цех „${ws}“ е изтрит.`);
}

async function clearWorkshopTasks() {
  if (amWorker()) return;
  const ws = currentWorkshop();
  if (ws === "__all") { alert("Първо избери конкретен цех от менюто горе."); return; }
  const allWs = TASKS.filter(t => t.workshop === ws);
  const list = allWs.filter(t => !isFlowTask(t));
  const flowN = allWs.length - list.length;
  if (!allWs.length) { alert("Няма задачи за цех „" + ws + "“."); return; }
  if (!list.length) { alert(`Всички ${flowN} задачи на „${ws}" са ПОТОЧНИ (от заявки) и не се трият оттук — спират се от заявката („↩ Изтегли от производство").`); return; }
  if (!confirm(`Да изтрия ли ${list.length} РЪЧНИ задачи за цех „${ws}“?`
    + (flowN ? `\n\n⛔ ${flowN} поточни се пропускат — те се спират от заявката.` : "")
    + `\n\n(Вписаното производство за ръчните също се изтрива.)`)) return;
  const ids = list.map(t => t.id);
  const paths = list.flatMap(t => (t.files || []).map(f => f.path)).filter(Boolean);
  if (paths.length) await sb.storage.from(BUCKET).remove(paths);
  for (let i = 0; i < ids.length; i += 100) {
    const { error } = await sb.from("tasks").delete().in("id", ids.slice(i, i + 100));
    if (error) { alert("Грешка при изтриване: " + error.message); break; }
  }
  await tLoadTasks();
  renderTasks();
  alert(`Готово — изтрити ${ids.length} задачи за „${ws}“.`);
}

async function addTaskManual() {
  if (amWorker()) return;
  let ws = currentWorkshop();
  if (ws === "__all") ws = workshopList()[0];
  const t = {
    workshop: ws, client: "", product: "", code: "", operation: "",
    qty: "", produced: 0, due: "", assignee: "", logs: [], createdAt: new Date().toISOString(),
  };
  const { data, error } = await sb.from("tasks").insert({ data: t }).select().single();
  if (error) { alert("Грешка: " + error.message); return; }
  const nt = { ...data.data, id: data.id };
  TASKS.unshift(nt);
  renderTasks();
  editTask(nt);
}

/* ---------- Импорт от ERP (Excel) ---------- */
async function importERP(file) {
  if (amWorker()) return;
  if (typeof XLSX === "undefined") { alert("Библиотеката за Excel не се зареди. Опресни и опитай пак."); return; }
  let wb;
  try {
    const buf = await file.arrayBuffer();
    wb = XLSX.read(buf, { type: "array" });
  } catch (e) { alert("Не може да се прочете файлът: " + e.message); return; }

  const newTasks = [];
  let skipped = 0;
  wb.SheetNames.forEach(sheetName => {
    const ws = mapSheetToWorkshop(sheetName);
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: "" });
    const header = (rows[0] || []).map(h => String(h || "").toLowerCase().trim());
    const find = (re, not) => header.findIndex(h => re.test(h) && !(not && not.test(h)));

    const ci = find(/клиент/);
    let pi = header.findIndex(h => h === "продукт");
    if (pi < 0) pi = find(/продукт|изделие|деталий|детайл/, /код/);
    const codei = find(/код|артикулен/);
    const opi = find(/операц|артикул/, /код|артикулен/);
    const qi = find(/количество|^кол/);
    const prodi = find(/произвед|изработен/);
    const duei = find(/срок|спедиц/);
    const ai = find(/служ|отговор/);

    // Лист без разпознати колони (клиент/продукт) — пропускаме (напр. „Bizzio Export“)
    if (ci < 0 && pi < 0) { skipped++; return; }

    const val = (r, i) => (i >= 0 && r[i] != null ? String(r[i]).trim() : "");
    rows.slice(1).forEach(r => {
      const client = val(r, ci);
      const product = val(r, pi);
      const operation = val(r, opi);
      const qty = qi >= 0 && r[qi] !== "" ? Number(r[qi]) || 0 : "";
      const produced = prodi >= 0 && r[prodi] !== "" ? Number(r[prodi]) || 0 : 0;
      const due = val(r, duei);
      const code = val(r, codei);
      const assignee = val(r, ai);
      if (!product && !client && !qty) return; // празен ред
      newTasks.push({
        workshop: ws, client, product, code, operation,
        qty, produced, due, assignee, logs: [], files: [], createdAt: new Date().toISOString(),
      });
      if (assignee && !/^\d+([.,]\d+)?$/.test(assignee) &&
          !(WORKERS[ws] || []).some(n => n.toLowerCase() === assignee.toLowerCase())) {
        WORKERS[ws] = WORKERS[ws] || [];
        WORKERS[ws].push(assignee);
      }
    });
    if (!WORKERS[ws]) WORKERS[ws] = [];
  });

  if (!newTasks.length) { alert("Във файла няма редове за импорт."); return; }

  const shopsInFile = [...new Set(newTasks.map(t => t.workshop))];
  if (!confirm(
    `Намерени са ${newTasks.length} нови задачи за ${shopsInFile.length} цех(а):\n${shopsInFile.join(", ")}.\n\n` +
    `Те ще се ДОБАВЯТ към съществуващите. Нищо старо НЕ се изтрива.\n\nПродължи?`)) return;

  // САМО добавяне — старите задачи НЕ се пипат. Вмъкване на партиди по 200.
  for (let i = 0; i < newTasks.length; i += 200) {
    const chunk = newTasks.slice(i, i + 200).map(t => ({ data: t }));
    const { error } = await sb.from("tasks").insert(chunk);
    if (error) { alert("Грешка при импорт: " + error.message); break; }
  }
  await tSaveWorkers();
  await tLoadTasks();
  renderWorkshopSelect(); renderWorkerFilter(); renderTasks();
  alert(`Готово! Добавени ${newTasks.length} нови задачи (старите са запазени).`);
}

/* ---------- Служители ---------- */
function toggleWorkers() {
  const v = document.getElementById("workers-view");
  if (!v.hidden) { showSub("tasks"); renderTasks(); return; }
  renderWorkers();
}
function renderWorkers() {
  showSub("workers");
  const v = document.getElementById("workers-view");
  v.innerHTML = `<div class="workers-head"><h3>Служители по цехове</h3>
    <button id="w-add-shop" class="btn btn-small">+ Нов цех</button>
    <button id="w-back" class="btn btn-small">← Назад</button></div>
    <p class="msg-hint">💡 След като добавиш нов служител, кажи на Клод да му направи <strong>Отчетен прозорец</strong> (машини и полета за отчитане).</p>
    <div id="workers-list"></div>`;
  v.querySelector("#w-back").addEventListener("click", () => { showSub("tasks"); renderTasks(); });
  v.querySelector("#w-add-shop").addEventListener("click", async () => {
    const name = prompt("Име на нов цех:", "");
    if (!name) return;
    if (!WORKERS[name]) WORKERS[name] = [];
    await tSaveWorkers(); renderWorkers(); renderWorkshopSelect();
  });

  const list = v.querySelector("#workers-list");
  workshopList().forEach(ws => {
    const box = document.createElement("div");
    box.className = "worker-shop";
    const names = WORKERS[ws] || [];
    const wsEmail = emailForWorkshop(ws);
    const isDefault = TASK_DEFAULT_WORKSHOPS.includes(ws);
    box.innerHTML = `<h4>${escapeHtml(ws)} ${isDefault ? "" : `<button class="btn btn-small btn-danger del-shop">🗑 Изтрий цеха</button>`}</h4>
      <div class="worker-chips">${names.map((n, i) =>
        `<span class="chip">${escapeHtml(n)} <button data-i="${i}" class="chip-x">×</button></span>`).join("") || "<em>няма</em>"}</div>
      <div class="worker-add"><input type="text" placeholder="Име на служител" /><button class="btn btn-small">+ Добави</button></div>
      <div class="ws-access">🔐 Имейл за вход (цех): <input type="text" class="ws-email" value="${escapeAttr(wsEmail)}" placeholder="напр. ${slugWs(ws)}@danko.local" /></div>`;
    const delShop = box.querySelector(".del-shop");
    if (delShop) delShop.addEventListener("click", () => deleteWorkshop(ws));
    const emailInp = box.querySelector(".ws-email");
    emailInp.addEventListener("change", async () => {
      await setWorkshopEmail(ws, emailInp.value.trim());
    });
    box.querySelectorAll(".chip-x").forEach(btn => btn.addEventListener("click", async () => {
      WORKERS[ws].splice(Number(btn.dataset.i), 1); await tSaveWorkers(); renderWorkers();
    }));
    const inp = box.querySelector(".worker-add input");
    const addFn = async () => {
      const n = inp.value.trim(); if (!n) return;
      if ((WORKERS[ws] || []).some(x => x.toLowerCase() === n.toLowerCase())) {
        alert("„" + n + "“ вече е в този цех."); inp.value = ""; return;
      }
      WORKERS[ws].push(n); await tSaveWorkers(); renderWorkers();
    };
    box.querySelector(".worker-add button").addEventListener("click", addFn);
    inp.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); addFn(); } });
    list.appendChild(box);
  });
}

/* ---------- Отчет ---------- */
function toggleReport() {
  const v = document.getElementById("report-view");
  if (!v.hidden) { showSub("tasks"); renderTasks(); return; }
  if (typeof renderProdReport === "function") renderProdReport(); else renderReportUI();
}
function renderReportUI() {
  showSub("report");
  const today = new Date().toISOString().slice(0, 10);
  const monthAgo = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const v = document.getElementById("report-view");
  v.innerHTML = `<div class="workers-head"><h3>Отчет за произведеното</h3>
    <button id="r-back" class="btn btn-small">← Назад</button></div>
    <div class="report-filters">
      От <input type="date" id="r-from" value="${monthAgo}" />
      до <input type="date" id="r-to" value="${today}" />
      <button id="r-go" class="btn btn-small btn-primary">Покажи</button>
    </div>
    <div id="report-out"></div>
    <div id="painting-reports"></div>`;
  v.querySelector("#r-back").addEventListener("click", () => { showSub("tasks"); renderTasks(); });
  v.querySelector("#r-go").addEventListener("click", computeReport);
  computeReport();
  loadPaintingReports();
}
function computeReport() {
  const from = document.getElementById("r-from").value;
  const to = document.getElementById("r-to").value;
  const byWorker = {}, byShop = {};
  TASKS.forEach(t => {
    (t.logs || []).forEach(l => {
      if (from && l.date < from) return;
      if (to && l.date > to) return;
      if (typeof reportWorkerOk === "function" && !reportWorkerOk(l.worker)) return;
      const w = l.worker || "(без име)";
      byWorker[w] = byWorker[w] || { qty: 0, shop: t.workshop };
      byWorker[w].qty += Number(l.qty) || 0;
      byShop[t.workshop] = (byShop[t.workshop] || 0) + (Number(l.qty) || 0);
    });
  });
  const out = document.getElementById("report-out");
  const wRows = Object.entries(byWorker).sort((a, b) => b[1].qty - a[1].qty);
  const sRows = Object.entries(byShop).sort((a, b) => b[1] - a[1]);
  out.innerHTML = `
    <h4>По служител</h4>
    <table class="report-table"><thead><tr><th>Служител</th><th>Цех</th><th class="num">Произведено</th></tr></thead>
    <tbody>${wRows.map(([w, d]) => `<tr><td>${escapeHtml(w)}</td><td>${escapeHtml(d.shop)}</td><td class="num">${d.qty}</td></tr>`).join("") || `<tr><td colspan="3" class="report-empty">Няма данни за периода.</td></tr>`}</tbody></table>
    <h4 style="margin-top:18px">По цех</h4>
    <table class="report-table"><thead><tr><th>Цех</th><th class="num">Произведено</th></tr></thead>
    <tbody>${sRows.map(([s, q]) => `<tr><td>${escapeHtml(s)}</td><td class="num">${q}</td></tr>`).join("") || `<tr><td colspan="2" class="report-empty">Няма данни за периода.</td></tr>`}</tbody></table>`;
}

/* ---------- Връзка „Склад Боя“ (прахово по снимка, Версия 2) → Бояджийно ----------
   Бояджията отчита боядисани бройки по снимка в отделната страница
   boya-rachna (ред 'paint_journal' в app_config). Тъй като предходните
   операции (лазер/преси/абкант/заварки) може да НЕ са отчетени, отчитането
   на боята е независимо. Тук, в основното приложение (при админ), всеки още
   неприложен запис се разнася към НАЙ-СТАРАТА чакаща задача „Бояджийно“ със
   същия код: увеличава produced, добавя ред в logs и вечен production_log,
   и се маркира applied в дневника (запазва се и там — двойно, за проследимост).
   Заобикаля поточния гейт (за разлика от logProduction), защото Склад Боя е
   независим отчет. */
function pjKey(r) { return r && (r.jid || [r.at || "", r.code || "", r.qty || "", r.by || ""].join("|")); }
// Връзката „Склад Боя“ → Бояджийно е ПАУЗИРАНА (по желание на Данко, 08.09.2026):
// днес всичко влиза САМО в Склад Боя и НЕ се отчита никъде другаде по системата.
// За да се включи разнасянето към задачите пак — сложи PAINT_LINK_ENABLED = true.
const PAINT_LINK_ENABLED = false;
async function reconcilePaintJournal() {
  if (!PAINT_LINK_ENABLED) return;                                   // само Склад Боя днес
  if (typeof sb === "undefined" || !sb || !Array.isArray(TASKS)) return;
  if (typeof amWorker === "function" && amWorker()) return;   // само админ разнася отчетите
  if (reconcilePaintJournal._busy) return;
  reconcilePaintJournal._busy = true;
  try {
    const { data } = await sb.from("app_config").select("*").eq("id", "paint_journal").maybeSingle();
    const list = (data && data.data && Array.isArray(data.data.list)) ? data.data.list : [];
    const marks = {};   // pjKey -> applied маркер
    for (const r of list) {
      if (!r || r.applied) continue;
      const iso = new Date().toISOString();
      const key = pjKey(r);
      const qty = Math.floor(Number(r.qty) || 0);
      const code = String(r.code || "").trim();
      if (qty <= 0) { marks[key] = { skipped: "no-qty", at: iso }; continue; }
      if (!code) { marks[key] = { skipped: "no-code", at: iso }; continue; }
      const cands = TASKS.filter(t =>
        (t.workshop || "") === "Бояджийно" &&
        String(t.code || "").trim() === code &&
        (typeof taskStatus === "function" ? taskStatus(t) !== "done" : true));
      cands.sort((a, b) =>
        String((taskOrderNos(a)[0]) || "~").localeCompare(String((taskOrderNos(b)[0]) || "~"), "bg", { numeric: true }));
      const target = cands[0];
      if (!target) { marks[key] = { skipped: "no-task", at: iso }; continue; }
      const worker = (r.by ? String(r.by).split("@")[0] : "") || "Бояджийно";
      const dt = (typeof r.at === "string" && r.at.length >= 10) ? r.at.slice(0, 10)
        : (typeof todayStr === "function" ? todayStr() : iso.slice(0, 10));
      const entry = {
        date: dt, worker: worker, qty: qty,
        lid: (typeof prodLogId === "function" ? prodLogId() : (Date.now().toString(36))),
        origin: "Склад Боя", paintJournal: true
      };
      target.produced = (Number(target.produced) || 0) + qty;
      target.logs = target.logs || [];
      target.logs.push(entry);
      try { await tSaveTask(target); }
      catch (e) { console.warn("Склад Боя→Бояджийно: запис на задача", e); continue; }
      if (typeof prodLogWrite === "function") { try { await prodLogWrite(target, entry); } catch (e) {} }
      marks[key] = { taskId: target.id, taskCode: code, qty: qty, at: iso };
    }
    if (Object.keys(marks).length) {
      // Пре-четем дневника, за да не изтрием редове, добавени междувременно.
      let flist = list;
      try {
        const fresh = await sb.from("app_config").select("*").eq("id", "paint_journal").maybeSingle();
        if (fresh.data && fresh.data.data && Array.isArray(fresh.data.data.list)) flist = fresh.data.data.list;
      } catch (e) {}
      flist.forEach(r => { if (r && !r.applied) { const m = marks[pjKey(r)]; if (m) r.applied = m; } });
      await sb.from("app_config").upsert({ id: "paint_journal", data: { list: flist }, updated_at: new Date().toISOString() });
      const tv = document.getElementById("tasks-view");
      if (typeof renderTasks === "function" && tv && !tv.hidden) { try { renderTasks(); } catch (e) {} }
    }
  } catch (e) { console.warn("reconcilePaintJournal", e); }
  finally { reconcilePaintJournal._busy = false; }
}
window.reconcilePaintJournal = reconcilePaintJournal;

/* ---------- Realtime ---------- */
function subscribeTasks() {
  if (tasksSubscribed) return;
  tasksSubscribed = true;
  const tasksRtRefresh = uiDebounce(async () => {
    if (document.getElementById("tasks-modal").hidden) return;
    await tLoadTasks();
    if (!document.getElementById("tasks-view").hidden) renderTasks();
  }, 600);
  sb.channel("tasks-changes")
    .on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, () => tasksRtRefresh())
    .subscribe();
  // Нов отчет „Склад Боя“ от бояджията → разнеси го към Бояджийно на живо.
  const pjRtRefresh = uiDebounce(() => {
    if (document.getElementById("tasks-modal").hidden) return;
    reconcilePaintJournal();
  }, 800);
  sb.channel("paint-journal-changes")
    .on("postgres_changes", { event: "*", schema: "public", table: "app_config", filter: "id=eq.paint_journal" }, () => pjRtRefresh())
    .subscribe();
}

/* ---------- Вътрешни съобщения (служител ↔ админ) ---------- */
function msgMyName() {
  if (amWorker()) return MY_WORKER || (MY_ACCESS && MY_ACCESS.workshop) || "Служител";
  if (typeof authorName === "function") { const a = authorName(); if (a) return a; }
  return (MY_ACCESS && MY_ACCESS.email) || "Администратор";
}
function msgMyEmail() { return (typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.email) || ""; }
// Кой може да трие заявки (собственик + упълномощени).
const ORDER_ADMIN_EMAILS = ["dankog@gmail.com", "grigor.baykov@dankosystems.com", "danko.orders@gmail.com"];
function isOwnerAdmin() {
  const e = (typeof MY_ACCESS !== "undefined" && MY_ACCESS && (MY_ACCESS.email || "").toLowerCase()) || "";
  return ORDER_ADMIN_EMAILS.includes(e);
}
// Всички админи виждат всички съобщения (пълна прозрачност); служителят — само своите.
// При въпрос „→ Име“ се вижда за кого е основно, но всеки админ може да го отвори/отговори.
function msgVisibleToMe(m) {
  if (amWorker()) {
    if ((m.type || "") === "admin") {                     // съобщение от офиса до служители
      if (m.toWorker) return m.toWorker === MY_WORKER;
      if (m.toWorkshop) return m.toWorkshop === (MY_ACCESS && MY_ACCESS.workshop);
      return true;                                        // до всички
    }
    return m.fromName === MY_WORKER;
  }
  if ((m.type || "") === "idea") return isOwnerAdmin();   // Идеи и Препоръки — само за Данко
  return true;
}
// Име на админа за подпис на съобщенията (от директорията, иначе „Офис").
function adminDisplayName() {
  const e = ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase();
  const d = (typeof adminDirectory === "function" ? adminDirectory() : []).find(a => (a.email || "").toLowerCase() === e);
  return (d && d.name) || "Офис";
}
function msgFmtTime(iso) {
  if (!iso) return "";
  const d = new Date(iso); if (isNaN(d.getTime())) return iso;
  const p = n => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function taskRefText(t) {
  return `${t.client || "СЕРИЯ"}${t.product ? " · " + t.product : ""}${t.code ? " (" + t.code + ")" : ""}${t.operation ? " — " + t.operation : ""}`;
}

async function mLoad() {
  const { data, error } = await erpSelectAll("messages", "*");
  if (!error) (data || []).sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  if (error) { console.error("messages load", error.message); MESSAGES = []; return; }
  MESSAGES = (data || []).map(r => ({ ...r.data, id: r.id }));
}
async function mInsert(m) {
  const { data, error } = await sb.from("messages").insert({ data: m }).select().single();
  if (error) {
    alert("Грешка при изпращане на съобщението: " + error.message +
      "\n(Ако таблицата „messages“ още не е създадена, кажи на Данко да пусне SQL-а messages-setup.sql в Supabase.)");
    return null;
  }
  const rec = { ...data.data, id: data.id };
  MESSAGES.unshift(rec);
  return rec;
}
async function mUpdate(m) {
  m.updatedAt = new Date().toISOString();
  const { error } = await sb.from("messages").update({ data: m }).eq("id", m.id);
  if (error) { alert("Грешка при запис: " + error.message); }
}
// Съобщенията между служители и админи НЕ могат да се трият — пазят се завинаги.
async function mDelete() {
  alert("Съобщенията не могат да се изтриват — те се пазят като архив на комуникацията.");
}

// Клетка „Коментар" за цех Заваряване: админът пише коментар, служителят го вижда.
function taskCommentCell(t) {
  const c = (t.comment || "").trim();
  if (amWorker()) {
    return c ? `<span class="t-comment-txt" title="Коментар от офиса">💬 ${escapeHtml(c)}</span>` : "—";
  }
  return `<button type="button" class="btn btn-small t-comment-edit" title="Коментар за служителя">✍ ${c ? "Промени" : "Коментар"}</button>`
    + (c ? `<div class="t-comment-txt">${escapeHtml(c)}</div>` : "");
}
/* ---------- 🩹 Поправка на сгрешен отчет ----------
   Технически грешки при въвеждане (321 вместо 21) се случват. Тук вписването
   се поправя или маха: произведеното се преизчислява, а вече направените
   движения (склад детайли, вложени части, материал) се връщат назад. */
function fixLogDialog(t) {
  if (amWorker()) return;
  const logs = (t.logs || []).map((l, i) => ({ l, i })).filter(x => Number(x.l.qty) > 0);
  if (!logs.length) { alert("По тази задача няма записани бройки."); return; }
  const rows = logs.slice().reverse().map(x => `
    <div class="fixlog-row" data-i="${x.i}">
      <span class="fixlog-d">${escapeHtml(typeof erpDMY === "function" ? (erpDMY(x.l.date) || x.l.date || "") : (x.l.date || ""))}</span>
      <span class="fixlog-w">${escapeHtml(x.l.worker || "—")}</span>
      <span class="fixlog-q"><b>${erpNumSafe(x.l.qty)}</b> бр.</span>
      <input type="number" class="fixlog-new" min="0" step="any" value="${escapeAttr(String(Number(x.l.qty) || 0))}" />
      <button type="button" class="btn btn-small btn-danger fixlog-del" title="Махни цялото вписване">×</button>
    </div>`).join("");
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box">
      <h3>🩹 Поправка на отчет</h3>
      <p class="hint" style="margin:0 0 6px"><b>${escapeHtml(t.code || "")} ${escapeHtml(t.product || "")}</b> · ${escapeHtml(t.operation || "")}<br>
        Записани общо <b>${erpNumSafe(t.produced)}</b> от ${erpNumSafe(t.qty)} бр. Поправи бройката на сгрешеното вписване или го махни с ×.</p>
      <div class="fixlog-list">${rows}</div>
      <p class="hint" style="margin:8px 0 0">Каквото е било заприходено или вложено в повече, се връща автоматично — склад детайли, вложени части и материал.</p>
      <div class="ask-actions">
        <button id="fixlog-save" class="btn btn-primary">Запази поправката</button>
        <button id="fixlog-cancel" class="btn">Отказ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector("#fixlog-cancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  wrap.querySelectorAll(".fixlog-del").forEach(b => b.addEventListener("click", () => {
    const inp = b.closest(".fixlog-row").querySelector(".fixlog-new");
    inp.value = "0"; b.closest(".fixlog-row").classList.add("fixlog-rm");
  }));
  wrap.querySelector("#fixlog-save").addEventListener("click", async () => {
    const changes = [];
    wrap.querySelectorAll(".fixlog-row").forEach(r => {
      const i = Number(r.dataset.i);
      const old = Number((t.logs[i] || {}).qty) || 0;
      const now = Math.max(0, Number(r.querySelector(".fixlog-new").value) || 0);
      if (now !== old) changes.push({ i, old, now });
    });
    if (!changes.length) { alert("Няма промяна."); return; }
    const diff = changes.reduce((s, c) => s + (c.now - c.old), 0);
    const newProduced = Math.max(0, (Number(t.produced) || 0) + diff);
    if (!confirm(`Да запиша ли поправката?\n\n`
      + changes.map(c => `• ${erpNumSafe(c.old)} → ${erpNumSafe(c.now)} бр.`).join("\n")
      + `\n\nПроизведено по задачата: ${erpNumSafe(t.produced)} → ${erpNumSafe(newProduced)} бр.\n`
      + (diff < 0 ? `Излишно заприходеното/вложеното се връща назад.` : `Разликата се доотчита както при обикновено вписване.`))) return;
    const btn = wrap.querySelector("#fixlog-save"); btn.disabled = true; btn.textContent = "Записва…";
    // 1) Самите вписвания: коригираме количеството (0 = махаме реда).
    const fixedAt = new Date().toISOString();
    changes.slice().sort((a, b) => b.i - a.i).forEach(c => {
      const l = t.logs[c.i]; if (!l) return;
      if (c.now === 0) t.logs.splice(c.i, 1);
      else { l.qty = c.now; l.fixed = fixedAt; l.fixedFrom = c.old; }
    });
    t.produced = newProduced;
    await tSaveTask(t);
    // 2) Производственият дневник: вечен запис за корекцията (не трием история).
    try {
      await prodLogWrite(t, {
        date: todayStr(), worker: (MY_ACCESS && MY_ACCESS.email) || "офис", qty: diff,
        lid: prodLogId(), activity: "Корекция на сгрешен отчет",
        notes: changes.map(c => `${erpNumSafe(c.old)}→${erpNumSafe(c.now)}`).join(", "),
      });
    } catch (e) {}
    // 3) Складът: връщаме излишното (или доотчитаме, ако поправката е нагоре).
    let back = null;
    try {
      if (typeof erpFlowRollback === "function") back = await erpFlowRollback(t);
      if (diff > 0) {
        if (typeof erpFlowStockIn === "function") await erpFlowStockIn(t);
        if (typeof erpFlowConsume === "function") await erpFlowConsume(t);
        if (typeof erpFlowMaterialConsume === "function") await erpFlowMaterialConsume(t);
      } else { await tSaveTask(t); }
    } catch (e) { console.error("fixlog stock", e); }
    close();
    renderTasks();
    const nx = flowNextTaskOf(t);
    alert(`✓ Поправено. Произведено: ${erpNumSafe(t.produced)} бр.`
      + (back && (back.stock || back.parts || back.mats)
        ? `\n\nВърнато назад:${back.stock ? `\n• ${erpNumSafe(back.stock)} бр. от Склад детайли` : ""}${back.parts ? `\n• вложени части (${back.parts} вида)` : ""}${back.mats ? `\n• материал (${back.mats} вида)` : ""}`
        : "")
      + (nx && (Number(nx.produced) || 0) > t.produced
        ? `\n\n⚠ Следващата операция „${nx.operation || ""}" вече е отчела ${erpNumSafe(nx.produced)} бр. — повече от наличното сега. Провери и нея.`
        : ""));
  });
}
// Следващата операция във веригата (за предупреждение при корекция).
function flowNextTaskOf(t) {
  if (!t || !t.source || !t.source.seriesKey) return null;
  return (TASKS || []).find(x => x.source && x.source.flow && x.source.prevKey === t.source.seriesKey) || null;
}
function erpNumSafe(n) { return (typeof erpNum === "function") ? erpNum(n) : String(Number(n) || 0); }

async function editTaskComment(t) {
  if (amWorker()) return;
  const v = prompt("Коментар към задачата (служителят ще го вижда):", t.comment || "");
  if (v === null) return;
  t.comment = v.trim();
  await tSaveTask(t);
  renderTasks();
}

let MSG_TASK_IDX = null;   // нулира се в renderTasks — един проход вместо по един на ред
function msgTaskIndex() {
  if (MSG_TASK_IDX) return MSG_TASK_IDX;
  MSG_TASK_IDX = {};
  (MESSAGES || []).forEach(m => {
    if (!msgVisibleToMe(m)) return;
    const g = MSG_TASK_IDX[m.taskId] || (MSG_TASK_IDX[m.taskId] = { n: 0, open: 0 });
    g.n++; if (m.status !== "closed") g.open++;
  });
  return MSG_TASK_IDX;
}
function taskQuestionCell(t) {
  const g = msgTaskIndex()[t.id] || { n: 0, open: 0 };
  const mine = { length: g.n };
  const openCount = g.open;
  const askBtn = amWorker() ? `<button type="button" class="btn btn-small t-ask" title="Задай въпрос към технолог/организатор">❓ Питай</button>` : "";
  const viewBtn = mine.length
    ? `<button type="button" class="btn btn-small t-qview ${openCount ? "q-open" : ""}" title="Виж съобщенията">💬 ${mine.length}</button>`
    : (amWorker() ? "" : "—");
  return askBtn + (askBtn && viewBtn ? " " : "") + viewBtn;
}

function msgIsSupply(m) { return (m.type || "question") === "supply"; }
// Брои отделно въпросите (q) и поръчките за снабдяване (s), които изискват внимание
function msgCounts() {
  const isW = amWorker();
  let q = 0, s = 0, i = 0;
  MESSAGES.forEach(m => {
    if (!msgVisibleToMe(m)) return;
    const k = m.type || "question";
    if (isW) {
      const isAdminMsg = k === "admin";
      if (!isAdminMsg && m.fromName !== MY_WORKER) return;   // чужди въпроси не броим
      if (m.seenByWorker === false) { if (k === "supply") s++; else if (k === "idea") i++; else q++; }
    } else if (k === "supply") {
      if (m.status !== "closed" && !m.acceptedBy) s++;   // поръчки, които чакат приемане
    } else if (k === "idea") {
      if (m.status !== "closed" && m.seenByAdmin === false) i++;
    } else {
      if (m.seenByAdmin === false && m.status !== "closed") q++;
    }
  });
  return { q, s, i };
}
// Фирмено броене — всички админи виждат еднакво, независимо до кого е съобщението.
// Въпрос „чака внимание“ = отворен и още без отговор от админ; поръчка = отворена и неприета.
function companyOpenCount() {
  let q = 0, s = 0;
  MESSAGES.forEach(m => {
    if (m.status === "closed") return;
    if (msgIsSupply(m)) { if (!m.acceptedBy) s++; }
    else {
      const reps = m.replies || [];
      const lastAdmin = reps.length && reps[reps.length - 1].by === "admin";
      if (!lastAdmin) q++;
    }
  });
  return { q, s, total: q + s };
}
function mUpdateBadge() {
  const { q, s, i } = msgCounts();
  const isAdmin = typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.isAdmin;
  const mb = document.getElementById("msg-badge"); if (mb) { mb.textContent = q; mb.hidden = q === 0; }
  const sb2 = document.getElementById("supply-badge"); if (sb2) { sb2.textContent = s; sb2.hidden = s === 0; }
  const ib = document.getElementById("ideas-badge"); if (ib) { ib.textContent = i; ib.hidden = i === 0; }

  const co = companyOpenCount();
  const mbm = document.getElementById("msg-badge-main");
  if (mbm) { const n = isAdmin ? co.total : q; mbm.textContent = n; mbm.hidden = n === 0; }

  const alert = document.getElementById("msg-alert");
  if (alert) {
    if (isAdmin && co.total > 0) {
      const parts = [];
      if (co.q) parts.push(`<b>${co.q}</b> ${co.q === 1 ? "нов въпрос" : "нови въпроса"}`);
      if (co.s) parts.push(`<b>${co.s}</b> ${co.s === 1 ? "поръчка за снабдяване" : "поръчки за снабдяване"}`);
      alert.innerHTML = `🔔 Има ${parts.join(" и ")} в Цехове — натисни, за да видиш.`;
      alert.hidden = false;
    } else {
      alert.hidden = true;
    }
  }
  wsPickAlertRefresh();   // ивицата на екрана „Избери цех“ (ако е на екрана)
}
async function openMessagesFromBanner() {
  await openTasks();
  const co = companyOpenCount();
  msgType = (co.q > 0 || co.s === 0) ? "question" : "supply";
  msgFilterTask = null; msgView = "active";
  renderMessages();
  markMessagesSeen();
}
// Зарежда съобщенията и пуска реалтайм, за да работи балончето на основния екран (за админи)
async function ensureMessagesBadge() {
  if (typeof sb === "undefined" || !sb) return;
  try {
    if (!tasksLoaded) await mLoad();
    msgNotifyState = snapshotNotify();
    requestNotifyPermission();
    subscribeMessages();
    mUpdateBadge();
  } catch (e) { console.error("messages badge init", e); }
}
// Отваря модула направо на изгледа „Съобщения“ (от бутона на основния екран)
async function openMessagesFromMain() {
  await openTasks();
  msgType = "question"; msgFilterTask = null; msgView = "active";
  renderMessages();
  markMessagesSeen();
}
async function markMessagesSeen() {
  const toMark = MESSAGES.filter(m => {
    if (!msgVisibleToMe(m)) return false;
    if ((m.type || "question") !== msgType) return false;   // само текущия раздел
    if (amWorker()) {
      if ((m.type || "") === "admin") return m.seenByWorker === false;   // от офиса → маркирай видяно
      return m.fromName === MY_WORKER && m.seenByWorker === false;
    }
    return m.seenByAdmin === false;
  });
  toMark.forEach(m => { if (amWorker()) m.seenByWorker = true; else m.seenByAdmin = true; });
  for (let i = 0; i < toMark.length; i += 10) {
    await Promise.all(toMark.slice(i, i + 10).map(m => mUpdate(m)));
  }
  mUpdateBadge();
}

// Списък с админи (име + имейл) — от AUTHOR_BY_EMAIL в contacts.js, иначе резервен списък
function adminDirectory() {
  if (typeof AUTHOR_BY_EMAIL === "object" && AUTHOR_BY_EMAIL) {
    const arr = Object.entries(AUTHOR_BY_EMAIL).map(([email, name]) => ({ email, name }));
    if (arr.length) return arr;
  }
  return [
    { email: "danko.orders@gmail.com", name: "Деси" },
    { email: "office@dankosystems.com", name: "Таня Илиева" },
    { email: "dankog@gmail.com", name: "Данко Георгиев" },
  ];
}
function askTaskQuestion(t) {
  if (!amWorker()) return;
  openAskDialog({ taskId: t.id, taskRef: taskRefText(t), workshop: (MY_ACCESS && MY_ACCESS.workshop) || t.workshop || "" });
}
function askGeneralQuestion() {
  openAskDialog({ taskId: null, taskRef: "", workshop: (MY_ACCESS && MY_ACCESS.workshop) || "" });
}

// Админ пише съобщение до служител(и): избран служител, цял цех или всички.
function composeAdminMessage() {
  if (amWorker()) return;
  const wsList = Object.keys(WORKERS).filter(w => (WORKERS[w] || []).length).sort((a, b) => a.localeCompare(b, "bg"));
  const workers = [...new Set(Object.values(WORKERS).flat())].filter(Boolean).sort((a, b) => a.localeCompare(b, "bg"));
  const opts = `<option value="all">📢 Всички служители</option>`
    + wsList.map(w => `<option value="ws:${escapeAttr(w)}">🏭 Цех ${escapeHtml(w)} — всички</option>`).join("")
    + (workers.length ? `<optgroup label="Отделен служител">${workers.map(n => `<option value="w:${escapeAttr(n)}">👤 ${escapeHtml(n)}</option>`).join("")}</optgroup>` : "");
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box pd-box">
      <h3>✍ Съобщение до служител</h3>
      <label>До кого<select id="am-to">${opts}</select></label>
      <label>Съобщение *<textarea id="am-text" rows="4" placeholder="Какво искаш да им кажеш?"></textarea></label>
      <div class="ask-actions">
        <button id="am-send" class="btn btn-primary">Изпрати</button>
        <button id="am-cancel" class="btn">Отказ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector("#am-cancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  setTimeout(() => { const t = wrap.querySelector("#am-text"); if (t) t.focus(); }, 50);
  wrap.querySelector("#am-send").addEventListener("click", async () => {
    const text = (wrap.querySelector("#am-text").value || "").trim();
    const to = wrap.querySelector("#am-to").value;
    if (!text) { alert("Напиши съобщение."); return; }
    let toWorker = null, toWorkshop = null, toName = "Всички служители";
    if (to.startsWith("ws:")) { toWorkshop = to.slice(3); toName = "Цех " + toWorkshop + " (всички)"; }
    else if (to.startsWith("w:")) { toWorker = to.slice(2); toName = toWorker; }
    const btn = wrap.querySelector("#am-send"); btn.disabled = true; btn.textContent = "Изпраща…";
    const rec = await mInsert({
      type: "admin", fromName: adminDisplayName(), toName, toWorker, toWorkshop,
      text, taskId: null, taskRef: "", workshop: "", status: "open", replies: [],
      seenByWorker: false, seenByAdmin: true, createdAt: new Date().toISOString(),
    });
    close();
    if (rec) { msgType = "admin"; msgView = "active"; renderMessages(); }
  });
}
function openAskDialog(ctx) {
  const admins = adminDirectory();
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box">
      <h3>❓ Нов въпрос</h3>
      ${ctx.taskRef ? `<div class="msg-task">📋 ${escapeHtml(ctx.taskRef)}</div>` : ""}
      <label>До кого е въпросът
        <select id="ask-to">
          ${admins.map(a => `<option value="${escapeAttr(a.email)}">${escapeHtml(a.name)}</option>`).join("")}
        </select>
      </label>
      <label>Въпрос
        <textarea id="ask-text" rows="4" placeholder="Напиши въпроса си към технолог / организатор производство..."></textarea>
      </label>
      <div class="ask-actions">
        <button id="ask-send" class="btn btn-primary">Изпрати</button>
        <button id="ask-cancel" class="btn">Отказ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector("#ask-cancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  wrap.querySelector("#ask-send").addEventListener("click", async () => {
    const text = wrap.querySelector("#ask-text").value.trim();
    if (!text) { alert("Напиши въпрос."); return; }
    const sel = wrap.querySelector("#ask-to");
    const toEmail = sel.value;
    const toName = (admins.find(a => a.email === toEmail) || {}).name || "";
    close();
    await sendWorkerQuestion({ ...ctx, text, toEmail, toName });
  });
  setTimeout(() => { const ta = wrap.querySelector("#ask-text"); if (ta) ta.focus(); }, 50);
}
async function sendWorkerQuestion(ctx) {
  const now = new Date().toISOString();
  const m = {
    from: "worker", fromName: msgMyName(), fromEmail: msgMyEmail(),
    workshop: ctx.workshop || "",
    taskId: ctx.taskId || null, taskRef: ctx.taskRef || "",
    toEmail: ctx.toEmail || "", toName: ctx.toName || "",
    text: ctx.text.trim(), status: "open", replies: [],
    seenByAdmin: false, seenByWorker: true,
    createdAt: now, updatedAt: now,
  };
  const rec = await mInsert(m);
  if (rec) {
    msgNotifyState = snapshotNotify();   // да не отброи собствения въпрос като „ново“
    alert("Въпросът е изпратен" + (ctx.toName ? " до " + ctx.toName : "") + ". ✅");
    mUpdateBadge();
    if (!document.getElementById("messages-view").hidden) renderMessages(); else renderTasks();
  }
}
async function mReply(m, text) {
  if (!text || !text.trim()) return;
  m.replies = m.replies || [];
  m.replies.push({ by: amWorker() ? "worker" : "admin", name: msgMyName(), email: msgMyEmail(), text: text.trim(), at: new Date().toISOString() });
  if (amWorker()) m.seenByAdmin = false; else m.seenByWorker = false;
  await mUpdate(m);
  mUpdateBadge(); renderMessages();
}
async function mResolve(m, close) {
  m.status = close ? "closed" : "open";
  if (close) m.seenByWorker = false;   // служителят вижда, че е решено
  await mUpdate(m);
  mUpdateBadge(); renderMessages();
}

function openMessages() {
  const v = document.getElementById("messages-view");
  if (!v.hidden && msgType === "question") { showSub("tasks"); renderTasks(); return; }
  msgType = "question"; msgFilterTask = null; msgView = "active";
  renderMessages();
  markMessagesSeen();
}
function openSupply() {
  const v = document.getElementById("messages-view");
  if (!v.hidden && msgType === "supply") { showSub("tasks"); renderTasks(); return; }
  msgType = "supply"; msgFilterTask = null; msgView = "active";
  renderMessages();
  markMessagesSeen();
}
function openIdeas() {
  const v = document.getElementById("messages-view");
  if (!v.hidden && msgType === "idea") { showSub("tasks"); renderTasks(); return; }
  msgType = "idea"; msgFilterTask = null; msgView = "active";
  renderMessages();
  markMessagesSeen();
}
function openIdeaForm() {
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box">
      <h3>💡 Нова идея / препоръка</h3>
      <p class="muted" style="margin:2px 0 8px">Сподели идея или препоръка как да подобрим работата. Отива лично до Данко Георгиев.</p>
      <label>Твоята идея *<textarea id="id-text" rows="5" placeholder="Опиши идеята/препоръката си..."></textarea></label>
      <div class="ask-actions">
        <button id="id-send" class="btn btn-primary">Изпрати</button>
        <button id="id-cancel" class="btn">Отказ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector("#id-cancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  wrap.querySelector("#id-send").addEventListener("click", async () => {
    const text = (wrap.querySelector("#id-text").value || "").trim();
    if (!text) { alert("Напиши идеята си."); return; }
    close();
    const now = new Date().toISOString();
    const m = {
      type: "idea", from: "worker", fromName: msgMyName(), fromEmail: msgMyEmail(),
      workshop: (typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.workshop) || "",
      toEmail: "dankog@gmail.com", toName: "Данко Георгиев",
      taskId: null, taskRef: "", text, status: "open", replies: [],
      seenByAdmin: false, seenByWorker: true, createdAt: now, updatedAt: now,
    };
    const rec = await mInsert(m);
    if (rec) {
      msgNotifyState = snapshotNotify();
      alert("Идеята ти е изпратена до Данко. Благодарим! 💡");
      msgType = "idea"; mUpdateBadge();
      if (!document.getElementById("messages-view").hidden) renderMessages();
    }
  });
  setTimeout(() => { const ta = wrap.querySelector("#id-text"); if (ta) ta.focus(); }, 50);
}
async function mAccept(m) {
  if (amWorker()) return;
  m.acceptedBy = { name: msgMyName(), email: msgMyEmail(), at: new Date().toISOString() };
  m.seenByWorker = false;   // служителят вижда, че е приета
  await mUpdate(m);
  mUpdateBadge(); renderMessages();
}
function openSupplyForm() {
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box">
      <h3>📦 Нова поръчка за снабдяване</h3>
      <p class="muted" style="margin:2px 0 8px">Опиши какви консумативи или материали са нужни. Поръчката отива до администраторите.</p>
      <label>Какво е необходимо *<textarea id="sp-text" rows="5" placeholder="Напр.: 10 бр. фрези Ø6 за CNC; 2 листа ламарина 2 мм; ..."></textarea></label>
      <div class="ask-actions">
        <button id="sp-send" class="btn btn-primary">Изпрати поръчката</button>
        <button id="sp-cancel" class="btn">Отказ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector("#sp-cancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  wrap.querySelector("#sp-send").addEventListener("click", async () => {
    const text = (wrap.querySelector("#sp-text").value || "").trim();
    if (!text) { alert("Опиши какво ти трябва."); return; }
    close();
    const now = new Date().toISOString();
    const m = {
      type: "supply", from: "worker", fromName: msgMyName(), fromEmail: msgMyEmail(),
      workshop: (typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.workshop) || "",
      taskId: null, taskRef: "", text, status: "open", acceptedBy: null, replies: [],
      seenByAdmin: false, seenByWorker: true, createdAt: now, updatedAt: now,
    };
    const rec = await mInsert(m);
    if (rec) {
      msgNotifyState = snapshotNotify();
      alert("Поръчката за снабдяване е изпратена до администраторите. ✅");
      msgType = "supply"; mUpdateBadge();
      if (!document.getElementById("messages-view").hidden) renderMessages();
    }
  });
  setTimeout(() => { const ta = wrap.querySelector("#sp-text"); if (ta) ta.focus(); }, 50);
}
function msgRepliesHtml(m) {
  return (m.replies || []).map(r =>
    `<div class="msg-reply ${r.by === "admin" ? "from-admin" : "from-worker"}">
       <div class="msg-meta"><strong>${escapeHtml(r.name || "")}</strong> · ${escapeHtml(msgFmtTime(r.at))}</div>
       <div class="msg-text">${escapeHtml(r.text || "").replace(/\n/g, "<br>")}</div>
     </div>`).join("");
}
function supplyCardHtml(m) {
  const closed = m.status === "closed";
  const isAdmin = !amWorker();
  const acc = m.acceptedBy;
  const replies = msgRepliesHtml(m);
  return `<div class="msg-card supply ${closed ? "closed" : (acc ? "accepted" : "unaccepted")}" data-id="${m.id}">
    <div class="msg-head">
      <div class="msg-who"><span class="msg-from">${escapeHtml(m.fromName || "")}</span>${m.workshop ? ` <span class="msg-ws">${escapeHtml(m.workshop)}</span>` : ""}</div>
      <div class="msg-date">${escapeHtml(msgFmtTime(m.createdAt))}${closed ? ' · <span class="msg-done">изпълнена ✓</span>' : ""}</div>
    </div>
    <div class="msg-q">${escapeHtml(m.text || "").replace(/\n/g, "<br>")}</div>
    ${acc
      ? `<div class="supply-acc">✅ Приета от <b>${escapeHtml(acc.name || "")}</b> · ${escapeHtml(msgFmtTime(acc.at))}</div>`
      : `<div class="supply-wait">⏳ Чака приемане</div>`}
    ${replies ? `<div class="msg-replies">${replies}</div>` : ""}
    ${closed
      ? (isAdmin ? `<div class="msg-actions-row"><button class="btn btn-small msg-reopen">↻ Отвори пак</button></div>` : "")
      : `<div class="msg-actions">
           ${isAdmin && !acc ? `<button class="btn btn-small btn-primary msg-accept">✅ Приеми (поемам отговорност)</button>` : ""}
           <textarea class="msg-reply-in" rows="2" placeholder="Коментар..."></textarea>
           <div class="msg-actions-row">
             <button class="btn btn-small msg-send">Коментар</button>
             ${isAdmin ? '<button class="btn btn-small msg-resolve">✓ Изпълнена</button>' : ""}
           </div>
         </div>`}
  </div>`;
}
function msgCardHtml(m) {
  if (msgIsSupply(m)) return supplyCardHtml(m);
  const replies = (m.replies || []).map(r =>
    `<div class="msg-reply ${r.by === "admin" ? "from-admin" : "from-worker"}">
       <div class="msg-meta"><strong>${escapeHtml(r.name || "")}</strong> · ${escapeHtml(msgFmtTime(r.at))}</div>
       <div class="msg-text">${escapeHtml(r.text || "").replace(/\n/g, "<br>")}</div>
     </div>`).join("");
  const closed = m.status === "closed";
  const isAdmin = !amWorker();
  return `<div class="msg-card ${closed ? "closed" : ""}" data-id="${m.id}">
    <div class="msg-head">
      <div class="msg-who"><span class="msg-from">${escapeHtml(m.fromName || "")}</span>${m.workshop ? ` <span class="msg-ws">${escapeHtml(m.workshop)}</span>` : ""}${m.toName ? ` <span class="msg-to">→ ${escapeHtml(m.toName)}</span>` : ""}</div>
      <div class="msg-date">${escapeHtml(msgFmtTime(m.createdAt))}${closed ? ' · <span class="msg-done">решено ✓</span>' : ""}</div>
    </div>
    ${m.taskRef ? `<div class="msg-task">📋 ${escapeHtml(m.taskRef)}</div>` : ""}
    <div class="msg-q">${escapeHtml(m.text || "").replace(/\n/g, "<br>")}</div>
    ${replies ? `<div class="msg-replies">${replies}</div>` : ""}
    ${closed
      ? (isAdmin ? `<div class="msg-actions-row"><button class="btn btn-small msg-reopen">↻ Отвори пак</button></div>` : "")
      : `<div class="msg-actions">
           <textarea class="msg-reply-in" rows="2" placeholder="${isAdmin ? "Отговор към служителя..." : "Допълнение / отговор..."}"></textarea>
           <div class="msg-actions-row">
             <button class="btn btn-small btn-primary msg-send">Отговори</button>
             ${isAdmin ? '<button class="btn btn-small msg-resolve">✓ Изпълнено</button>' : ""}
           </div>
         </div>`}
  </div>`;
}
function renderMessages() {
  showSub("messages");
  const v = document.getElementById("messages-view");
  const isW = amWorker();
  const kindOf = m => m.type || "question";
  const supplyMode = msgType === "supply";
  const ideaMode = msgType === "idea";
  const showIdeaTab = true;
  const visible = MESSAGES.filter(msgVisibleToMe);
  const cntQ = visible.filter(m => kindOf(m) === "question" && m.status !== "closed").length;
  const cntS = visible.filter(m => kindOf(m) === "supply" && m.status !== "closed").length;
  const cntI = visible.filter(m => kindOf(m) === "idea" && m.status !== "closed").length;
  const cntA = visible.filter(m => kindOf(m) === "admin" && m.status !== "closed").length;

  let base = visible.filter(m => kindOf(m) === msgType);
  if (msgType === "question" && msgFilterTask) base = base.filter(m => m.taskId === msgFilterTask);
  const nActive = base.filter(m => m.status !== "closed").length;
  const nDone = base.filter(m => m.status === "closed").length;
  let list = base.slice();
  if (msgView === "active") list = list.filter(m => m.status !== "closed");
  else if (msgView === "done") list = list.filter(m => m.status === "closed");
  list.sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));

  const tab = (key, label, n) => `<button class="msg-tab ${msgView === key ? "active" : ""}" data-view="${key}">${label} (${n})</button>`;
  const ttab = (ty, label, n) => `<button class="msg-ttab ${msgType === ty ? "active" : ""}" data-type="${ty}">${label}${n ? ` <span class="ttab-n">${n}</span>` : ""}</button>`;
  const titles = { question: "📨 Регистър на съобщенията", admin: (isW ? "📣 Съобщения от офиса" : "📣 Съобщения до служителите"), supply: "📦 Поръчки за снабдяване", idea: "💡 Идеи и Препоръки" };
  const adminMode = msgType === "admin";
  const emptyText = ideaMode
    ? (msgView === "done" ? "Няма приключени идеи." : "Няма идеи и препоръки.")
    : supplyMode
      ? (msgView === "done" ? "Няма изпълнени поръчки." : "Няма поръчки за снабдяване.")
      : adminMode
        ? (isW ? "Няма съобщения от офиса." : "Няма изпратени съобщения. Натисни бутона горе, за да напишеш на служител.")
        : (msgView === "done" ? "Все още няма приключени съобщения." : "Няма съобщения.");
  const newBtn = ideaMode
    ? '<button id="msg-new" class="btn btn-small btn-primary">+ Нова идея</button>'
    : supplyMode
      ? '<button id="msg-new" class="btn btn-small btn-primary">+ Нова поръчка</button>'
      : adminMode
        ? (isW ? "" : '<button id="msg-new" class="btn btn-small btn-primary">✍ Ново съобщение до служител</button>')
        : (isW ? '<button id="msg-new" class="btn btn-small btn-primary">+ Нов въпрос</button>' : "");
  const newHandler = ideaMode ? openIdeaForm : (supplyMode ? openSupplyForm : (adminMode ? composeAdminMessage : askGeneralQuestion));

  v.innerHTML = `
    <div class="workers-head">
      <h3>${titles[msgType] || titles.question}${(msgType === "question" && msgFilterTask) ? " · по задача" : ""}</h3>
      ${(msgType === "question" && msgFilterTask) ? '<button id="msg-clear-filter" class="btn btn-small">Всички задачи</button>' : ""}
      ${newBtn}
      <button id="msg-back" class="btn btn-small">← Назад</button>
    </div>
    <div class="msg-typetabs">
      ${ttab("question", "❓ Въпроси", cntQ)}
      ${ttab("admin", isW ? "📣 От офиса" : "📣 До служители", cntA)}
      ${ttab("supply", "📦 Поръчки за снабдяване", cntS)}
      ${showIdeaTab ? ttab("idea", "💡 Идеи и Препоръки", cntI) : ""}
    </div>
    <div class="msg-tabs">
      ${tab("active", supplyMode ? "Чакащи" : "Активни", nActive)}
      ${tab("done", "✓ Изпълнени", nDone)}
      ${tab("all", "Всички", nActive + nDone)}
    </div>
    ${(supplyMode && msgView === "active") ? '<p class="msg-hint">Поръчката стои отворена, докато някой админ я приеме. Който я приеме — носи отговорността.</p>' : ""}
    ${(ideaMode && msgView === "active") ? '<p class="msg-hint">Идеите и препоръките отиват лично до Данко Георгиев.</p>' : ""}
    ${(msgView === "done") ? '<p class="msg-hint">История — целият разговор се пази.</p>' : ""}
    <div class="msg-list">${list.map(msgCardHtml).join("") || `<p class="report-empty">${emptyText}</p>`}</div>`;

  v.querySelector("#msg-back").addEventListener("click", () => { msgFilterTask = null; showSub("tasks"); renderTasks(); });
  const cf = v.querySelector("#msg-clear-filter"); if (cf) cf.addEventListener("click", () => { msgFilterTask = null; renderMessages(); });
  v.querySelectorAll(".msg-tab").forEach(b => b.addEventListener("click", () => { msgView = b.dataset.view; renderMessages(); }));
  v.querySelectorAll(".msg-ttab").forEach(b => b.addEventListener("click", () => { msgType = b.dataset.type; msgView = "active"; msgFilterTask = null; renderMessages(); markMessagesSeen(); }));
  const nw = v.querySelector("#msg-new"); if (nw) nw.addEventListener("click", newHandler);

  v.querySelectorAll(".msg-card").forEach(card => {
    const m = MESSAGES.find(x => x.id === card.dataset.id); if (!m) return;
    const send = card.querySelector(".msg-send");
    if (send) send.addEventListener("click", () => { const ta = card.querySelector(".msg-reply-in"); mReply(m, ta.value); });
    const res = card.querySelector(".msg-resolve"); if (res) res.addEventListener("click", () => mResolve(m, true));
    const reo = card.querySelector(".msg-reopen"); if (reo) reo.addEventListener("click", () => mResolve(m, false));
    const acc = card.querySelector(".msg-accept"); if (acc) acc.addEventListener("click", () => mAccept(m));
  });
}
/* ---------- Известия (notifications) ---------- */
function snapshotNotify() {
  const replyCounts = {}; const ids = []; const accepted = {};
  MESSAGES.forEach(m => {
    if (!msgVisibleToMe(m)) return;
    ids.push(m.id);
    replyCounts[m.id] = (m.replies || []).length;
    accepted[m.id] = !!m.acceptedBy;
  });
  return { replyCounts, ids, accepted };
}
function requestNotifyPermission() {
  try { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission(); } catch (e) {}
}
function fireBrowserNotification(title, body) {
  try {
    if ("Notification" in window && Notification.permission === "granted") {
      const n = new Notification(title, { body, icon: "logo.png" });
      n.onclick = () => { try { window.focus(); } catch (e) {} openMessagesFromNotify(); n.close(); };
    }
  } catch (e) {}
}
function showToast(text) {
  let t = document.getElementById("danko-toast");
  if (!t) { t = document.createElement("div"); t.id = "danko-toast"; t.className = "danko-toast"; document.body.appendChild(t); }
  t.textContent = text;
  t.onclick = () => { t.classList.remove("show"); openMessagesFromNotify(); };
  t.classList.add("show");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove("show"), 7000);
}
function openMessagesFromNotify() {
  if (document.getElementById("tasks-modal").hidden) { openMessagesFromMain(); return; }
  msgFilterTask = null;
  renderMessages();
  markMessagesSeen();
}
function detectAndNotify(before) {
  if (amWorker()) {
    // нов отговор от админ към мой въпрос
    MESSAGES.forEach(m => {
      if (m.fromName !== MY_WORKER) return;
      const prev = before.replyCounts[m.id] || 0;
      const now = (m.replies || []).length;
      if (now > prev) {
        const last = m.replies[now - 1];
        if (last && last.by === "admin") {
          const title = "📨 Нов отговор от " + (last.name || "администратор");
          fireBrowserNotification(title, (m.taskRef ? m.taskRef + "\n" : "") + (last.text || ""));
          showToast(title + " — натисни тук, за да видиш.");
        }
      }
      // Поръчка за снабдяване — приета от админ
      if (msgIsSupply(m) && m.acceptedBy && !(before.accepted && before.accepted[m.id])) {
        const title = "📦 Поръчката ти е приета от " + (m.acceptedBy.name || "администратор");
        fireBrowserNotification(title, m.text || "");
        showToast(title + " — натисни тук, за да видиш.");
      }
    });
  } else {
    // нов въпрос от служител, адресиран до мен
    const had = new Set(before.ids);
    MESSAGES.forEach(m => {
      if (!msgVisibleToMe(m)) return;
      if (m.from === "worker" && !had.has(m.id)) {
        const k = m.type || "question";
        const title = (k === "supply" ? "📦 Нова поръчка за снабдяване от " : k === "idea" ? "💡 Нова идея от " : "📨 Нов въпрос от ") + (m.fromName || "служител");
        fireBrowserNotification(title, (m.taskRef ? m.taskRef + "\n" : "") + (m.text || ""));
        showToast(title + " — натисни тук, за да видиш.");
      }
    });
  }
}

function subscribeMessages() {
  if (messagesSubscribed) return;
  messagesSubscribed = true;
  // Сливаме вълна от промени (напр. пакетното „видяно") в ЕДНО презареждане.
  const msgsRtRefresh = uiDebounce(async () => {
    const before = msgNotifyState;
    await mLoad();
    detectAndNotify(before);
    msgNotifyState = snapshotNotify();
    mUpdateBadge();
    if (document.getElementById("tasks-modal").hidden) return;   // балончето/известията работят и без отворен модул
    if (!document.getElementById("messages-view").hidden) renderMessages();
    else if (!document.getElementById("tasks-view").hidden) renderTasks();
  }, 600);
  sb.channel("messages-changes")
    .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, () => msgsRtRefresh())
    .subscribe();
}

/* ---------- Времена за изработка (само админи) ---------- */
function fmtSecDur(obj) {
  const s = obj && obj.sec;
  if (!s) return "—";
  if (s < 60) return s + " сек";
  if (s < 3600) { const m = Math.floor(s / 60), r = s % 60; return r ? `${m} мин ${r} сек` : `${m} мин`; }
  const h = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60);
  return mm ? `${h} ч ${mm} мин` : `${h} ч`;
}
function fmtLogDate(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || "");
  return m ? `${m[3]}.${m[2]}.${m[1]}` : (d || "");
}
function logNotes(l) {
  const parts = [];
  if (l.op) parts.push("Операция: " + l.op);   // стари записи по операция (KROHNE)
  if (l.sheets) parts.push("Насечени листи: " + l.sheets);
  if (l.consumables) parts.push("Консумативи: " + l.consumables);
  if (l.assemblyNote) parts.push("Сглобено: " + l.assemblyNote);
  if (l.specific) parts.push("Специфично: " + l.specific);
  if (l.activity) parts.push("Дейност: " + l.activity);
  return parts.join(" · ");
}
/* ---------- Производствен дневник (вечна история — не зависи от задачите) ---------- */
let PROD_LOG = [];            // заредени вписвания от таблица production_log
let prodLogSeq = 0;
function prodLogId() { return Date.now().toString(36) + "-" + (prodLogSeq++).toString(36) + "-" + Math.random().toString(36).slice(2, 6); }

// Зарежда вечния дневник (ако таблицата е създадена — production-log.sql).
async function loadProdLog() {
  try {
    const { data, error } = await erpSelectAll("production_log", "lid,data,created_at");
    if (!error) (data || []).sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
    if (error) { PROD_LOG = []; return; }
    PROD_LOG = (data || []).map(r => Object.assign({ lid: r.lid }, r.data || {}));
  } catch (e) { PROD_LOG = []; }
}

// Записва едно отчитане в дневника (снимка с целия контекст на задачата).
async function prodLogWrite(t, entry) {
  try {
    const snap = Object.assign({}, entry, {
      workshop: t.workshop || "", operation: t.operation || "", product: t.product || "", code: t.code || "",
      client: t.client || "", orderNo: (typeof taskOrderNos === "function" ? taskOrderNos(t).join(", ") : ""),
      notes: (typeof logNotes === "function" ? logNotes(entry) : (entry.notes || "")),
    });
    await sb.from("production_log").insert({ lid: entry.lid || null, task_id: (typeof t.id === "number" ? t.id : null), data: snap });
    PROD_LOG.push(snap);   // добавяме и в кеша, за да се вижда веднага в ОТЧЕТИ
  } catch (e) { /* таблицата може още да не е създадена — тихо, логът остава на задачата */ }
}

// Условие „смислено" вписване (направено през Отчетния прозорец).
function timeRowMeaningful(l) {
  return !!(l.machine || l.tPiece || l.tSheet || l.tOrder || l.tSetup || l.sheets || l.consumables || l.specific || l.assemblyNote || l.activity);
}

// Хора, които НЕ влизат в отчетите (работим по Системата — записите ни са тестови).
const REPORT_EXCLUDE_WORKERS = new Set(["Григор Байков", "Тестов", "тестов", "Тест"]);
function reportWorkerOk(w) { return !REPORT_EXCLUDE_WORKERS.has(String(w || "").trim()); }
function collectTimeRows() {
  const rows = [];
  const seen = new Set();
  // 1) Вечен дневник — оцелява триене на задачите.
  (PROD_LOG || []).forEach(l => {
    if (l.lid) seen.add(l.lid);
    if (!timeRowMeaningful(l)) return;
    if (!reportWorkerOk(l.worker)) return;
    rows.push({
      date: l.date || "", workshop: l.workshop || "", machine: l.machine || "",
      client: l.client || "", orderNo: l.orderNo || "", product: l.product || "", code: l.code || "", operation: l.operation || "",
      worker: l.worker || "", qty: Number(l.qty) || 0,
      tPiece: l.tPiece, tSheet: l.tSheet, tOrder: l.tOrder, tSetup: l.tSetup,
      notes: l.notes || "",
    });
  });
  // 2) Логове по ЖИВИ задачи, които още не са в дневника (стари/неуспял запис) — без дублиране по lid.
  TASKS.forEach(t => (t.logs || []).forEach(l => {
    // включваме всяко вписване, направено през Отчетния прозорец (с машина, време или бележка)
    if (!timeRowMeaningful(l)) return;
    if (!reportWorkerOk(l.worker)) return;
    if (l.lid && seen.has(l.lid)) return;   // вече е в дневника
    rows.push({
      date: l.date || "", workshop: t.workshop || "", machine: l.machine || "",
      client: t.client || "", orderNo: taskOrderNos(t).join(", "), product: t.product || "", code: t.code || "", operation: t.operation || "",
      worker: l.worker || "", qty: Number(l.qty) || 0,
      tPiece: l.tPiece, tSheet: l.tSheet, tOrder: l.tOrder, tSetup: l.tSetup,
      notes: logNotes(l),
    });
  }));
  return rows;
}
async function toggleTimes() {
  const v = document.getElementById("times-view");
  if (!v.hidden) { showSub("tasks"); renderTasks(); return; }
  await loadProdLog();   // вечният дневник (за да излизат и отчетите на вече изтеглени поръчки)
  if (typeof loadAsmLog === "function") { try { await loadAsmLog(); } catch (e) {} }   // сглобени комплекти/опаковки
  if (typeof renderTimesReport === "function") renderTimesReport(null); else renderTimes();
}
function renderTimes() {
  showSub("times");
  const v = document.getElementById("times-view");
  const all = collectTimeRows();
  const uniq = key => [...new Set(all.map(r => r[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "bg"));
  const workshops = uniq("workshop"), machines = uniq("machine"), workers = uniq("worker");
  const f = timesFilter;
  const rows = all
    .filter(r => (!f.workshop || r.workshop === f.workshop) && (!f.machine || r.machine === f.machine) && (!f.worker || r.worker === f.worker))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const opt = (val, sel) => `<option ${val === sel ? "selected" : ""}>${escapeHtml(val)}</option>`;
  v.innerHTML = `
    <div class="workers-head"><h3>⏱ Времена за изработка</h3>
      <button id="times-back" class="btn btn-small">← Назад</button></div>
    <div class="times-filters">
      <label>Цех <select id="tf-ws"><option value="">Всички</option>${workshops.map(w => opt(w, f.workshop)).join("")}</select></label>
      <label>Машина <select id="tf-m"><option value="">Всички</option>${machines.map(m => opt(m, f.machine)).join("")}</select></label>
      <label>Служител <select id="tf-w"><option value="">Всички</option>${workers.map(w => opt(w, f.worker)).join("")}</select></label>
      <span class="muted times-count">${rows.length} записа</span>
      <button id="times-csv" class="btn btn-small">⤓ Експорт (Excel)</button>
    </div>
    <table class="report-table times-table">
      <thead><tr>
        <th>Дата</th><th>Цех</th><th>Машина</th><th>Клиент</th><th>Продукт</th><th>Операция</th><th>Служител</th>
        <th class="num">Брой</th><th>1 брой</th><th>1 лист/прът</th><th>Кол-во/поръчка</th><th>Настройка</th><th>Бележки</th>
      </tr></thead>
      <tbody>${rows.map(r => `<tr>
        <td>${escapeHtml(fmtLogDate(r.date))}</td>
        <td>${escapeHtml(r.workshop) || "—"}</td>
        <td>${escapeHtml(r.machine) || "—"}</td>
        <td>${r.client ? escapeHtml(r.client) : `<span class="serie">СЕРИЯ</span>`}</td>
        <td>${escapeHtml(r.product) || "—"}${r.code ? `<div class="t-code">${escapeHtml(r.code)}</div>` : ""}</td>
        <td>${escapeHtml(r.operation) || "—"}</td>
        <td>${escapeHtml(r.worker) || "—"}</td>
        <td class="num">${r.qty}</td>
        <td>${escapeHtml(fmtSecDur(r.tPiece))}</td>
        <td>${escapeHtml(fmtSecDur(r.tSheet))}</td>
        <td>${escapeHtml(fmtSecDur(r.tOrder))}</td>
        <td>${escapeHtml(fmtSecDur(r.tSetup))}</td>
        <td class="times-cons">${r.notes ? escapeHtml(r.notes) : "—"}</td>
      </tr>`).join("") || `<tr><td colspan="13" class="report-empty">Няма записани времена за този филтър.</td></tr>`}</tbody>
    </table>`;
  v.querySelector("#times-back").addEventListener("click", () => { showSub("tasks"); renderTasks(); });
  v.querySelector("#tf-ws").addEventListener("change", e => { timesFilter.workshop = e.target.value; renderTimes(); });
  v.querySelector("#tf-m").addEventListener("change", e => { timesFilter.machine = e.target.value; renderTimes(); });
  v.querySelector("#tf-w").addEventListener("change", e => { timesFilter.worker = e.target.value; renderTimes(); });
  v.querySelector("#times-csv").addEventListener("click", () => exportTimesCsv(rows));
}
/* ---------- Дневни отчети от боядисването (в „Времена", само админи) ---------- */
async function loadPaintingReports() {
  const box = document.getElementById("painting-reports");
  if (!box) return;
  let list = [];
  try {
    const { data } = await sb.from("app_config").select("*").eq("id", "painting_reports").maybeSingle();
    list = (data && data.data && Array.isArray(data.data.list)) ? data.data.list : [];
  } catch (e) {}
  list = list.slice().sort((a, b) => String(b.endedAt).localeCompare(String(a.endedAt)));
  const passesOf = r => (r.passes != null ? r.passes : (r.batches || []).reduce((s, b) => s + (b.kols || 0), 0));
  const lineOf = r => r.line ? r.line : "автоматична";
  box.innerHTML =
    `<div class="workers-head" style="margin-top:22px"><h3>🎨 Боядисване — дневни отчети</h3></div>` +
    (list.length
      ? `<table class="report-table"><thead><tr><th>Дата</th><th>Линия</th><th>Цветове (RAL)</th><th class="num">Пускания</th><th class="num">Общо (бр.)</th><th>Оператор</th><th></th></tr></thead><tbody>` +
        list.map((r, i) => {
          const passes = passesOf(r);
          return `<tr>
          <td>${escapeHtml(fmtLogDate(r.date))}</td>
          <td>${escapeHtml(lineOf(r))}</td>
          <td>${escapeHtml((r.paints || []).join(", ")) || "—"}</td>
          <td class="num">${passes ? Number(passes).toLocaleString("bg") : "—"}</td>
          <td class="num">${Number(r.total || 0).toLocaleString("bg")}</td>
          <td>${escapeHtml(r.by || "—")}</td>
          <td style="white-space:nowrap"><button class="btn btn-small pr-toggle" data-i="${i}">▸ Детайли</button> <button class="btn btn-small pr-csv" data-i="${i}">⤓ Excel</button></td>
        </tr>
        <tr class="pr-detail" data-i="${i}" hidden><td colspan="7">${paintingReportDetailHtml(r)}</td></tr>`;
        }).join("") + `</tbody></table>`
      : `<p class="report-empty">Още няма дневни отчети от боядисването.</p>`);
  box.querySelectorAll(".pr-csv").forEach(btn => btn.addEventListener("click", () => exportPaintingReportCsv(list[+btn.dataset.i])));
  box.querySelectorAll(".pr-toggle").forEach(btn => btn.addEventListener("click", () => {
    const dr = box.querySelector('.pr-detail[data-i="' + btn.dataset.i + '"]');
    if (dr) { dr.hidden = !dr.hidden; btn.textContent = (dr.hidden ? "▸" : "▾") + " Детайли"; }
  }));
}
// Разгъната структура на един дневен отчет: по подвеска + по партиди (цвят).
function paintingReportDetailHtml(r) {
  const THS = "text-align:left;font-size:11px;color:#6B7686;font-weight:600;padding:2px 10px 4px 0;border-bottom:1px solid #D2DAE4";
  const TDS = "padding:2px 10px 2px 0;font-size:12px";
  const num = "text-align:right";
  const th = (t, extra) => `<th style="${THS};${extra || ""}">${t}</th>`;
  const td = (t, extra) => `<td style="${TDS};${extra || ""}">${t}</td>`;
  const kv = obj => Object.entries(obj || {}).sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `<tr>${td(escapeHtml(k))}${td(Number(v).toLocaleString("bg"), num)}</tr>`).join("");
  const hangerRows = kv(r.totalsByHanger) || `<tr>${td("—")}</tr>`;
  const detailRows = kv(r.totalsByDetail);
  const batchRows = (r.batches || []).map(b => {
    let hhmm = ""; try { hhmm = new Date(b.at).toLocaleTimeString("bg", { hour: "2-digit", minute: "2-digit" }); } catch (e) {}
    const det = Object.entries(b.byHanger || b.byDetail || {}).map(([k, v]) => escapeHtml(k) + ":" + v).join(" ");
    return `<tr>${td(escapeHtml(hhmm))}${td(escapeHtml(b.ral || ""))}${td(b.kols || "—", num)}${td(Number(b.total || 0).toLocaleString("bg"), num)}${td(det)}</tr>`;
  }).join("") || `<tr>${td("—")}</tr>`;
  const tblStyle = "border-collapse:collapse;width:100%";
  const detailBlock = detailRows
    ? `<div style="min-width:190px"><h5 style="margin:0 0 6px">По вид детайл</h5><table style="${tblStyle}"><thead><tr>${th("Детайл")}${th("Бр.", num)}</tr></thead><tbody>${detailRows}</tbody></table></div>`
    : "";
  return `<div style="display:flex;gap:26px;flex-wrap:wrap;padding:8px 0 12px">
    <div style="min-width:190px"><h5 style="margin:0 0 6px">По подвеска</h5><table style="${tblStyle}"><thead><tr>${th("Подвеска")}${th("Детайли", num)}</tr></thead><tbody>${hangerRows}</tbody></table></div>
    ${detailBlock}
    <div style="min-width:340px;flex:1"><h5 style="margin:0 0 6px">По партиди (цвят)</h5><table style="${tblStyle}"><thead><tr>${th("Час")}${th("RAL")}${th("Пускания", num)}${th("Детайли", num)}${th("Подвески")}</tr></thead><tbody>${batchRows}</tbody></table></div>
  </div>`;
}
function exportPaintingReportCsv(r) {
  if (!r) return;
  const esc = s => `"${String(s == null ? "" : s).replace(/"/g, '""')}"`;
  const L = [];
  const passes = r.passes != null ? r.passes : (r.batches || []).reduce((s, b) => s + (b.kols || 0), 0);
  L.push([esc("Отчет боядисване")].join(","));
  L.push([esc("Дата"), esc(fmtLogDate(r.date))].join(","));
  L.push([esc("Линия"), esc(r.line || "автоматична")].join(","));
  L.push([esc("Оператор"), esc(r.by || "")].join(","));
  L.push([esc("Цветове (RAL)"), esc((r.paints || []).join(" "))].join(","));
  L.push([esc("Пускания (кол)"), esc(passes || 0)].join(","));
  L.push([esc("Общо детайли"), esc(r.total || 0)].join(","));
  L.push("");
  L.push([esc("Подвеска"), esc("Детайли (бр.)")].join(","));
  Object.entries(r.totalsByHanger || {}).forEach(([k, v]) => L.push([esc(k), esc(v)].join(",")));
  if (Object.keys(r.totalsByDetail || {}).length) {
    L.push("");
    L.push([esc("Детайл"), esc("Боядисани (бр.)")].join(","));
    Object.entries(r.totalsByDetail).forEach(([k, v]) => L.push([esc(k), esc(v)].join(",")));
  }
  L.push("");
  L.push([esc("Партиди (по цвят)")].join(","));
  L.push([esc("Час"), esc("RAL"), esc("Пускания"), esc("Общо (бр.)"), esc("Подвески/детайли")].join(","));
  (r.batches || []).forEach(bt => {
    let hhmm = ""; try { hhmm = new Date(bt.at).toLocaleTimeString("bg", { hour: "2-digit", minute: "2-digit" }); } catch (e) {}
    const det = Object.entries(bt.byHanger || bt.byDetail || {}).map(([k, v]) => k + ":" + v).join(" ");
    L.push([esc(hhmm), esc(bt.ral || ""), esc(bt.kols || 0), esc(bt.total || 0), esc(det)].join(","));
  });
  const blob = new Blob(["﻿" + L.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "boyadisvane-" + (r.date || "") + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function exportTimesCsv(rows) {
  const head = ["Дата", "Цех", "Машина", "Клиент", "Продукт", "Код", "Операция", "Служител", "Брой", "Време 1 брой (сек)", "Време 1 лист (сек)", "Време кол-во/поръчка (сек)", "Настройка (сек)", "Бележки"];
  const esc = s => `"${String(s == null ? "" : s).replace(/"/g, '""')}"`;
  const lines = [head.map(esc).join(",")];
  rows.forEach(r => lines.push([
    fmtLogDate(r.date), r.workshop, r.machine, r.client, r.product, r.code, r.operation, r.worker, r.qty,
    (r.tPiece && r.tPiece.sec) || "", (r.tSheet && r.tSheet.sec) || "", (r.tOrder && r.tOrder.sec) || "", (r.tSetup && r.tSetup.sec) || "", r.notes || "",
  ].map(esc).join(",")));
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "vremena.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- Инициализация ---------- */
function tInit() {
  const btn = document.getElementById("btn-tasks");
  if (!btn) return;
  btn.addEventListener("click", () => { prodModeOff(); openTasks(); });
  const pBtn = document.getElementById("btn-production");
  if (pBtn) pBtn.addEventListener("click", openProduction);
  const myPlanBtn = document.getElementById("tasks-myplan");
  if (myPlanBtn) myPlanBtn.addEventListener("click", myShiftPlanDialog);
  const packBtn = document.getElementById("btn-packing-ws");
  if (packBtn) packBtn.addEventListener("click", () => openWorkshopDirect("Опаковане/Експедиция"));
  document.getElementById("tasks-close").addEventListener("click", () => {
    document.getElementById("tasks-modal").hidden = true;
    prodModeOff();
  });
  document.getElementById("tasks-logout").addEventListener("click", () => {
    MY_WORKER = null;
    if (typeof sb !== "undefined" && sb) sb.auth.signOut();
  });
  document.getElementById("task-workshop").addEventListener("change", () => { WS_PICKED = true; selectedTasks.clear(); renderWorkerFilter(); renderTasks(); renderProdWsBar(); });
  const wsPickBtn = document.getElementById("btn-ws-picker");
  if (wsPickBtn) wsPickBtn.addEventListener("click", () => { WS_PICKED = false; renderTasks(); });
  document.getElementById("task-worker-filter").addEventListener("change", () => { renderTasks(); renderProdLoadBar(); });
  const clientFilterEl = document.getElementById("task-client-filter");
  if (clientFilterEl) clientFilterEl.addEventListener("change", renderTasks);
  const orderFilterEl = document.getElementById("task-order-filter");
  if (orderFilterEl) orderFilterEl.addEventListener("change", renderTasks);
  const ordersProdBtn = document.getElementById("btn-orders-prod");
  if (ordersProdBtn) ordersProdBtn.addEventListener("click", openOrdersInProduction);
  const masterBtn = document.getElementById("btn-master");
  if (masterBtn) masterBtn.addEventListener("click", () => { if (typeof openMasterReport === "function") openMasterReport(); });
  document.getElementById("task-search").addEventListener("input", uiDebounce(renderTasks, 200));
  const rf = document.getElementById("task-ready-filter");
  if (rf) rf.addEventListener("change", renderTasks);
  const ab = document.getElementById("task-archive-btn");
  if (ab) ab.addEventListener("click", () => { TASKS_ARCHIVE = !TASKS_ARCHIVE; renderTasks(); });
  const thead = document.querySelector(".tasks-table thead");
  if (thead) thead.addEventListener("click", e => {
    const th = e.target.closest("th[data-sort]"); if (!th) return;
    const key = th.dataset.sort;
    if (sortState.key === key) sortState.dir *= -1;
    else { sortState.key = key; sortState.dir = 1; }
    renderTasks();
  });
  document.getElementById("btn-add-task").addEventListener("click", addTaskManual);
  document.getElementById("erp-file").addEventListener("change", e => {
    if (e.target.files[0]) importERP(e.target.files[0]); e.target.value = "";
  });
  document.getElementById("task-file").addEventListener("change", e => {
    if (taskFileTarget && e.target.files.length) handleTaskFiles(taskFileTarget, [...e.target.files]);
    e.target.value = ""; taskFileTarget = null;
  });
  document.getElementById("btn-workers").addEventListener("click", toggleWorkers);
  document.getElementById("btn-task-report").addEventListener("click", toggleReport);
  const bx = document.getElementById("btn-export-tasks"); if (bx) bx.addEventListener("click", exportWorkshopTasksExcel);
  const bt = document.getElementById("btn-times"); if (bt) bt.addEventListener("click", toggleTimes);
  const bp = document.getElementById("btn-planning"); if (bp && typeof togglePlanning === "function") bp.addEventListener("click", togglePlanning);
  const bb = document.getElementById("btn-board"); if (bb && typeof toggleBoard === "function") bb.addEventListener("click", toggleBoard);
  const bea = document.getElementById("btn-extra-activity"); if (bea) bea.addEventListener("click", openExtraActivityDialog);
  const bm = document.getElementById("btn-messages"); if (bm) bm.addEventListener("click", openMessages);
  const bsup = document.getElementById("btn-supply"); if (bsup) bsup.addEventListener("click", openSupply);
  const bidea = document.getElementById("btn-ideas"); if (bidea) bidea.addEventListener("click", openIdeas);
  const balert = document.getElementById("msg-alert"); if (balert) balert.addEventListener("click", openMessagesFromBanner);
  const bmm = document.getElementById("btn-main-messages"); if (bmm) bmm.addEventListener("click", openMessagesFromMain);
}
document.addEventListener("DOMContentLoaded", tInit);
