/* Данко Системс — „🗓 Производствен план" (Данко, 16.12.2026).
   ЖИВА КАНБАН ДЪСКА по клиентски заявки, на цял екран, САМО ЗА ЧЕТЕНЕ:
   нищо не се влачи и не се поддържа ръчно — картите се нареждат сами
   по живите данни и на всяко отваряне са актуални.

   Колоните (пътят на една заявка, отляво надясно):
     📥 Непуснати → 🏭 В производство → ✅ Готово → 🚚 За експедиция
   • Непусната: заявка без „Пусни в производство";
   • В производство: пусната, с ОТВОРЕНИ поточни задачи по цеховете;
   • Готово: пусната и без нито една отворена задача (изработено/от склад);
   • За експедиция: има ред в „🚚 План за седмицата" за ТАЗИ или БЪДЕЩА
     седмица (по orderId; само четене — планът не се пипа оттук).
   Карта: №, клиент, 📍 дестинация (град/държава от указателя), артикулите
   (до 4 + „още N"), срокът с цвят (🔴 просрочен / 🟠 до 7 дни) и
   прогрес-лента по ПОСЛЕДНИТЕ операции на пуснатите вериги.
   Втора подредба „📆 По седмици": колони Закъснели / Тази седмица /
   Следващата / По-късно / Без срок — натоварването напред. */

let PP_MODE = "kanban";     // kanban | weeks
let PP_Q = "";              // търсене: №, клиент, артикул
let PP_ONLY_LATE = false;
let PP_CARDS = null;        // сметнатите карти (кеш до „Опресни"/ново отваряне)

