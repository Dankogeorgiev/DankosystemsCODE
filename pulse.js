/* Данко Системс — „Пулс" (табло на собственика).
   Един екран с най-важното в момента: производство днес, заявки, закъснели,
   незавършено производство по цех, материали под минимум. Достъп само за
   PULSE_EMAILS (pulseAllowed). Ползва erpSelectAll/escapeHtml/erpNum от другите файлове. */

function pulseToday() { return new Date().toISOString().slice(0, 10); }

async function openPulse() {
  if (typeof pulseAllowed === "function" && !pulseAllowed()) { alert("Нямаш достъп до Пулс."); return; }
  const m = document.getElementById("pulse-modal");
  if (!m) return;
  m.hidden = false;
  await renderPulse();
}
function closePulse() { const m = document.getElementById("pulse-modal"); if (m) m.hidden = true; }

/* Пулсът има два под-таба: „⚡ Днес" (класическото табло) и „📅 Месечни резултати". */
let PULSE_TAB = "today";
async function renderPulse() {
  const view = document.getElementById("pulse-view");
  if (!view) return;
  view.innerHTML = `
    <div class="pr-row" style="margin-bottom:8px">
      <button class="btn btn-small ${PULSE_TAB === "today" ? "btn-primary" : ""}" id="pu-nav-t">⚡ Днес</button>
      <button class="btn btn-small ${PULSE_TAB === "monthly" ? "btn-primary" : ""}" id="pu-nav-m">📅 Месечни резултати</button>
      <button class="btn btn-small ${PULSE_TAB === "clients" ? "btn-primary" : ""}" id="pu-nav-c">🤖 AI анализи</button>
      <button class="btn btn-small ${PULSE_TAB === "activity" ? "btn-primary" : ""}" id="pu-nav-a">👣 Активност</button>
    </div><div id="pulse-body"><p class="erp-loading">Зареждане на пулса…</p></div>`;
  view.querySelector("#pu-nav-t").addEventListener("click", () => { PULSE_TAB = "today"; renderPulse(); });
  view.querySelector("#pu-nav-m").addEventListener("click", () => { PULSE_TAB = "monthly"; renderPulse(); });
  view.querySelector("#pu-nav-c").addEventListener("click", () => { PULSE_TAB = "clients"; renderPulse(); });
  view.querySelector("#pu-nav-a").addEventListener("click", () => { PULSE_TAB = "activity"; renderPulse(); });
  const body = view.querySelector("#pulse-body");
  if (PULSE_TAB === "monthly") await pulseMonthly(body);
  else if (PULSE_TAB === "clients") await pulseAI(body);
  else if (PULSE_TAB === "activity") await pulseActivity(body);
  else await pulseRenderToday(body);
}

