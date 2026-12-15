/* Данко Системс — „🪟 Прозорец“ и „🛞 Планка за колело“ (Данко, 14.12.2026).
   Двата най-чести вида детайли в механизмите, с много вариации. Справката
   отговаря на въпроса „КАКВО ТРЯБВА ДА СЕ ПУСНЕ“:
     • ТРЯБВАТ: оставащите бройки по незавършените заявки — и директните
       редове, и през РАЗГЪНАТИТЕ рецепти на поръчаните изделия;
     • НАЛИЧНИ: Склад детайли (v_product_stock през ERP.prodStock);
     • В ПРОИЗВОДСТВО: пуснатите поточни серии за детайла — оставащото на
       ПОСЛЕДНАТА операция (толкова ще станат готови);
     • ДА СЕ ПУСНЕ = трябват − налични − в производство (под нула = 0).
   Отваря се от „Заявки от клиенти“ (до ⚙ Механизми) В ЕКРАНА с „← Назад“,
   и от Цех ПРЕСИ — панел в екрана, до ПЪЛНЕЖ (за админи и за акаунта
   на Пресите, presi@danko.local). */

const PARTS_KINDS = [
  { key: "prozorec", label: "🪟 Прозорец", rx: /^прозорец/i },
  { key: "planka", label: "🛞 Планка за колело", rx: /^планка\s*за\s*колело/i },
];

/* Сметката — връща редове за всички продукти от вида. */
async function erpPartsCompute(kind) {
  if (typeof erpLoadCustomerOrders === "function" && (typeof erpCOList === "undefined" || !erpCOList)) {
    try { await erpLoadCustomerOrders(); } catch (e) {}
  }
  try { if (typeof erpEnsureLoaded === "function") await erpEnsureLoaded(); } catch (e) {}
  if (typeof ERP === "undefined" || !ERP.prodById) return [];
  const rx = kind.rx;
  const isKind = pid => { const p = ERP.prodById[pid]; return !!(p && rx.test(String(p.name || "").trim())); };
  const toNum = v => (typeof erpToNum === "function" ? erpToNum(v) : Number(v)) || 0;
  const left = l => { const q = toNum(l.qty); return Math.max(0, q - Math.min(Math.max(0, Number(l.delivered) || 0), q)); };
  const pidByCode = code => {
    if (!code || !Array.isArray(ERP.products)) return null;
    const hits = ERP.products.filter(p => String(p.code || "").trim() === String(code));
    return hits.length === 1 ? hits[0].id : null;
  };
  const doneish = o => (typeof erpCODoneish === "function") ? erpCODoneish(o) : String((o && o.status) || "") === "завършена";
  const current = ((typeof erpCOList !== "undefined" && erpCOList) || []).filter(o => !doneish(o));

  // 1) ТРЯБВАТ: директните редове + разгънатите рецепти на поръчаното.
  //    Пази се и РАЗБИВКА по заявки: за всеки детайл — кои заявки (№, клиент)
  //    го искат и по колко, за да се вижда ЗА КОГО се пуска.
  const need = {};
  const by = {};   // pid → Map(orderId → { no, client, qty })
  const addNeed = (pid, qty, o) => {
    need[pid] = (need[pid] || 0) + qty;
    const m = by[pid] || (by[pid] = new Map());
    const k = String(o.id);
    const cur = m.get(k) || { no: o.ourNo || "", client: o.clientName || "", qty: 0 };
    cur.qty += qty;
    m.set(k, cur);
  };
  current.forEach(o => (o.lines || []).forEach(l => {
    const lv = left(l);
    if (lv <= 0) return;
    const pid0 = l.productId || pidByCode(String(l.code || "").trim());
    if (!pid0) return;
    if (isKind(pid0)) addNeed(pid0, lv, o);
    (function walk(pid, mult, anc, depth) {
      if (depth > 6) return;
      ((ERP.linesByProduct || {})[pid] || []).forEach(ln => {
        const cid = ln.child_product_id;
        if (!cid || anc.has(cid)) return;
        const per = (Number(ln.quantity) || 1) * mult;
        if (isKind(cid)) addNeed(cid, lv * per, o);
        walk(cid, per, new Set([...anc, cid]), depth + 1);
      });
    })(pid0, 1, new Set([pid0]), 0);
  }));

  // 2) В ПРОИЗВОДСТВО: поточните серии за вида — оставащото на последната операция.
  const inProd = {};
  try {
    const { data } = await erpSelectAll("tasks", "id,data,done", "data->source->>flow", "true");
    const bySeries = {};
    (data || []).forEach(r => {
      const d = r.data || {}, src = d.source || {};
      if (src.kind !== "series" || src.pid == null || !isKind(src.pid)) return;
      const k = String(src.seriesKey || (src.pid + "¦?"));
      const step = Number(src.step) || 0;
      const cur = bySeries[k];
      if (!cur || step > cur.step) {
        bySeries[k] = { step, pid: src.pid, rem: r.done ? 0 : Math.max(0, (Number(d.qty) || 0) - (Number(d.produced) || 0)) };
      }
    });
    Object.values(bySeries).forEach(s => { inProd[s.pid] = (inProd[s.pid] || 0) + s.rem; });
  } catch (e) {}

  // 3) Редовете: всички продукти от вида.
  const rows = (ERP.products || []).filter(p => rx.test(String(p.name || "").trim())).map(p => {
    const n = Math.round((need[p.id] || 0) * 100) / 100;
    const have = Math.max(0, Number((ERP.prodStock && ERP.prodStock[p.id] != null) ? ERP.prodStock[p.id] : p.stock) || 0);
    const prod = Math.round(inProd[p.id] || 0);
    const toLaunch = Math.max(0, Math.ceil(n - have - prod));
    const orders = by[p.id]
      ? [...by[p.id].values()].map(x => ({ ...x, qty: Math.round(x.qty * 100) / 100 }))
          .sort((a, b) => b.qty - a.qty)
      : [];
    return { pid: p.id, code: String(p.code || ""), name: String(p.name || ""), need: n, have, prod, toLaunch, orders };
  });
  rows.sort((a, b) => b.toLaunch - a.toLaunch || b.need - a.need
    || String(a.name).localeCompare(String(b.name), "bg", { numeric: true }));
  return rows;
}