function ppEsc(s) { return (typeof escapeHtml === "function" ? escapeHtml(String(s == null ? "" : s)) : String(s == null ? "" : s)); }
function ppDMY(s) { return (typeof erpDMY === "function" ? erpDMY(s) : String(s || "")); }
function ppNum(n) { return (typeof erpNum === "function" ? erpNum(n) : String(n)); }
function ppMonday(d) {
  const x = new Date(d); x.setHours(12, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
}

/* ---------- Данните ---------- */
async function ppCompute() {
  if (typeof erpLoadCustomerOrders === "function" && (typeof erpCOList === "undefined" || !erpCOList)) {
    try { await erpLoadCustomerOrders(); } catch (e) {}
  }
  const doneish = o => (typeof erpCODoneish === "function") ? erpCODoneish(o) : String((o && o.status) || "") === "завършена";
  const current = ((typeof erpCOList !== "undefined" && erpCOList) || []).filter(o => !doneish(o));

  // Паралелно: задачите (поточните), указателят (дестинация), планът за седмицата.
  const [tasks, partners, planIds] = await Promise.all([
    (async () => { try { return await erpCOProgTasks(); } catch (e) { return []; } })(),
    (async () => {
      try {
        const { data } = await erpSelectAll("partners", "id,name,city,country", "kind", "customer");
        const by = {};
        (data || []).forEach(p => {
          const dest = [p.city, p.country].filter(Boolean).join(", ");
          if (!dest) return;
          if (p.id != null) by["#" + p.id] = dest;
          by[String(p.name || "").trim().toLowerCase()] = dest;
        });
        return by;
      } catch (e) { return {}; }
    })(),
    (async () => {
      try {
        const { data } = await sb.from("app_config").select("data").eq("id", "loading_plan").maybeSingle();
        const items = (data && data.data && Array.isArray(data.data.items)) ? data.data.items : [];
        const from = ppMonday(new Date());
        const ids = new Set();
        items.forEach(x => { if (x && x.orderId && String(x.week || "") >= from) ids.add(String(x.orderId)); });
        return ids;
      } catch (e) { return new Set(); }
    })(),
  ]);

  // Поточните серии по заявки: отворено ли е нещо + прогрес по последните операции.
  // bySeries: seriesKey → { lastStep, lastMade, lastQty, lastDone, anyOpen, shares: Map(orderId → qty) }
  const bySeries = {};
  (tasks || []).forEach(r => {
    const d = r.data || {}, src = d.source || {};
    if (src.kind !== "series" || !Array.isArray(src.orders) || !src.orders.length) return;
    const k = String(src.seriesKey || ((src.pid != null ? src.pid : src.code) + "¦?"));
    const s = bySeries[k] = bySeries[k] || { lastStep: -1, lastMade: 0, lastQty: 0, anyOpen: false, shares: new Map() };
    const step = Number(src.step) || 0;
    const qty = Number(d.qty) || 0, made = Number(d.produced) || 0;
    if (!r.done && made < qty) s.anyOpen = true;
    if (step > s.lastStep) { s.lastStep = step; s.lastMade = made; s.lastQty = qty; }
    src.orders.forEach(o2 => {
      const q = Number(o2 && o2.qty) || 0;
      if (q > 0) { const sid = String(o2.id); if (q > (s.shares.get(sid) || 0)) s.shares.set(sid, q); }
    });
  });
  const byOrder = {};   // orderId → { open, tot, made }
  Object.values(bySeries).forEach(s => {
    s.shares.forEach((share, sid) => {
      const g = byOrder[sid] = byOrder[sid] || { open: false, tot: 0, made: 0 };
      if (s.anyOpen) g.open = true;
      g.tot += share;
      g.made += Math.min(Math.max(0, s.lastMade), share);
    });
  });

  const today = new Date().toISOString().slice(0, 10);
  const in7 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const left = l => { const q = Number(l.qty) || 0; return Math.max(0, q - Math.min(Math.max(0, Number(l.delivered) || 0), q)); };
  return current.map(o => {
    const sid = String(o.id);
    const pr = byOrder[sid];
    const launched = !!(o.production && o.production.at);
    let col;
    if (planIds.has(sid)) col = "ship";
    else if (!launched) col = "new";
    else if (pr && pr.open) col = "prod";
    else col = "ready";
    const dl = String(o.deadline || "");
    const late = !!dl && dl < today && col !== "ship";
    const soon = !!dl && !late && dl <= in7;
    const dest = (o.clientId != null && partners["#" + o.clientId])
      || partners[String(o.clientName || "").trim().toLowerCase()] || "";
    const lines = (o.lines || []).map(l => ({
      code: String(l.code || "").trim(), name: String(l.name || "").trim(),
      qty: Number(l.qty) || 0, left: left(l),
    }));
    const pct = pr && pr.tot > 0 ? Math.min(100, Math.round(100 * pr.made / pr.tot)) : (col === "ready" || col === "ship" ? 100 : 0);
    return { id: o.id, no: String(o.ourNo || "—"), client: o.clientName || "—", dest,
      deadline: dl, late, soon, col, lines, pct,
      made: pr ? pr.made : 0, tot: pr ? pr.tot : 0,
      text: (o.ourNo + " " + (o.clientName || "") + " " + lines.map(l => l.code + " " + l.name).join(" ")).toLowerCase() };
  });
}

/* ---------- Рисуване ---------- */
function ppCardHtml(c) {
  const cls = c.late ? " pp-late" : (c.soon ? " pp-soon" : "");
  const shown = c.lines.slice(0, 4);
  const more = c.lines.length - shown.length;
  return `<div class="pp-card${cls}">
    <div class="pp-top"><span class="pp-no">№${ppEsc(c.no)}</span>
      <span class="pp-due${c.late ? " pp-due-late" : (c.soon ? " pp-due-soon" : "")}">${c.late ? "🔴 " : (c.soon ? "🟠 " : "")}${ppDMY(c.deadline) || "без срок"}</span></div>
    <div class="pp-client">${ppEsc(c.client)}</div>
    ${c.dest ? `<div class="pp-dest">📍 ${ppEsc(c.dest)}</div>` : ""}
    <div class="pp-lines">${shown.map(l => `<div class="pp-line"><span>${l.code ? `<b>${ppEsc(l.code)}</b> · ` : ""}${ppEsc(l.name || "—")}</span><span class="pp-qty">${ppNum(l.left)}${l.left !== l.qty ? ` <small>от ${ppNum(l.qty)}</small>` : ""} бр.</span></div>`).join("")}
      ${more > 0 ? `<div class="pp-more">+ още ${more} ${more === 1 ? "артикул" : "артикула"}</div>` : ""}</div>
    ${c.tot > 0 ? `<div class="pp-prog" title="Готово по последните операции на пуснатите вериги"><i style="width:${c.pct}%"></i></div>
    <div class="pp-prog-t">готово ${ppNum(Math.round(c.made))} от ${ppNum(Math.round(c.tot))} бр. (${c.pct}%)</div>` : ""}
    <div class="pp-actions"><button type="button" class="btn btn-small pp-open" data-oid="${ppEsc(String(c.id))}">Отвори →</button></div>
  </div>`;
}

function ppColsFor(cards) {
  if (PP_MODE === "weeks") {
    const today = new Date().toISOString().slice(0, 10);
    const w0 = ppMonday(new Date());
    const w1 = ppMonday(new Date(Date.now() + 7 * 86400000));
    const buck = c => {
      const d = String(c.deadline || "");
      if (!d) return "none";
      if (d < today) return "late";
      const wd = ppMonday(new Date(d + "T12:00:00"));
      if (wd === w0) return "w0";
      if (wd === w1) return "w1";
      return "later";
    };
    const defs = [["late", "🔴 Закъснели"], ["w0", "📆 Тази седмица"], ["w1", "➡ Следващата"], ["later", "📅 По-късно"], ["none", "⬜ Без срок"]];
    return defs.map(([k, label]) => ({ key: k, label, items: cards.filter(c => buck(c) === k) }))
      .filter(col => col.items.length || col.key === "w0" || col.key === "w1");
  }
  const defs = [
    ["new", "📥 Непуснати"],
    ["prod", "🏭 В производство"],
    ["ready", "✅ Готово"],
    ["ship", "🚚 За експедиция"],
  ];
  return defs.map(([k, label]) => ({ key: k, label, items: cards.filter(c => c.col === k) }));
}

function ppRender() {
  const v = document.getElementById("prodplan-view");
  if (!v || !PP_CARDS) return;
  const q = PP_Q.trim().toLowerCase();
  let cards = PP_CARDS.filter(c => (!q || c.text.includes(q)) && (!PP_ONLY_LATE || c.late));
  // Подредбата в колоната: първо закъснелите, после по срок.
  cards = cards.slice().sort((a, b) => (b.late - a.late) || String(a.deadline || "9999").localeCompare(String(b.deadline || "9999")) || a.no.localeCompare(b.no, "bg", { numeric: true }));
  const cols = ppColsFor(cards);
  const lateN = PP_CARDS.filter(c => c.late).length;
  v.innerHTML = `
    <div class="erp-toolbar pp-bar">
      <button type="button" class="btn btn-small${PP_MODE === "kanban" ? " btn-primary" : ""}" id="pp-mode-k">🧱 По състояние</button>
      <button type="button" class="btn btn-small${PP_MODE === "weeks" ? " btn-primary" : ""}" id="pp-mode-w">📆 По седмици</button>
      <input type="search" id="pp-q" placeholder="търси №, клиент, артикул…" value="${ppEsc(PP_Q)}" />
      <label class="pp-late-f"><input type="checkbox" id="pp-late" ${PP_ONLY_LATE ? "checked" : ""}/> само закъснелите${lateN ? ` (${lateN})` : ""}</label>
      <span class="spacer"></span>
      <span class="erp-count"><b>${cards.length}</b> заявки</span>
      <button type="button" class="btn btn-small" id="pp-refresh" title="Прочита наново заявките, задачите и плана">🔄 Опресни</button>
    </div>
    <div class="pp-board pp-cols-${cols.length}">${cols.map(col => `
      <div class="pp-col">
        <div class="pp-col-h">${col.label} <span class="pp-col-n">${col.items.length}</span></div>
        ${col.items.map(ppCardHtml).join("") || `<div class="pp-empty">— няма —</div>`}
      </div>`).join("")}</div>`;
  v.querySelector("#pp-mode-k").addEventListener("click", () => { PP_MODE = "kanban"; ppRender(); });
  v.querySelector("#pp-mode-w").addEventListener("click", () => { PP_MODE = "weeks"; ppRender(); });
  const qi = v.querySelector("#pp-q");
  qi.addEventListener("input", () => { PP_Q = qi.value; ppRender(); const q2 = document.getElementById("pp-q"); q2.focus(); q2.setSelectionRange(q2.value.length, q2.value.length); });
  v.querySelector("#pp-late").addEventListener("change", e => { PP_ONLY_LATE = e.target.checked; ppRender(); });
  v.querySelector("#pp-refresh").addEventListener("click", () => ppOpen(true));
  v.querySelectorAll(".pp-open").forEach(b => b.addEventListener("click", () => {
    ppClose();
    if (typeof erpOpenCO === "function") erpOpenCO(b.dataset.oid);
  }));
}

/* ---------- Отваряне/затваряне ---------- */
async function ppOpen(force) {
  const m = document.getElementById("prodplan-modal");
  if (!m) return;
  m.hidden = false;
  if (!PP_CARDS || force) {
    const v = document.getElementById("prodplan-view");
    if (v) v.innerHTML = `<p class="erp-muted" style="margin:14px 4px">🗓 Събирам заявките, задачите и плана…</p>`;
    try { PP_CARDS = await ppCompute(); }
    catch (e) { if (v) v.innerHTML = `<p class="erp-error">Планът не се зареди: ${ppEsc(e.message || e)}</p>`; return; }
  }
  ppRender();
}
function ppClose() { const m = document.getElementById("prodplan-modal"); if (m) m.hidden = true; }

function ppInit() {
  const btn = document.getElementById("btn-prodplan");
  if (btn && !btn._ppWired) { btn._ppWired = true; btn.addEventListener("click", () => ppOpen(true)); }
  const cl = document.getElementById("prodplan-close");
  if (cl && !cl._ppWired) { cl._ppWired = true; cl.addEventListener("click", ppClose); }
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ppInit);
else ppInit();