async function pulseRenderToday(v) {
  if (!v) return;
  v.innerHTML = `<p class="erp-loading">Зареждане на пулса…</p>`;
  const today = pulseToday();
  let orders = [], tasks = [], lowMat = [], sales = [], invoices = [], purchases = [], recvList = [], payList = [];
  try {
    const [co, tk, mat, sl, inv, pu, cfg] = await Promise.all([
      erpSelectAll("customer_orders", "data"),
      erpSelectAll("tasks", "data,done"),
      erpSelectAll("v_material_stock", "code,name,stock,min_stock,below_min", "below_min", true),
      erpSelectAll("sales", "data").catch(() => ({ data: [] })),
      erpSelectAll("invoices", "data,posted,kind").catch(() => ({ data: [] })),
      erpSelectAll("purchases", "data").catch(() => ({ data: [] })),
      sb.from("app_config").select("id,data").in("id", ["receivables", "payables"]).then(r => r).catch(() => ({ data: [] })),
    ]);
    orders = (co.data || []).map(r => r.data || {});
    tasks = tk.data || [];
    lowMat = mat.data || [];
    sales = (sl && sl.data || []).map(r => r.data || {});
    invoices = (inv && inv.data || []).map(r => ({ posted: r.posted, kind: r.kind, ...(r.data || {}) }));
    purchases = (pu && pu.data || []).map(r => r.data || {});
    const cfgRows = (cfg && cfg.data) || [];
    recvList = ((cfgRows.find(r => r.id === "receivables") || {}).data || {}).list || [];
    payList = ((cfgRows.find(r => r.id === "payables") || {}).data || {}).list || [];
  } catch (e) {
    v.innerHTML = `<div class="erp-error"><h3>Грешка при зареждане</h3><p>${escapeHtml(e.message || String(e))}</p></div>`;
    return;
  }

  // Заявки
  const activeOrders = orders.filter(o => (o.status || "нова") !== "завършена");
  const inProd = activeOrders.filter(o => o.production || o.status === "в производство");
  const overdue = activeOrders.filter(o => o.deadline && o.deadline < today)
    .sort((a, b) => String(a.deadline).localeCompare(String(b.deadline)));

  // Производство днес + незавършено (WIP) по цех
  let todayQty = 0, todayEntries = 0;
  const workersToday = new Set();
  const wipByWs = {};
  tasks.forEach(r => {
    const t = r.data || {};
    const isExtra = t.source && t.source.kind === "extra";
    (t.logs || []).forEach(l => {
      if (l.date === today) {
        todayQty += Number(l.qty) || 0; todayEntries++;
        if (l.worker) workersToday.add(l.worker);
      }
    });
    const qty = Number(t.qty) || 0, prod = Number(t.produced) || 0;
    const isDone = r.done || (qty > 0 && prod >= qty);
    if (!isDone && !isExtra && t.workshop) wipByWs[t.workshop] = (wipByWs[t.workshop] || 0) + 1;
  });
  const wipRows = Object.entries(wipByWs).sort((a, b) => b[1] - a[1]);
  const totalWip = wipRows.reduce((s, [, n]) => s + n, 0);

  // Пари: стойност на всички заявки + продажби за месеца (без ДДС), по валута.
  const num = v => (typeof erpToNum === "function") ? erpToNum(v) : (Number(v) || 0);
  const lineNet = arr => (arr || []).reduce((a, l) => a + num(l.qty) * num(l.unitPrice), 0);
  const money = (n, cur) => Math.round(n).toLocaleString("bg-BG") + " " + (cur === "BGN" ? "лв" : cur === "EUR" ? "€" : (cur || "€"));
  // Заявки: колко пари ОСТАВАТ за изпълнение (поръчано − вече доставено), само
  // по активните. Цялата стойност е подвеждаща — част от нея вече е изпратена.
  const lineLeft = arr => (arr || []).reduce((a, l) => {
    const q = num(l.qty);
    const d = Math.min(Math.max(0, Number(l.delivered) || 0), q);
    return a + (q - d) * num(l.unitPrice);
  }, 0);
  const ordersValue = activeOrders.reduce((s, o) => s + lineNet(o.lines), 0);
  const ordersLeft = activeOrders.reduce((s, o) => s + lineLeft(o.lines), 0);
  const ordersDone = Math.max(0, ordersValue - ordersLeft);
  const month = today.slice(0, 7);
  // (картата „продажби месец" е премахната — фактурираното е меродавното)

  // Финанси: приходи (издадени фактури този месец), разходи (покупки този месец),
  // вземания от клиенти и задължения към доставчици. Всичко в EUR (BGN → /1.95583).
  const toEur = (n, cur) => cur === "BGN" ? n / 1.95583 : n;
  let invMonth = 0, invToday = 0, invTodayVat = 0, invTodayN = 0;
  invoices.forEach(o => {
    if (!o.posted || o.kind === "proforma") return;
    const d = String(o.issueDate || "").slice(0, 10);
    if (d.slice(0, 7) !== month && d !== today) return;
    const sign = o.kind === "credit" ? -1 : 1;
    const net = sign * toEur(lineNet(o.lines), o.currency || "EUR");
    if (d.slice(0, 7) === month) invMonth += net;
    if (d === today) {
      const rate = Number(o.vatRate != null ? o.vatRate : 20);
      invToday += net; invTodayVat += net * (1 + rate / 100); invTodayN++;
    }
  });
  let purchMonth = 0;
  purchases.forEach(o => {
    if (String(o.date || "").slice(0, 7) !== month) return;
    if (o.docType === "goods") return;   // стоковата разписка не е разход — парите идват с покриващата фактура
    const pSign = o.docType === "credit" ? -1 : 1;   // кредитно известие: намалява разхода
    purchMonth += pSign * toEur(lineNet(o.lines), o.currency || "BGN");
  });
  // Платени заплати за месеца (Заплати седмично): От банка + CODE 005.
  let salMonth = 0;
  try {
    const { data: pr } = await sb.from("app_config").select("data").eq("id", "payroll_m_" + month).maybeSingle();
    const entries = (pr && pr.data && pr.data.entries) || {};
    if (typeof payFridays === "function" && typeof payFriNormalize === "function") {
      const [pY, pM] = month.split("-").map(Number);
      const fridays = payFridays(pY, pM);
      Object.values(entries).forEach(r => {
        const map = payFriNormalize(r || {}, fridays);
        Object.values(map).forEach(x => { salMonth += (Number(x.b) || 0) + (Number(x.c) || 0); });
      });
    }
  } catch (e) { /* без заплати, ако модулът/записът липсва */ }

  // ДДС за месеца: начислено по издадените фактури − ДДС по покупките.
  let vatOut = 0, vatIn = 0;
  invoices.forEach(o => {
    if (!o.posted || o.kind === "proforma") return;
    if (String(o.issueDate || "").slice(0, 7) !== month) return;
    const sign = o.kind === "credit" ? -1 : 1;
    const rate = Number(o.vatRate != null ? o.vatRate : 20);
    vatOut += sign * toEur(lineNet(o.lines) * rate / 100, o.currency || "EUR");
  });
  purchases.forEach(o => {
    if (String(o.date || "").slice(0, 7) !== month) return;
    if (o.docType === "goods") return;   // ДДС кредитът идва с покриващата фактура, не със стоковата
    // Смесени ставки по редове (напр. Идънред/Йетел) — броим точно, ред по ред.
    if (typeof erpPuTotals === "function") { vatIn += toEur(erpPuTotals(o).vat, o.currency || "BGN"); return; }
    const rate = Number(o.vatRate != null ? o.vatRate : 20);
    vatIn += (o.docType === "credit" ? -1 : 1) * toEur(lineNet(o.lines) * rate / 100, o.currency || "BGN");
  });
  const vatDue = vatOut - vatIn;   // >0 → за внасяне; <0 → за възстановяване

  // Стоковите разписки ЧАКАТ ФАКТУРИРАНЕ — не са реално вземане и не влизат
  // в картата (Данко, 19.10.2026). Виждат се във Вземания → 📦 Стокови.
  const recvUnpaid = recvList.filter(p => !p.paid && (p.docType || "Фактура") !== "Стокова");
  // Остатък = сума − частичните плащания (p.payments).
  const recvRest = p => (num(p.amount) || 0) - (p.payments || []).reduce((s, x) => s + (num(x.amount) || 0), 0);
  const recvSum = recvUnpaid.reduce((s, p) => s + recvRest(p), 0);
  const recvOver = recvUnpaid.filter(p => p.dueDate && p.dueDate < today)
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
  const recvOverSum = recvOver.reduce((s, p) => s + recvRest(p), 0);
  const payUnpaid = payList.filter(p => !p.paid);
  // Остатък по фактура = с ДДС − платеното до момента (частичните плащания) —
  // същата сметка като в екрана „Задължения", иначе Пулсът показваше пълните
  // суми и се разминаваше с него.
  const payRest = p => Math.max(0, (num(p.amountVat) || 0) - (num(p.paidAmount) || 0));
  const paySum = payUnpaid.reduce((s, p) => s + payRest(p), 0);
  // Дължимо до края на месеца (с ДДС): неплатени фактури със срок до последния
  // ден на текущия месец — включително вече просрочените.
  const eomD = new Date(); const eom = `${eomD.getFullYear()}-${String(eomD.getMonth() + 1).padStart(2, "0")}-${String(new Date(eomD.getFullYear(), eomD.getMonth() + 1, 0).getDate()).padStart(2, "0")}`;
  const payMonthItems = payUnpaid.filter(p => p.dueDate && p.dueDate <= eom);
  const payMonthSum = payMonthItems.reduce((s, p) => s + payRest(p), 0);
  // Задължения СЛЕДВАЩ месец (с ДДС): падеж след края на този месец, до края на следващия.
  const nmEndD = new Date(eomD.getFullYear(), eomD.getMonth() + 2, 0);
  const nmEom = `${nmEndD.getFullYear()}-${String(nmEndD.getMonth() + 1).padStart(2, "0")}-${String(nmEndD.getDate()).padStart(2, "0")}`;
  const payNextItems = payUnpaid.filter(p => p.dueDate && p.dueDate > eom && p.dueDate <= nmEom);
  const payNextSum = payNextItems.reduce((s, p) => s + payRest(p), 0);

  // Всяка карта е ВРАТА към модула, от който идват числата ѝ (go = ЕРП раздел
  // или "tasks" за Цехове) — клик = отиваш там.
  const card = (label, value, cls, go) => `<div class="pulse-card ${cls || ""}${go ? " pulse-go" : ""}"${go ? ` data-go="${go}" title="Отвори: ${escapeHtml(pulseGoLabel(go))}"` : ""}><div class="pulse-val">${value}</div><div class="pulse-lbl">${label}</div></div>`;

  v.innerHTML = `
    <div class="pulse-cards">
      ${card(`фактурирано ДНЕС (без ДДС) · ${invTodayN} бр. · с ДДС ${money(invTodayVat, "EUR")}`, money(invToday, "EUR"), invTodayN ? "money" : "", "invoices")}
      ${card("фактурирано месец (без ДДС)", money(invMonth, "EUR"), "money", "invoices")}
      ${card("разходи месец (без ДДС)", money(purchMonth, "EUR"), "money", "purchases")}
      ${card("вземания от клиенти (с ДДС)", money(recvSum, "EUR"), recvOver.length ? "warn" : "money", "receivables")}
      ${card("от тях просрочени", money(recvOverSum, "EUR") + " · " + recvOver.length + " бр.", recvOver.length ? "danger" : "", "receivables")}
      ${card("общо задължения (с ДДС)", money(paySum, "EUR"), "", "payables")}
      ${card("дължимо до края на месеца (с ДДС)", money(payMonthSum, "EUR") + " · " + payMonthItems.length + " бр.", payMonthItems.length ? "warn" : "", "payables")}
      ${card("задължения следващ месец (с ДДС)", money(payNextSum, "EUR") + " · " + payNextItems.length + " бр.", payNextItems.length ? "info" : "", "payables")}
      ${card(`оставащи заявки · поръчани ${money(ordersValue, "EUR")}, доставени ${money(ordersDone, "EUR")}`, money(ordersLeft, "EUR"), "money", "customer")}
      ${card("платени заплати месец (банка + 005)", money(salMonth, "EUR"), "money", "finance")}
      ${card(vatDue >= 0 ? "ДДС за внасяне (месец)" : "ДДС за възстановяване (месец)", money(Math.abs(vatDue), "EUR"), vatDue >= 0 ? "warn" : "ok", "invoices")}
      ${card("произведено днес (бр.)", erpNum(todayQty), "ok", "tasks")}
      ${card("работници днес", workersToday.size, "", "tasks")}
      ${card("активни заявки", activeOrders.length, "", "customer")}
      ${card("в производство", inProd.length, "info", "customer")}
      ${card("закъснели заявки", overdue.length, overdue.length ? "danger" : "", "customer")}
      ${card("незавършени задачи", totalWip, "", "tasks")}
      ${card("материали под минимум", lowMat.length, lowMat.length ? "warn" : "", "materials")}
    </div>
    <div class="pulse-grid">
      <div class="pulse-panel">
        <h4>🏭 Незавършено производство по цех</h4>
        ${wipRows.length
          ? `<table class="report-table"><tbody>${wipRows.map(([w, n]) => `<tr><td>${escapeHtml(w)}</td><td class="num"><b>${n}</b> задачи</td></tr>`).join("")}</tbody></table>`
          : `<p class="erp-muted">Няма незавършени задачи.</p>`}
      </div>
      <div class="pulse-panel">
        <h4>💵 Просрочени вземания (${recvOver.length})</h4>
        ${recvOver.length
          ? `<table class="report-table"><thead><tr><th>Клиент</th><th>Фактура</th><th>Падеж</th><th class="num">EUR</th></tr></thead><tbody>${recvOver.slice(0, 15).map(p => `<tr><td>${escapeHtml(p.client || "")}</td><td>${escapeHtml(p.invoiceNo || "")}</td><td class="pulse-danger">${erpDMY(p.dueDate)}</td><td class="num">${money(num(p.amount) || 0, "EUR")}</td></tr>`).join("")}</tbody></table>${recvOver.length > 15 ? `<p class="erp-muted">…и още ${recvOver.length - 15}</p>` : ""}`
          : `<p class="erp-muted">Няма просрочени вземания. 🎉</p>`}
      </div>
      <div class="pulse-panel">
        <h4>⏰ Закъснели заявки (${overdue.length})</h4>
        ${overdue.length
          ? `<table class="report-table"><thead><tr><th>№</th><th>Клиент</th><th>Срок</th></tr></thead><tbody>${overdue.slice(0, 25).map(o => `<tr><td>${escapeHtml(o.ourNo || "—")}</td><td>${escapeHtml(o.clientName || "")}</td><td class="pulse-danger">${erpDMY(o.deadline)}</td></tr>`).join("")}</tbody></table>${overdue.length > 25 ? `<p class="erp-muted">…и още ${overdue.length - 25}</p>` : ""}`
          : `<p class="erp-muted">Няма закъснели заявки. 🎉</p>`}
      </div>
      <div class="pulse-panel">
        <h4>🧱 Материали под минимум (${lowMat.length})</h4>
        ${lowMat.length
          ? `<table class="report-table"><thead><tr><th>Код</th><th>Материал</th><th class="num">Налично</th><th class="num">Мин.</th></tr></thead><tbody>${lowMat.slice(0, 40).map(m => `<tr><td>${escapeHtml(m.code || "")}</td><td>${escapeHtml(m.name || "")}</td><td class="num pulse-warn">${erpNum(m.stock)}</td><td class="num">${erpNum(m.min_stock)}</td></tr>`).join("")}</tbody></table>${lowMat.length > 40 ? `<p class="erp-muted">…и още ${lowMat.length - 40}</p>` : ""}`
          : `<p class="erp-muted">Всичко е над минимума. 👍</p>`}
      </div>
    </div>
    <p class="erp-muted pulse-ts">Днес: ${today} · ${todayEntries} записа · обновено ${new Date().toLocaleTimeString("bg-BG")}</p>`;

  v.querySelectorAll(".pulse-go").forEach(c => c.addEventListener("click", () => pulseGoto(c.dataset.go)));
}