function erpPartsLaunchCell(r) {
  if (r.toLaunch > 0) return `<b style="color:#b91c1c">🔴 пусни ${erpNum(r.toLaunch)} бр.</b>`;
  if (r.need > 0) return `<span style="color:#15803d;font-weight:700">✅ покрито</span>`;
  return `<span class="erp-muted">—</span>`;
}

/* Разбивката „по кои заявки и за кой клиент“ под числото ТРЯБВАТ. */
function erpPartsOrdersHtml(r) {
  if (!r.orders || !r.orders.length) return "";
  const line = x => `№${escapeHtml(String(x.no || "?"))} · ${escapeHtml(x.client || "—")} — ${erpNum(x.qty)} бр.`;
  return `<div class="parts-orders">${r.orders.map(line).join("<br>")}</div>`;
}

function erpPartsTableHtml(rows) {
  if (!rows.length) return `<p class="report-empty">Няма такива видове в каталога.</p>`;
  return `<div class="pay-scroll"><table class="report-table erp-table">
    <thead><tr><th>Код</th><th>Вид</th><th class="num">Трябват (заявки)</th><th>По заявки (клиент)</th><th class="num">Налични (Склад детайли)</th><th class="num">В производство</th><th>Да се пусне</th></tr></thead>
    <tbody>${rows.map(r => `<tr${r.toLaunch > 0 ? ` style="background:#fef2f2"` : ""}>
      <td data-label="Код"><b>${escapeHtml(r.code)}</b></td>
      <td data-label="Вид">${escapeHtml(r.name)}</td>
      <td class="num" data-label="Трябват">${r.need ? `<b>${erpNum(r.need)}</b>` : "—"}</td>
      <td data-label="По заявки">${erpPartsOrdersHtml(r) || `<span class="erp-muted">—</span>`}</td>
      <td class="num" data-label="Налични">${erpNum(r.have)}</td>
      <td class="num" data-label="В производство">${r.prod ? erpNum(r.prod) : "—"}</td>
      <td data-label="Да се пусне">${erpPartsLaunchCell(r)}</td>
    </tr>`).join("")}</tbody>
  </table></div>`;
}

function erpPartsActive(rows) { return rows.filter(r => r.need > 0 || r.prod > 0 || r.toLaunch > 0 || r.have > 0); }
function erpPartsTotals(rows) {
  const toL = rows.reduce((s, r) => s + r.toLaunch, 0);
  const kinds = rows.filter(r => r.toLaunch > 0).length;
  return toL > 0
    ? `<b style="color:#b91c1c">за пускане: ${erpNum(toL)} бр. (${kinds} ${kinds === 1 ? "вид" : "вида"})</b>`
    : `<b style="color:#15803d">✅ всичко по заявките е покрито</b>`;
}