/* Клик върху карта → модулът-източник. "tasks" отваря Цехове; всичко друго
   е ЕРП раздел (erpSetTab имената от erpDispatchTab). */
const PULSE_GO_LABELS = {
  invoices: "Фактуриране", purchases: "Покупки", receivables: "Вземания",
  payables: "Задължения", customer: "Заявки", finance: "Финанси",
  materials: "Склад материали", tasks: "Производство · Цехове",
};
function pulseGoLabel(go) { return PULSE_GO_LABELS[go] || go; }
function pulseGoto(go) {
  if (!go) return;
  closePulse();
  if (go === "tasks") {
    if (typeof openTasks === "function") openTasks();
    return;
  }
  if (typeof openErp === "function") {
    if (typeof ERP !== "undefined") ERP.tab = go;
    openErp();
  }
}

function pulseInit() {
  const btn = document.getElementById("btn-pulse");
  if (btn) btn.addEventListener("click", openPulse);
  const btn2 = document.getElementById("erp-pulse-btn");   // бутонът в Склад/ЕРП (синята група)
  if (btn2) btn2.addEventListener("click", openPulse);
  const c = document.getElementById("pulse-close"); if (c) c.addEventListener("click", closePulse);
  const r = document.getElementById("pulse-refresh"); if (r) r.addEventListener("click", renderPulse);
}
document.addEventListener("DOMContentLoaded", pulseInit);

/* ---------- 📅 Месечни резултати ----------
   Ред за всеки месец (последните 12):
   • Фактури без ДДС — АВТОМАТИЧНО от издадените фактури (+ДИ, −КИ, без проформи);
   • Стокови разписки и 005 — РЪЧНО (продажби без фактура), влизат в Общо продажби;
   • Заплати — АВТОМАТИЧНО: „ОБЩО получено" от Месечния отчет (Заплати седмично);
   • Осигуровки — АВТОМАТИЧНО от Ведомостта (payroll_osig_<месец>, вкл. „извън
     списъка"); ако за месеца няма ведомост — поле за РЪЧНО въвеждане;
   • Кредити — РЪЧНО;
   • Резултат = Общо продажби − Заплати − Осигуровки − Кредити.
   Ръчните стойности се пазят в app_config „pulse_monthly". */

async function pulseMonthlyLoad() {
  try { const { data } = await sb.from("app_config").select("data").eq("id", "pulse_monthly").maybeSingle(); return (data && data.data && data.data.months) || {}; }
  catch (e) { return {}; }
}
/* Регистър „Стокови/005" (продажби без фактура): list = записите (клиент,
   сума, неплатено), deleted = натрупаните суми на ИЗТРИТИ записи по месец —
   така месечният сбор не пада, дори записът да се разчисти от списъка. */
async function pulseC005Load() {
  try { const { data } = await sb.from("app_config").select("data").eq("id", "pulse_c005").maybeSingle(); const d = (data && data.data) || {}; return { list: d.list || [], deleted: d.deleted || {} }; }
  catch (e) { return { list: [], deleted: {} }; }
}
async function pulseC005Save(store) {
  const { error } = await sb.from("app_config").upsert({ id: "pulse_c005", data: store, updated_at: new Date().toISOString() });
  if (error) { alert("Грешка при запис: " + error.message); return false; }
  return true;
}
async function pulseMonthlySave(months) {
  const { error } = await sb.from("app_config").upsert({ id: "pulse_monthly", data: { months }, updated_at: new Date().toISOString() });
  if (error) { alert("Грешка при запис: " + error.message); return false; }
  return true;
}