/* Изгледът в „Заявки от клиенти“ — в екрана, с „← Назад“. */
async function erpPartsView(v, onBack, kind, showAll) {
  v = v || erpView();
  v.innerHTML = `<div class="erp-toolbar"><button class="btn btn-small" id="parts-back">← Назад</button>
    <span class="erp-count">${kind.label} — какво да се пуска</span></div>
    <p class="erp-muted" style="margin:10px 0">Смятам: заявки → рецепти → склад → производство…</p>`;
  v.querySelector("#parts-back").addEventListener("click", () => (typeof onBack === "function" ? onBack() : erpRenderCustomerOrders()));
  const rows = await erpPartsCompute(kind);
  const act = erpPartsActive(rows);
  const list = showAll ? rows : act;
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="parts-back">← Назад</button>
      <span class="erp-count">${kind.label} — какво да се пуска · ${erpPartsTotals(rows)}</span>
      <span class="spacer"></span>
      <label class="erp-inline"><input type="checkbox" id="parts-all" ${showAll ? "checked" : ""} /> покажи всички видове (${rows.length})</label>
    </div>
    <p class="hint" style="margin:4px 0 8px">ТРЯБВАТ = оставащото по незавършените заявки (директни редове + през рецептите на поръчаните изделия). ДА СЕ ПУСНЕ = трябват − налични в Склад детайли − вече пуснато в Цеховете (оставащото на последната операция).</p>
    ${erpPartsTableHtml(list)}
    ${!showAll && rows.length > list.length ? `<p class="erp-muted" style="margin:6px 0 0">Скрити са ${rows.length - list.length} вида без движение (нито заявки, нито наличност).</p>` : ""}`;
  v.querySelector("#parts-back").addEventListener("click", () => (typeof onBack === "function" ? onBack() : erpRenderCustomerOrders()));
  const all = v.querySelector("#parts-all");
  if (all) all.addEventListener("change", () => erpPartsView(v, onBack, kind, all.checked));
}

/* ---------- Панелът в Цех ПРЕСИ (до ПЪЛНЕЖ) ---------- */
/* Показва/крие бутоните според цеха — вика се от renderTasks. */
function tasksPartsRefresh() {
  const host = document.getElementById("tasks-parts-btns");
  if (!host) return;
  const ws = (typeof currentWorkshop === "function" && currentWorkshop()) || "";
  const adm = !(typeof amWorker === "function" && amWorker());
  // Цехов акаунт с ЕДИН цех влиза направо (без екрана-избор) и WS_PICKED
  // остава false — за него „избрано“ е винаги вярно.
  const picked = (typeof WS_PICKED === "undefined") || WS_PICKED || !adm;
  // Цеховият акаунт на ПРЕСИ (presi@danko.local) също вижда справката.
  const acc = (typeof MY_ACCESS !== "undefined" && MY_ACCESS) || null;
  const em = ((acc && acc.email) || "").toLowerCase();
  const presiWorker = !adm && !!acc && (em === "presi@danko.local" ||
    acc.workshop === "Преси" || (acc.workshops || []).includes("Преси"));
  const show = (adm || presiWorker) && picked && /преси/i.test(String(ws));
  host.hidden = !show;
  if (!show) {
    const p = document.getElementById("tasks-parts-panel");
    if (p && !p.hidden) { p.hidden = true; p.innerHTML = ""; }
  }
}

async function tasksPartsToggle(kind) {
  const p = document.getElementById("tasks-parts-panel");
  if (!p) return;
  if (!p.hidden && p.dataset.kind === kind.key) { p.hidden = true; p.innerHTML = ""; return; }
  p.dataset.kind = kind.key;
  p.hidden = false;
  p.innerHTML = `<p class="erp-muted" style="margin:8px 0">${kind.label}: смятам какво да се пуска…</p>`;
  const rows = await erpPartsCompute(kind);
  const act = erpPartsActive(rows);
  p.innerHTML = `
    <div class="tasks-parts-head">
      <b>${kind.label}</b> · ${erpPartsTotals(rows)}
      <span class="spacer"></span>
      <button type="button" class="btn btn-small" id="parts-hide">✕ Скрий</button>
    </div>
    ${erpPartsTableHtml(act.length ? act : rows)}`;
  const hb = p.querySelector("#parts-hide");
  if (hb) hb.addEventListener("click", () => { p.hidden = true; p.innerHTML = ""; });
}

/* Закачане на статичните бутони (index.html). */
(function partsWireTasks() {
  const pairs = [["tasks-parts-prozorec", 0], ["tasks-parts-planka", 1]];
  pairs.forEach(([id, i]) => {
    const b = document.getElementById(id);
    if (b && !b._pw) { b._pw = true; b.addEventListener("click", () => tasksPartsToggle(PARTS_KINDS[i])); }
  });
})();