async function pulseMonthly(v) {
  v.innerHTML = `<p class="erp-loading">Смятам месеците…</p>`;
  const toEur = (n, cur) => cur === "BGN" ? n / 1.95583 : n;
  const num = x => (typeof erpToNum === "function") ? erpToNum(x) : (Number(x) || 0);
  const lineNet = arr => (arr || []).reduce((a, l) => a + num(l.qty) * num(l.unitPrice), 0);
  const eur = n => (Number(n) || 0).toLocaleString("bg-BG", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";

  // 📜 Историята преди юли 2026 — пренесена от ексела на Данко (29.10.2026),
  // EUR. Числата влизат като „авто" стойности на тези месеци: празно поле =
  // тези числа, а ръчна корекция ги надписва както при всички месеци.
  // В бележката стоят оригиналните тотали от ексела; перата му не сумират
  // точно до тотала (разлики до 400 €), затова Резултатът е по формулата.
  const PULSE_HISTORY = {
    "2026-01": { inv: 218000, pur: 118000, sal: 41000, osig: 17400, credits: 16900, note: "от ексела: приходи 218 000 / разходи 193 000" },
    "2026-02": { inv: 258000, pur: 128000, sal: 41000, osig: 17400, credits: 16900, note: "от ексела: приходи 258 000 / разходи 203 000" },
    "2026-03": { inv: 251000, pur: 135000, sal: 42000, osig: 19500, credits: 16900, note: "от ексела: приходи 251 000 / разходи 213 500" },
    "2026-04": { inv: 195000, pur: 101000, sal: 45000, osig: 21500, credits: 16900, note: "от ексела: приходи 195 000 / разходи 184 000" },
    "2026-05": { inv: 196000, pur: 110000, sal: 47000, osig: 20500, credits: 16900, note: "от ексела: приходи 196 000 / разходи 194 000" },
    "2026-06": { inv: 220000, pur: 125000, sal: 47000, osig: 20500, credits: 16900, note: "от ексела: приходи 220 000 / разходи 209 400" },
  };
  // Месеците: от юли 2026 са пълните данни от документите; януари–юни 2026
  // е историята от ексела (горе). Най-новият отгоре.
  const PULSE_M_START = "2026-01";
  const months = [];
  const now = new Date();
  for (let i = 0; i < 36; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    if (m < PULSE_M_START) break;
    months.push(m);
  }

  let manual = {}, invoices = [], purchases = [], payRows = [], c005Store = { list: [], deleted: {} };
  try {
    const [man, inv, pu, pr, c5] = await Promise.all([
      pulseMonthlyLoad(),
      erpSelectAll("invoices", "data,posted,kind").catch(() => ({ data: [] })),
      erpSelectAll("purchases", "data").catch(() => ({ data: [] })),
      sb.from("app_config").select("id,data").like("id", "payroll%").then(r => r).catch(() => ({ data: [] })),
      pulseC005Load(),
    ]);
    manual = man || {};
    invoices = ((inv && inv.data) || []).map(r => ({ posted: r.posted, kind: r.kind, ...(r.data || {}) }));
    purchases = ((pu && pu.data) || []).map(r => r.data || {});
    payRows = (pr && pr.data) || [];
    c005Store = c5 || { list: [], deleted: {} };
  } catch (e) {
    v.innerHTML = `<div class="erp-error"><h3>Грешка при зареждане</h3><p>${escapeHtml(e.message || String(e))}</p></div>`;
    return;
  }

  // Фактурирано без ДДС по месеци (посочени, без проформи; КИ с минус) + ДДС продажби.
  const invByMonth = {}, vatOutByMonth = {};
  invoices.forEach(o => {
    if (!o.posted || o.kind === "proforma") return;
    const m = String(o.issueDate || "").slice(0, 7);
    if (!m) return;
    const sign = o.kind === "credit" ? -1 : 1;
    const net = sign * toEur(lineNet(o.lines), o.currency || "EUR");
    invByMonth[m] = (invByMonth[m] || 0) + net;
    const rate = Number(o.vatRate != null ? o.vatRate : 20);
    vatOutByMonth[m] = (vatOutByMonth[m] || 0) + net * rate / 100;
  });

  // Разходи: всички Покупки за месеца без ДДС (стоковата разписка не е разход,
  // кредитното известие е с минус) + ДДС покупки (точно, ред по ред при смесени ставки).
  const purByMonth = {}, vatInByMonth = {};
  purchases.forEach(o => {
    const m = String(o.date || "").slice(0, 7);
    if (!m) return;
    if (o.docType === "goods") return;
    const pSign = o.docType === "credit" ? -1 : 1;
    purByMonth[m] = (purByMonth[m] || 0) + pSign * toEur(lineNet(o.lines), o.currency || "BGN");
    if (typeof erpPuTotals === "function") vatInByMonth[m] = (vatInByMonth[m] || 0) + toEur(erpPuTotals(o).vat, o.currency || "BGN");
    else {
      const rate = Number(o.vatRate != null ? o.vatRate : 20);
      vatInByMonth[m] = (vatInByMonth[m] || 0) + pSign * toEur(lineNet(o.lines) * rate / 100, o.currency || "BGN");
    }
  });

  // Заплати („ОБЩО получено" като в Месечния отчет) и осигуровки (ведомостта) по месеци.
  const salByMonth = {}, osigByMonth = {};
  const weekRows = payRows.filter(r => /^payroll_\d{4}-\d{2}-\d{2}$/.test(String(r.id || "")));
  const friRows = payRows.filter(r => /^payroll_m_\d{4}-\d{2}$/.test(String(r.id || "")));
  const osigRows = payRows.filter(r => /^payroll_osig_\d{4}-\d{2}$/.test(String(r.id || "")));
  weekRows.forEach(r => {
    const mon = (r.data && r.data.monday) || String(r.id).replace("payroll_", "");
    const m = String(mon).slice(0, 7);
    Object.values((r.data && r.data.entries) || {}).forEach(e => {
      ["bank", "cash", "nadnik", "overtime", "bonus"].forEach(k => { salByMonth[m] = (salByMonth[m] || 0) + (Number(e[k]) || 0); });
    });
  });
  friRows.forEach(r => {
    const m = String(r.id).replace("payroll_m_", "");
    const [fY, fM] = m.split("-").map(Number);
    const fridays = (typeof payFridays === "function") ? payFridays(fY, fM) : [];
    Object.values((r.data && r.data.entries) || {}).forEach(e => {
      if (typeof payFriNormalize === "function") {
        const map = payFriNormalize(e || {}, fridays);
        Object.values(map).forEach(x => { salByMonth[m] = (salByMonth[m] || 0) + (Number(x.b) || 0) + (Number(x.c) || 0) + (Number(x.o) || 0); });
      }
      salByMonth[m] = (salByMonth[m] || 0) + (Number((e && e.rz || {}).sum) || 0);
    });
  });
  osigRows.forEach(r => {
    const m = String(r.id).replace("payroll_osig_", "");
    const d = r.data || {};
    let s = 0;
    Object.values(d.byName || {}).forEach(x => { s += Number(x) || 0; });
    (d.extra || []).forEach(x => { s += Number(x.osig) || 0; });
    if (s) osigByMonth[m] = s;
  });

  // 005 по месеци: активните записи + натрупаното от изтритите (+ старо ръчно c005, ако е имало).
  const c005ByMonth = {};
  (c005Store.list || []).forEach(r => { const m = String(r.date || "").slice(0, 7); if (m) c005ByMonth[m] = (c005ByMonth[m] || 0) + (Number(r.amount) || 0); });
  Object.keys(c005Store.deleted || {}).forEach(m => { c005ByMonth[m] = (c005ByMonth[m] || 0) + (Number(c005Store.deleted[m]) || 0); });
  const unpaidSum = (c005Store.list || []).filter(r => r.unpaid).reduce((s, r) => s + (Number(r.amount) || 0), 0);

  const MONTH_BG = ["януари", "февруари", "март", "април", "май", "юни", "юли", "август", "септември", "октомври", "ноември", "декември"];
  const mLabel = m => { const [y, mm] = m.split("-").map(Number); return MONTH_BG[mm - 1] + " " + y; };
  const dash = n => Number(n) ? `<b>${eur(n)}</b>` : `<span class="erp-muted">—</span>`;
  const inp = (m, k, val, title) => `<input type="number" step="any" class="pum-in" data-m="${m}" data-k="${k}" value="${val ? val : ""}" placeholder="0" title="${title || ""}" style="width:96px;text-align:right" />`;

  const aiData = [];   // числата на месеците — за „🤖 AI анализ" (Данко, 24.10.2026)
  // Ръчна КОРЕКЦИЯ на всяка авто-колона (Данко, 26.10.2026): празно поле =
  // авто-стойността (стои като подсказка); напишеш ли число — ТО влиза в
  // сметките, а отдолу се вижда „авто: X", за да личи намесата. Изчистиш ли
  // полето — връща се на авто.
  const ovVal = (man, k, auto) => {
    const raw = man[k];
    return (raw === undefined || raw === null || raw === "") ? auto : Number(raw) || 0;
  };
  const ovCell = (m, k, man, auto, title) => {
    const has = !(man[k] === undefined || man[k] === null || man[k] === "");
    // span.pum-ov държи полето + „авто:" заедно — на телефона клетката е flex ред
    // (етикет вляво, стойност вдясно) и без обвивката се разпиляват.
    return `<span class="pum-ov"><input type="number" step="any" class="pum-in" data-m="${m}" data-k="${k}" value="${has ? escapeAttr(String(man[k])) : ""}" placeholder="${escapeAttr((Math.round(auto * 100) / 100).toFixed(2))}" title="${escapeAttr(title)}" style="width:96px;text-align:right${has ? ";border-color:#f59e0b;font-weight:700" : ""}" />${has ? `<div class="erp-muted" style="font-size:10.5px" title="Автоматичната стойност — изчисти полето, за да се върне">авто: ${eur(auto)}</div>` : ""}</span>`;
  };
  const rows = months.map(m => {
    const man = manual[m] || {};
    const hist = PULSE_HISTORY[m] || null;   // 📜 месец от ексела (преди Системата)
    const invA = invByMonth[m] || (hist && hist.inv) || 0;
    const c005 = (c005ByMonth[m] || 0) + (Number(man.c005) || 0);
    const purA = purByMonth[m] || (hist && hist.pur) || 0;
    const salA = salByMonth[m] || (hist && hist.sal) || 0;
    const osigAuto = osigByMonth[m] || (hist && hist.osig) || 0;
    const vatA = (vatOutByMonth[m] || 0) - (vatInByMonth[m] || 0);   // >0 → за внасяне
    // Стойностите В СМЕТКИТЕ: ръчната корекция печели, иначе автото.
    const inv = ovVal(man, "ovInv", invA);
    const pur = ovVal(man, "ovPur", purA);
    const sal = ovVal(man, "ovSal", salA);
    const osig = ovVal(man, "ovOsig", osigAuto || Number(man.osig) || 0);
    const vatDue = ovVal(man, "ovVat", vatA);
    const credits = Number(man.credits) || (hist && hist.credits) || 0;
    const other = Number(man.other) || 0;
    const salesT = inv + c005;
    const result = salesT - pur - sal - osig - credits - other - vatDue;
    aiData.push({ m, inv, c005, salesT, pur, sal, osig, credits, other, vatDue, result });
    // data-label-ите са за телефона: там редът става карта и етикетът на всяка
    // стойност идва от атрибута (erp.css прави td::before от data-label).
    return `<tr>
      <td class="pum-m" data-label=""><b>${mLabel(m)}</b>${hist ? ' <span title="История, пренесена от ексела — отпреди Системата. Числата се коригират ръчно като всички; празно поле = числото от ексела.">📜</span>' : ""}</td>
      <td class="num" data-label="Фактури (авто)">${ovCell(m, "ovInv", man, invA, "Фактурите (авто) — напиши число само ако искаш да КОРИГИРАШ месеца на ръка; празно = автоматичното")}</td>
      <td class="num" data-label="005 / стокови" title="Сборът от регистъра „Стокови/005“ отдолу — поправя се ТАМ (редовете и 🧹 старите)">${dash(c005)}</td>
      <td class="num" data-label="ОБЩО продажби" style="background:#f0f9ff"><b>${eur(salesT)}</b></td>
      <td class="num" data-label="Разходи (авто)">${ovCell(m, "ovPur", man, purA, "Разходите от Покупки (авто) — напиши число за ръчна корекция; празно = автоматичното")}</td>
      <td class="num" data-label="Заплати (авто)">${ovCell(m, "ovSal", man, salA, "Заплатите от Месечния отчет (авто) — напиши число за ръчна корекция; празно = автоматичното")}</td>
      <td class="num" data-label="Осигуровки">${osigAuto ? ovCell(m, "ovOsig", man, osigAuto, "Осигуровките от Ведомостта (авто) — напиши число за ръчна корекция; празно = автоматичното") : inp(m, "osig", man.osig, "Няма ведомост за месеца — въведи осигуровките на ръка, €")}</td>
      <td class="num" data-label="Кредити">${inp(m, "credits", man.credits !== undefined ? man.credits : (hist ? hist.credits : ""), "Вноски по кредити за месеца, €")}</td>
      <td class="num" data-label="Други разходи">${inp(m, "other", man.other, "Други разходи за месеца (извън Покупките), €")}</td>
      <td class="num" data-label="ДДС ±">${ovCell(m, "ovVat", man, vatA, "ДДС резултатът (авто): положително = за внасяне (вади се), отрицателно = за възстановяване (добавя се). Напиши число за ръчна корекция; празно = автоматичното")}</td>
      <td class="num" data-label="РЕЗУЛТАТ" style="background:${result >= 0 ? "#f0fdf4" : "#fef2f2"}"><b style="color:${result >= 0 ? "#166534" : "#b91c1c"}">${eur(result)}</b></td>
      <td class="pum-nt" data-label="Бележки"><input type="text" class="pum-note" data-m="${m}" value="${escapeAttr(man.note || (hist && hist.note) || "")}" placeholder="бележка…" /></td>
    </tr>`;
  }).join("");

  v.innerHTML = `
    <div class="erp-toolbar">
      <span class="erp-count">📅 Месечни резултати — всичко в EUR без ДДС</span>
      <span class="spacer"></span>
      ${typeof puaChatMount === "function" ? '<button class="btn btn-small" id="pum-ai" title="Claude анализира приходите, разходите и резултата по месеци — и после може да си говориш с него (какво да има предвид, какво да игнорира)">🤖 AI анализ</button>' : ""}
      <button class="btn btn-small btn-primary" id="pum-save">💾 Запази ръчните</button>
      <span class="save-status" id="pum-status"></span>
    </div>
    <div id="pum-ai-out"></div>
    <div style="overflow:auto"><table class="report-table erp-table">
      <thead><tr>
        <th>Месец</th><th class="num" title="Издадени фактури без ДДС (+ДИ, −КИ, без проформи)">Фактури (авто)</th>
        <th class="num">005</th>
        <th class="num">ОБЩО продажби</th>
        <th class="num" title="Всички Покупки за месеца без ДДС (КИ с минус; стоковите разписки не са разход)">Разходи (авто)</th>
        <th class="num" title="„ОБЩО получено“ от Месечния отчет — банка+005+надник+извънреден+бонус+различни">Заплати (авто)</th>
        <th class="num" title="От Ведомостта; ако липсва — ръчно">Осигуровки</th>
        <th class="num">Кредити</th>
        <th class="num" title="Разходи извън Покупките — ръчно">Други разходи</th>
        <th class="num" title="ДДС продажби − ДДС покупки: за внасяне (−) или за възстановяване (+)">ДДС ±</th>
        <th class="num">Резултат</th>
        <th>Бележки</th>
      </tr></thead>
      <tbody>${rows}</tbody>
      <tfoot>${(() => {
        // ОБЩО под колоните (по Данко, 29.10.2026) — сборът на видимите месеци.
        const t = aiData.reduce((a, x) => {
          ["inv", "c005", "salesT", "pur", "sal", "osig", "credits", "other", "vatDue", "result"].forEach(k => { a[k] = (a[k] || 0) + (Number(x[k]) || 0); });
          return a;
        }, {});
        const td = (lbl, n, extra) => `<td class="num" data-label="${lbl}" style="font-weight:700;${extra || ""}">${eur(n)}</td>`;
        return `<tr style="border-top:2px solid #94a3b8;background:#f8fafc">
          <td class="pum-m" data-label=""><b>ОБЩО (${aiData.length} месеца)</b></td>
          ${td("Фактури", t.inv)}${td("005 / стокови", t.c005)}${td("ОБЩО продажби", t.salesT, "background:#e0f2fe")}${td("Разходи", t.pur)}${td("Заплати", t.sal)}${td("Осигуровки", t.osig)}${td("Кредити", t.credits)}${td("Други разходи", t.other)}${td("ДДС ±", t.vatDue)}
          <td class="num" data-label="РЕЗУЛТАТ" style="background:${t.result >= 0 ? "#dcfce7" : "#fee2e2"}"><b style="color:${t.result >= 0 ? "#166534" : "#b91c1c"};font-size:15px">${eur(t.result)}</b></td>
          <td data-label=""></td>
        </tr>`;
      })()}</tfoot>
    </table></div>
    <p class="hint"><b>Фактури, Разходи, Заплати и ДДС</b> се смятат сами: фактурите без ДДС (КИ с минус, без проформи); разходите = всички Покупки без ДДС; заплатите = „ОБЩО получено" от Месечния отчет; ДДС ± = ДДС продажби − ДДС покупки (червено − за внасяне, зелено + за възстановяване). <b>Осигуровки</b> идват от Ведомостта (🤖); без ведомост — ръчно поле. <b>005</b> идва от регистъра отдолу; <b>Кредити / Други разходи / Бележки</b> са ръчни. <b>Резултат = ОБЩО продажби − Разходи − Заплати − Осигуровки − Кредити − Други разходи ± ДДС.</b> Влизат само документите, въведени в Системата.</p>

    <h4 class="erp-group-head" style="margin-top:14px">🧾 Стокови / 005 — продажби без фактура</h4>
    <div class="erp-toolbar">
      <input type="date" id="p5-date" value="${new Date().toISOString().slice(0, 10)}" />
      <input type="text" id="p5-client" placeholder="Клиент" style="width:220px" />
      <input type="number" id="p5-amt" step="any" placeholder="Сума €" style="width:110px" />
      <label class="erp-inline"><input type="checkbox" id="p5-unpaid" /> неплатено</label>
      <button class="btn btn-small btn-primary" id="p5-add">+ Добави</button>
      <span class="spacer"></span>
      ${unpaidSum ? `<span class="erp-count" style="color:#b91c1c"><b>Неплатени: ${eur(unpaidSum)}</b></span>` : ""}
    </div>
    <table class="report-table erp-table" style="max-width:780px">
      <thead><tr><th>Дата</th><th>Клиент</th><th class="num">Сума</th><th>Неплатено</th><th></th></tr></thead>
      <tbody>${(c005Store.list || []).slice().sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))).map(r => `
        <tr style="${r.unpaid ? "background:#fef2f2" : ""}">
          <td data-label="Дата"><input type="date" class="p5-f" data-id="${r.id}" data-f="date" value="${escapeAttr(r.date || "")}" style="width:135px" title="Датата се записва веднага при промяна" /></td>
          <td data-label="Клиент"><input type="text" class="p5-f" data-id="${r.id}" data-f="client" value="${escapeAttr(r.client || "")}" style="width:100%;min-width:140px;font-weight:700" title="Клиентът се записва веднага при промяна" /></td>
          <td class="num" data-label="Сума €"><input type="number" step="any" class="p5-f" data-id="${r.id}" data-f="amount" value="${escapeAttr(String(r.amount != null ? r.amount : ""))}" style="width:100px;text-align:right;font-weight:700" title="Сумата се записва веднага при промяна и сборът на месеца се преизчислява" /></td>
          <td data-label="Плащане"><label class="erp-inline"><input type="checkbox" class="p5-up" data-id="${r.id}" ${r.unpaid ? "checked" : ""} /> ${r.unpaid ? `<b style="color:#b91c1c">не е платил</b>` : "платено"}</label></td>
          <td data-label=""><button class="btn btn-small btn-danger p5-del" data-id="${r.id}" title="Изтрива записа НАПЪЛНО — сумата ПАДА от месечния сбор">×</button></td>
        </tr>`).join("") || `<tr><td colspan="5" class="report-empty">Няма записи — добави първия отгоре.</td></tr>`}
      </tbody>
    </table>
    ${Object.entries(c005Store.deleted || {}).filter(([, s]) => Number(s)).length ? `
    <p style="margin:8px 0 2px"><b>🧹 Стари изчистени записи (влизат в сбора на месеца)</b> <span class="erp-muted" style="font-size:12px">— поправи сумата, ако вътре е влязла грешка; 0 я маха напълно</span></p>
    <div class="erp-toolbar" style="margin:0 0 6px;flex-wrap:wrap">${Object.entries(c005Store.deleted || {}).filter(([, s]) => Number(s)).sort((a, b) => b[0].localeCompare(a[0])).map(([m, s]) => `
      <label class="erp-inline">${escapeHtml(m)} <input type="number" step="any" class="p5-delfix" data-m="${escapeAttr(m)}" value="${escapeAttr(String(Math.round(Number(s) * 100) / 100))}" style="width:110px;text-align:right" /> €</label>`).join("")}</div>` : ""}
    <p class="hint">Сборът за месеца влиза АВТОМАТИЧНО в колоната „005" горе. Датата, клиентът и сумата се поправят НАПРАВО в реда — записва се веднага. „×" изтрива записа НАПЪЛНО (сумата пада от сбора). Отметката „неплатено" е за следене кой още дължи.</p>`;

  const collect = () => {
    v.querySelectorAll(".pum-in").forEach(i => {
      const m = i.dataset.m, k = i.dataset.k;
      manual[m] = manual[m] || {};
      if (k.startsWith("ov")) {
        // Корекция на авто-колона: празно поле = връщане на автото; 0 е ВАЛИДНА стойност.
        const raw = String(i.value).trim().replace(",", ".");
        if (raw === "") delete manual[m][k]; else manual[m][k] = Number(raw) || 0;
        return;
      }
      const val = Number(String(i.value).replace(",", ".")) || 0;
      if (val) manual[m][k] = val; else delete manual[m][k];
    });
    v.querySelectorAll(".pum-note").forEach(i => {
      const m = i.dataset.m, val = i.value.trim();
      manual[m] = manual[m] || {};
      if (val) manual[m].note = val; else delete manual[m].note;
    });
  };
  // 🤖 AI анализ на месечните резултати (Данко, 24.10.2026): числата отиват
  // при Claude през Edge функцията „assistant" — ключът не е в браузъра.
  const aiBtn = v.querySelector("#pum-ai");
  if (aiBtn) aiBtn.addEventListener("click", () => {
    const box = v.querySelector("#pum-ai-out");
    const txt = aiData.slice().reverse().map(x =>
      `${x.m}: продажби ${Math.round(x.salesT)} (фактури ${Math.round(x.inv)}, 005/стокови ${Math.round(x.c005)}); покупки ${Math.round(x.pur)}; заплати ${Math.round(x.sal)}; осигуровки ${Math.round(x.osig)}; кредити ${Math.round(x.credits)}; други ${Math.round(x.other)}; ДДС ${Math.round(x.vatDue)}; РЕЗУЛТАТ ${Math.round(x.result)}`).join("\n");
    const system = `Ти си финансовият директор-анализатор на „Данко Системс" (металообработваща фирма, Пловдив). Получаваш месечните резултати в EUR без ДДС: продажби (фактури + 005/стокови), покупки, заплати, осигуровки, кредити, други разходи, ДДС за внасяне и РЕЗУЛТАТ. Дай кратък, конкретен анализ НА БЪЛГАРСКИ (10-15 изречения, с булети):
1) Тенденцията на резултата — расте/пада и ЗАЩО (кои пера мърдат); 2) Губещите месеци — кое ги е потопило; 3) Съотношенията: (заплати+осигуровки)/продажби и покупки/продажби — движение и норма; 4) Аномалии и скокове; 5) 2-3 практични препоръки. Пиши стегнато, с числата от данните. Последният месец може да е незавършен — отбележи го, не го тълкувай като срив.
После отговаряй на уточненията на Данко: каже ли нещо да се има предвид или да се игнорира — преработи анализа според това.`;
    puaChatMount(box, system, txt);
  });
  v.querySelector("#pum-save").addEventListener("click", async () => {
    const st = v.querySelector("#pum-status"); st.textContent = "Записва…";
    collect();
    const ok = await pulseMonthlySave(manual);
    st.textContent = ok ? "✓ Записано" : "";
    if (ok) setTimeout(() => pulseMonthly(v), 600);
  });
  // Enter в поле = запази направо.
  v.querySelectorAll(".pum-in, .pum-note").forEach(i => i.addEventListener("keydown", e => { if (e.key === "Enter") v.querySelector("#pum-save").click(); }));

  // 🧾 Регистърът Стокови/005.
  v.querySelector("#p5-add").addEventListener("click", async () => {
    const date = v.querySelector("#p5-date").value;
    const client = v.querySelector("#p5-client").value.trim();
    const amount = Number(String(v.querySelector("#p5-amt").value).replace(",", ".")) || 0;
    if (!client || !amount) { alert("Попълни клиент и сума."); return; }
    if (!date) { alert("Избери дата."); return; }
    c005Store.list.push({ id: String(Date.now()), date, client, amount, unpaid: v.querySelector("#p5-unpaid").checked });
    if (await pulseC005Save(c005Store)) pulseMonthly(v);
  });
  v.querySelectorAll(".p5-up").forEach(c => c.addEventListener("change", async () => {
    const r = c005Store.list.find(x => String(x.id) === c.dataset.id);
    if (r) { r.unpaid = c.checked; await pulseC005Save(c005Store); pulseMonthly(v); }
  }));
  // Поправка НА МЯСТО (Данко, 26.10.2026): дата/клиент/сума се записват при
  // промяна и сборът на месеца се преизчислява веднага.
  v.querySelectorAll(".p5-f").forEach(inp => inp.addEventListener("change", async () => {
    const r = c005Store.list.find(x => String(x.id) === inp.dataset.id);
    if (!r) return;
    const f = inp.dataset.f;
    r[f] = f === "amount" ? (Number(inp.value) || 0) : inp.value.trim();
    if (await pulseC005Save(c005Store)) pulseMonthly(v);
  }));
  // Старите „изчистени" суми (навремето ✕ ги местеше тук) — вече се коригират.
  v.querySelectorAll(".p5-delfix").forEach(inp => inp.addEventListener("change", async () => {
    const m = inp.dataset.m;
    const val = Number(inp.value) || 0;
    if (val) c005Store.deleted[m] = val; else delete c005Store.deleted[m];
    if (await pulseC005Save(c005Store)) pulseMonthly(v);
  }));
  v.querySelectorAll(".p5-del").forEach(b => b.addEventListener("click", async () => {
    const i = c005Store.list.findIndex(x => String(x.id) === b.dataset.id);
    if (i < 0) return;
    const r = c005Store.list[i];
    // Данко, 26.10.2026: ✕ вече трие НАПЪЛНО — грешен запис пада и от сбора.
    if (!confirm(`🗑 Изтривам записа „${r.client} — ${(Number(r.amount) || 0).toFixed(2)} €" НАПЪЛНО.\nСумата ПАДА от месечния сбор 005. Продължавам?`)) return;
    c005Store.list.splice(i, 1);
    if (await pulseC005Save(c005Store)) pulseMonthly(v);
  }));
}

/* ---------- 🤖 AI анализи — трите анализа на едно място ----------
   (Данко, 06.11.2026) Под-табове: „📦 Анализ поръчки" (заявките по клиенти,
   pulseClients), „🧾 Анализ продажби" (фактурите — inva* от erp-pu-analysis)
   и „🛒 Анализ покупки" (разходите — pua*). Продажбите и покупките ползват
   СЪЩИТЕ функции като диалозите в Фактуриране/Покупки, но излизат на цял
   екран в таба: таблиците веднага, AI коментарът — с бутон. */
let PULSE_AI_SUB = "orders";
async function pulseAI(v) {
  v.innerHTML = `
    <div class="pr-row" style="margin-bottom:8px;flex-wrap:wrap">
      <button class="btn btn-small ${PULSE_AI_SUB === "orders" ? "btn-primary" : ""}" id="puai-o">📦 Анализ поръчки</button>
      <button class="btn btn-small ${PULSE_AI_SUB === "sales" ? "btn-primary" : ""}" id="puai-s">🧾 Анализ продажби</button>
      <button class="btn btn-small ${PULSE_AI_SUB === "purch" ? "btn-primary" : ""}" id="puai-p">🛒 Анализ покупки</button>
    </div><div id="puai-body"></div>`;
  v.querySelector("#puai-o").addEventListener("click", () => { PULSE_AI_SUB = "orders"; pulseAI(v); });
  v.querySelector("#puai-s").addEventListener("click", () => { PULSE_AI_SUB = "sales"; pulseAI(v); });
  v.querySelector("#puai-p").addEventListener("click", () => { PULSE_AI_SUB = "purch"; pulseAI(v); });
  const body = v.querySelector("#puai-body");
  if (PULSE_AI_SUB === "sales") await pulseAIInline(body, "inva");
  else if (PULSE_AI_SUB === "purch") await pulseAIInline(body, "pua");
  else await pulseClients(body);
}

/* Продажби/Покупки на цял екран: същите build/render/AI функции като
   диалозите, с избор на период От/До месец. По подразбиране — последните
   12 месеца. Таблиците се строят веднага; Claude коментира при натискане. */
async function pulseAIInline(v, kind) {
  const isPu = kind === "pua";
  if ((isPu && typeof puaBuild !== "function") || (!isPu && typeof invaBuild !== "function")) {
    v.innerHTML = `<p class="report-empty">Модулът на анализа не е зареден — презареди (F5).</p>`;
    return;
  }
  v.innerHTML = `<p class="erp-loading">Чета документите…</p>`;
  try {
    if (isPu) {
      if (typeof erpLoadPurchases === "function" && (typeof erpPurchases === "undefined" || !erpPurchases)) await erpLoadPurchases();
    } else {
      if (typeof erpLoadInvoices === "function" && (typeof erpInvoices === "undefined" || !erpInvoices)) await erpLoadInvoices();
      if (typeof erpInvLoadSeries === "function") await erpInvLoadSeries();
    }
  } catch (e) {
    v.innerHTML = `<div class="erp-error"><h3>Грешка при зареждане</h3><p>${escapeHtml(e.message || String(e))}</p></div>`;
    return;
  }
  const now = new Date();
  const toDef = now.toISOString().slice(0, 7);
  const fd = new Date(now.getFullYear(), now.getMonth() - 11, 1);   // последните 12 месеца
  const fromDef = `${fd.getFullYear()}-${String(fd.getMonth() + 1).padStart(2, "0")}`;
  v.innerHTML = `
    <div class="erp-toolbar">
      <span class="erp-count">${isPu ? "🛒 Покупките (разходите) за периода" : "🧾 Продажбите (издадените фактури) за периода"}</span>
      <label class="erp-inline">От <input type="month" id="puai-from" value="${fromDef}" /></label>
      <label class="erp-inline">До <input type="month" id="puai-to" value="${toDef}" /></label>
      <span class="spacer"></span>
      <button class="btn btn-small btn-primary" id="puai-ai" title="Claude коментира числата — и после отговаря на въпроси и уточнения">🤖 AI анализ</button>
    </div>
    <div id="puai-out"></div>`;
  let lastD = null;
  const run = () => {
    const from = v.querySelector("#puai-from").value || fromDef;
    const to = v.querySelector("#puai-to").value || toDef;
    const d = (isPu ? puaBuild : invaBuild)(from, to);
    lastD = d;
    const out = v.querySelector("#puai-out");
    out.innerHTML = d.count
      ? (isPu ? puaRender : invaRender)(d)
      : `<p class="report-empty">Няма документи в периода ${escapeHtml(from)} – ${escapeHtml(to)}.</p>`;
  };
  v.querySelector("#puai-from").addEventListener("change", run);
  v.querySelector("#puai-to").addEventListener("change", run);
  v.querySelector("#puai-ai").addEventListener("click", () => {
    if (!lastD || !lastD.count) { alert("Няма документи в периода."); return; }
    const box = v.querySelector(isPu ? "#pua-ai" : "#inva-ai");
    if (box) (isPu ? puaAiComment : invaAiComment)(lastD, box);
  });
  run();
}

/* ---------- 📦 Анализ поръчки — заявките по клиенти ----------
   (Данко, 06.11.2026) За избран период: за всеки клиент — колко заявки и за
   колко пари, растат ли или намаляват (първа срещу втора половина на
   периода), какво поръчва най-често, с каква повтаряемост (среден брой дни
   между заявки) и СПИСЪК НА ВСИЧКИ заявки. Бутонът „🤖 AI анализ" праща
   същите данни (всички заявки, ред по ред) на Claude през Edge функцията
   „assistant" и Данко може да си говори с него върху тях. */
let PULSE_CLI_MONTHS = 12;
async function pulseClients(v) {
  v.innerHTML = `<p class="erp-loading">Чета заявките…</p>`;
  const num = x => (typeof erpToNum === "function") ? erpToNum(x) : (Number(x) || 0);
  const toEur = (n, cur) => cur === "BGN" ? n / 1.95583 : n;
  const lineNet = arr => (arr || []).reduce((a, l) => a + num(l.qty) * num(l.unitPrice), 0);
  const eur = n => (Number(n) || 0).toLocaleString("bg-BG", { maximumFractionDigits: 0 }) + " €";
  const dmy = s => String(s || "").split("-").reverse().join(".");

  let orders = [];
  try {
    const { data, error } = await erpSelectAll("customer_orders", "data");
    if (error) throw error;
    orders = (data || []).map(r => r.data || {});
  } catch (e) {
    v.innerHTML = `<div class="erp-error"><h3>Грешка при зареждане</h3><p>${escapeHtml(e.message || String(e))}</p></div>`;
    return;
  }

  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);
  const since = PULSE_CLI_MONTHS
    ? new Date(Date.UTC(today.getFullYear(), today.getMonth() - PULSE_CLI_MONTHS, today.getDate(), 12)).toISOString().slice(0, 10)   // UTC обед — местната полунощ даваше предния ден
    : "";
  // Датата на заявката; без дата — срокът. Съвсем без дата не влиза в периода.
  const dOf = o => String(o.date || o.deadline || "");
  const inPeriod = orders.filter(o => { const d = dOf(o); return d && (!since || d >= since) && d <= todayIso; });

  // Групиране по клиент + сметки.
  const byClient = new Map();
  inPeriod.forEach(o => {
    const c = (o.clientName || "— без клиент —").trim() || "— без клиент —";
    if (!byClient.has(c)) byClient.set(c, []);
    byClient.get(c).push(o);
  });
  const periodStart = since || inPeriod.map(dOf).sort()[0] || todayIso;
  const midTime = (new Date(periodStart).getTime() + new Date(todayIso).getTime()) / 2;
  const valOf = o => toEur(lineNet(o.lines), o.currency || "EUR");

  const clients = [...byClient.entries()].map(([name, list]) => {
    list.sort((a, b) => dOf(a).localeCompare(dOf(b)));
    const total = list.reduce((s, o) => s + valOf(o), 0);
    // Тенденция: стойността в първата срещу втората половина на периода.
    let v1 = 0, v2 = 0, n1 = 0, n2 = 0;
    list.forEach(o => { const t = new Date(dOf(o)).getTime(); if (t < midTime) { v1 += valOf(o); n1++; } else { v2 += valOf(o); n2++; } });
    // От 2 заявки нагоре — една заявка не е тенденция.
    const trend = (list.length < 2 || (v1 < 1 && v2 < 1)) ? "—"
      : v2 > v1 * 1.15 ? "↑ расте"
      : v2 < v1 * 0.85 ? "↓ намалява" : "→ равно";
    // Повтаряемост: среден брой дни между поредните заявки.
    let rhythm = 0;
    if (list.length >= 2) {
      const ds = list.map(o => new Date(dOf(o)).getTime());
      rhythm = Math.round((ds[ds.length - 1] - ds[0]) / (ds.length - 1) / 864e5);
    }
    // Колко дни от последната заявка (за риска „отдавна не е поръчвал").
    const lastGap = Math.round((today.getTime() - new Date(dOf(list[list.length - 1])).getTime()) / 864e5);
    // Най-често поръчваните изделия: в колко заявки участват + общо бройки.
    const prod = new Map();
    list.forEach(o => {
      const seen = new Set();
      (o.lines || []).forEach(l => {
        const k = String(l.code || l.name || "?").trim() || "?";
        const p = prod.get(k) || { code: k, name: String(l.name || "").trim(), orders: 0, qty: 0 };
        p.qty += num(l.qty);
        if (!seen.has(k)) { p.orders++; seen.add(k); }
        if (!p.name && l.name) p.name = String(l.name).trim();
        prod.set(k, p);
      });
    });
    const top = [...prod.values()].sort((a, b) => b.orders - a.orders || b.qty - a.qty).slice(0, 3);
    return { name, list, total, trend, v1, v2, n1, n2, rhythm, lastGap, top, prod };
  }).sort((a, b) => b.total - a.total);

  const periodLabel = PULSE_CLI_MONTHS ? `последните ${PULSE_CLI_MONTHS} месеца` : "цялата история";
  const rows = clients.map(c => `
    <tr>
      <td class="pum-m" data-label=""><b>${escapeHtml(c.name)}</b></td>
      <td class="num" data-label="Заявки"><b>${c.list.length}</b></td>
      <td class="num" data-label="Стойност"><b>${eur(c.total)}</b></td>
      <td data-label="Тенденция" title="Първа половина на периода: ${escapeAttr(eur(c.v1))} (${c.n1} заявки) · втора: ${escapeAttr(eur(c.v2))} (${c.n2} заявки)">${c.trend === "↑ расте" ? `<b style="color:#166534">${c.trend}</b>` : c.trend === "↓ намалява" ? `<b style="color:#b91c1c">${c.trend}</b>` : c.trend}</td>
      <td data-label="Ритъм" title="Среден брой дни между заявките; в скоби — преди колко дни беше последната">${c.rhythm ? `~${c.rhythm} дни` : "еднократно"} <span class="erp-muted">(посл. преди ${c.lastGap} дни)</span></td>
      <td class="pum-nt" data-label="Най-често поръчва">${c.top.map(p => `${escapeHtml(p.code)}${p.name && p.name !== p.code ? " " + escapeHtml(p.name.slice(0, 28)) : ""} <span class="erp-muted">(${p.orders} заявки, ${Math.round(p.qty)} бр)</span>`).join("<br>") || "—"}</td>
      <td class="pum-nt" data-label="Всички заявки">
        <details><summary style="cursor:pointer" class="erp-muted">покажи ${c.list.length} заявки</summary>
          ${c.list.slice().reverse().map(o => `<div style="padding:3px 0;border-bottom:1px dashed #e2e8f0;font-size:12.5px">
            <b>${dmy(dOf(o))}</b> · № ${escapeHtml(o.ourNo || "—")} · ${escapeHtml(o.status || "нова")} · <b>${eur(valOf(o))}</b><br>
            <span class="erp-muted">${(o.lines || []).map(l => `${escapeHtml(String(l.code || l.name || "?"))}×${num(l.qty)}`).join(", ")}</span>
          </div>`).join("")}
        </details>
      </td>
    </tr>`).join("");

  v.innerHTML = `
    <div class="erp-toolbar">
      <span class="erp-count">👥 ${clients.length} клиенти · ${inPeriod.length} заявки за ${periodLabel}</span>
      <label class="erp-inline">Период <select id="puc-period">${[[3, "3 месеца"], [6, "6 месеца"], [12, "12 месеца"], [24, "24 месеца"], [0, "всичко"]].map(([m, l]) => `<option value="${m}" ${m === PULSE_CLI_MONTHS ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <span class="spacer"></span>
      ${typeof puaChatMount === "function" ? '<button class="btn btn-small btn-primary" id="puc-ai" title="Claude разглежда всеки клиент и всичките му заявки за периода: ръст/спад, какво поръчва, ритъм, рискове — и после отговаря на въпроси">🤖 AI анализ</button>' : ""}
    </div>
    <div id="puc-ai-out"></div>
    <table class="report-table erp-table">
      <thead><tr><th>Клиент</th><th class="num">Заявки</th><th class="num">Стойност</th><th title="Стойността във втората половина на периода срещу първата">Тенденция</th><th title="Среден брой дни между заявките">Ритъм</th><th>Най-често поръчва</th><th>Всички заявки</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="7" class="report-empty">Няма заявки за периода.</td></tr>`}</tbody>
    </table>
    <p class="hint">Стойностите са без ДДС, в EUR. <b>Тенденция</b> сравнява парите във втората половина на периода с първата (±15% = „равно"). <b>Ритъм</b> е средният брой дни между заявките на клиента. „Всички заявки" разгъва пълния списък — най-новите отгоре. AI анализът получава всяка заявка ред по ред.</p>`;

  v.querySelector("#puc-period").addEventListener("change", e => { PULSE_CLI_MONTHS = Number(e.target.value) || 0; pulseClients(v); });

  const aiBtn = v.querySelector("#puc-ai");
  if (aiBtn) aiBtn.addEventListener("click", () => {
    const box = v.querySelector("#puc-ai-out");
    // Данните за Claude: всеки клиент с числата + ВСИЧКИ заявки ред по ред.
    let withNames = true;
    const build = (maxPerClient) => clients.map(c => {
      const legend = withNames
        ? "\nПродукти: " + [...c.prod.values()].filter(p => p.name && p.name !== p.code).slice(0, 30).map(p => `${p.code}=${p.name.slice(0, 40)}`).join("; ")
        : "";
      let lines = c.list.map(o => `${dOf(o)} №${o.ourNo || "?"} [${o.status || "нова"}] ${Math.round(valOf(o))}€: ${(o.lines || []).map(l => `${String(l.code || l.name || "?")}×${num(l.qty)}`).join(", ")}`);
      let cut = "";
      if (maxPerClient && lines.length > maxPerClient) { cut = `\n(и още ${lines.length - maxPerClient} по-стари заявки — извън извадката)`; lines = lines.slice(-maxPerClient); }
      return `=== ${c.name} — ${c.list.length} заявки, ${Math.round(c.total)} €, тенденция ${c.trend} (1-ва половина ${Math.round(c.v1)} € / 2-ра ${Math.round(c.v2)} €), ритъм ${c.rhythm ? "~" + c.rhythm + " дни" : "еднократно"}, последна преди ${c.lastGap} дни${legend}\n${lines.join("\n")}${cut}`;
    }).join("\n\n");
    let txt = build(0);
    if (txt.length > 90000) { withNames = false; txt = build(0); }
    if (txt.length > 90000) txt = build(60);
    const system = `Ти си търговският анализатор на „Данко Системс" (металообработваща фирма, Пловдив). Получаваш заявките от клиенти за период (${periodLabel}), групирани по клиент, с ВСИЧКИ заявки ред по ред (дата, номер, статус, стойност в EUR без ДДС, изделия код×брой). Дай анализ НА БЪЛГАРСКИ, по клиент (почни от най-големите):
1) Тенденцията му — расте/пада/стабилен и КАКВО точно се променя (стойност, честота, асортимент);
2) Какво поръчва най-често и има ли ясен ритъм на поръчване; съответства ли последната заявка на ритъма или клиентът „замлъква" (риск от отлив — отбележи го ЯСНО);
3) Опиши заявките му за периода — кратко, хронологично, с номерата и забележителното (големи, необичайни, повтарящи се);
4) Накрая: общи изводи и 2-3 практични препоръки (кого да събудим, на кого да предложим рамкова заявка, къде расте потенциал).
Пиши стегнато, с числата от данните. Последният месец може да е непълен — не го тълкувай като срив. После отговаряй на уточненията на Данко: каже ли нещо да се има предвид или игнорира — преработи анализа.`;
    puaChatMount(box, system, txt, 8000);
  });
}

/* ---------- 👣 Активност — кой какво е свършил ----------
   Чете дневника (activity-log.js: ред на потребител на ден) и показва
   обобщение по дни: служител, кога, какви действия (по модули). */
let PULSE_ACT_EMP = "", PULSE_ACT_DAYS = 7;
async function pulseActivity(v) {
  v.innerHTML = `<p class="erp-loading">Зареждане на дневника…</p>`;
  let rows = [];
  try {
    const { data } = await sb.from("app_config").select("id,data").like("id", "act_%");
    rows = data || [];
  } catch (e) {
    v.innerHTML = `<div class="erp-error"><h3>Грешка при зареждане</h3><p>${escapeHtml(e.message || String(e))}</p></div>`;
    return;
  }
  const since = new Date(Date.now() - (PULSE_ACT_DAYS - 1) * 864e5).toISOString().slice(0, 10);
  const recs = rows.map(r => r.data || {})
    .filter(d => d.day && d.day >= since && (d.list || []).length)
    .filter(d => !PULSE_ACT_EMP || d.email === PULSE_ACT_EMP)
    .sort((a, b) => String(b.day).localeCompare(String(a.day)) || String(a.email).localeCompare(String(b.email)));
  const emails = [...new Set(rows.map(r => (r.data || {}).email).filter(Boolean))].sort();
  const dmy = s => String(s || "").split("-").reverse().join(".");

  const rowHtml = recs.map(d => {
    const counts = {};
    (d.list || []).forEach(e => { const l = actLabel(e) + (e.op === "delete" ? " (изтриване)" : ""); counts[l] = (counts[l] || 0) + 1; });
    const summary = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([l, n]) => `${escapeHtml(l)} ×${n}`).join(" · ");
    const first = (d.list[0] || {}).t || "", last = (d.list[d.list.length - 1] || {}).t || "";
    const detail = (d.list || []).slice(-400).map(e => `<tr><td data-label="Час">${escapeHtml(e.t || "")}</td><td data-label="Модул">${escapeHtml(actLabel(e))}</td><td data-label="Действие">${escapeHtml(e.op === "delete" ? "изтриване" : "запис")}</td><td class="erp-muted" data-label="Обект">${escapeHtml(e.id || "")}</td></tr>`).join("");
    return `<tr>
      <td data-label="Ден"><b>${dmy(d.day)}</b></td>
      <td data-label="Служител"><b>${escapeHtml(actName(d.email))}</b></td>
      <td data-label="От–до">${first ? `${escapeHtml(first.slice(0, 5))}–${escapeHtml(last.slice(0, 5))}` : "—"}</td>
      <td class="num" data-label="Действия">${(d.list || []).length}</td>
      <td class="pum-nt" data-label="Какво (по модули)">${summary || "—"}
        <details style="margin-top:4px"><summary style="cursor:pointer" class="erp-muted">подробно</summary>
        <table class="report-table erp-table" style="margin-top:4px;max-width:720px"><thead><tr><th>Час</th><th>Модул</th><th>Действие</th><th>Обект</th></tr></thead><tbody>${detail}</tbody></table></details>
      </td></tr>`;
  }).join("");

  v.innerHTML = `
    <div class="erp-toolbar">
      <span class="erp-count">👣 Кой какво е свършил</span>
      <label class="erp-inline">Служител <select id="pa-emp"><option value="">— всички —</option>${emails.map(e => `<option value="${escapeAttr(e)}" ${e === PULSE_ACT_EMP ? "selected" : ""}>${escapeHtml(actName(e))}</option>`).join("")}</select></label>
      <label class="erp-inline">Период <select id="pa-days">${[7, 14, 30].map(n => `<option value="${n}" ${n === PULSE_ACT_DAYS ? "selected" : ""}>последните ${n} дни</option>`).join("")}</select></label>
    </div>
    <table class="report-table erp-table">
      <thead><tr><th>Ден</th><th>Служител</th><th>От–до</th><th class="num">Действия</th><th>Какво (по модули)</th></tr></thead>
      <tbody>${rowHtml || `<tr><td colspan="5" class="report-empty">Няма записана активност за периода. Дневникът тръгна на 04.10.2026 — записва от тук нататък, всичко преди това не е събирано.</td></tr>`}</tbody>
    </table>
    <p class="hint">Дневникът отбелязва ЗАПИСИТЕ в Системата (създаване/промяна/изтриване) по модул — не всяко разглеждане. Пази се по ден и служител; гледането тук не се брои за действие.</p>`;

  v.querySelector("#pa-emp").addEventListener("change", e => { PULSE_ACT_EMP = e.target.value; pulseActivity(v); });
  v.querySelector("#pa-days").addEventListener("change", e => { PULSE_ACT_DAYS = Number(e.target.value) || 7; pulseActivity(v); });
}
