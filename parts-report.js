/* Данко Системс — „⚙ МЕХАНИЗМИ“: честите детайли на механизмите
   (Данко, 14-15.12.2026). Справката отговаря на въпроса
   „КАКВО ТРЯБВА ДА СЕ ПУСНЕ“ за всеки вид:
     • ТРЯБВАТ: оставащите бройки по незавършените заявки — и директните
       редове, и през РАЗГЪНАТИТЕ рецепти на поръчаните изделия;
     • НАЛИЧНИ: Склад детайли (v_product_stock през ERP.prodStock);
     • В ПРОИЗВОДСТВО: пуснатите поточни серии за детайла — оставащото на
       ПОСЛЕДНАТА операция (толкова ще станат готови);
     • ДА СЕ ПУСНЕ = трябват − налични − в производство (под нула = 0).
   Живее на две места:
     • таб „⚙ Механизми“ на основната страница (между Склад детайли и
       Продукти) — 4-те вида наведнъж + „Поръчани механизми (по заявки)“;
     • панел „⚙ Механизми“ в Цех ПРЕСИ и Цех ЛАЗЕРИ — за админите и за
       цеховите акаунти (presi/laseri@danko.local), С ОТЧИТАНЕ: бутонът
       „✅ Отчети“ записва направеното в СЪЩАТА задача от Цеховете
       (logProduction — склад, дневник, следваща операция). */

const PARTS_KINDS = [
  // onlyOrdered: в секцията излизат САМО видовете с поръчка (Данко, 15.12.2026)
  { key: "prozorec", label: "🪟 Прозорец", rx: /^прозорец/i, onlyOrdered: true },
  // В каталога има „Планка ЗА колело“, „Планка С колело“ и голо „Планка колело“
  // (Данко, 16.12.2026 — №376 бе с „Планка с колело 85 мм“ и не излизаше).
  { key: "planka", label: "🛞 Планка за колело", rx: /^планка\s*(?:за|с)?\s*колело/i, onlyOrdered: true },
  { key: "vinkelit", label: "📐 Винкел Италия", rx: /^винкел\s*италия/i },
  // Само най-честият винкел — код 100461 (Данко, 15.12.2026).
  { key: "vinkelpot", label: "📐 Винкел потапящ", code: "100461" },
  // Трите 45-градусови механизма (Данко, 17.12.2026).
  { key: "meh45", label: "⚙ Механизъм 45 градуса", codes: ["101100", "101102", "101104"] },
  { key: "edinichka", label: "🔩 Единичка", code: "100493" },
  { key: "dvoika", label: "🔩 Двойка", code: "100475" },
  { key: "troika", label: "🔩 Тройка", code: "100652" },
  { key: "nozh", label: "🔪 Нож", code: "100524" },
  // Трите спирачки (Данко, 15.12.2026) — админите и Преси (Лазерите не).
  { key: "spirachkait", label: "🛑 Спирачка Италия", code: "100640" },
  { key: "spirachka92", label: "🛑 Спирачка Италия-92", code: "102748" },
  { key: "spirachkablg", label: "🛑 Спирачка BLG 96.5", code: "102468" },
];
/* Продуктът от вида ли е? По код (точно) или по име (регулярният израз). */
function partsKindMatch(kind, p) {
  if (!p) return false;
  if (Array.isArray(kind.codes)) return kind.codes.includes(String(p.code || "").trim());
  if (kind.code) return String(p.code || "").trim() === kind.code;
  return kind.rx.test(String(p.name || "").trim());
}

/* ЕДНО теглене на поточните задачи за ВСИЧКИТЕ видове (Данко, 17.12.2026):
   влизането в ⚙ Механизми смяташе 8-те вида и теглеше задачите от базата
   по веднъж НА ВИД — затова беше бавно. Сега задачите се теглят веднъж и
   кешът живее 60 сек (колкото едно отваряне на екрана); чисти се веднага
   след „✅ Отчети“, за да излязат новите числа. */
let PARTS_TASKS = null, PARTS_TASKS_AT = 0;
async function partsFlowTasks() {
  if (PARTS_TASKS && Date.now() - PARTS_TASKS_AT < 60000) return PARTS_TASKS;
  const { data } = await erpSelectAll("tasks", "id,data,done", "data->source->>flow", "true");
  PARTS_TASKS = data || [];
  PARTS_TASKS_AT = Date.now();
  return PARTS_TASKS;
}

/* Сметката — връща редове за всички продукти от вида. */
async function erpPartsCompute(kind) {
  if (typeof erpLoadCustomerOrders === "function" && (typeof erpCOList === "undefined" || !erpCOList)) {
    try { await erpLoadCustomerOrders(); } catch (e) {}
  }
  try { if (typeof erpEnsureLoaded === "function") await erpEnsureLoaded(); } catch (e) {}
  if (typeof ERP === "undefined" || !ERP.prodById) return [];
  const isKind = pid => partsKindMatch(kind, ERP.prodById[pid]);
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
  const by = {};   // pid → Map(orderId → { no, client, qty, via:Set(изделия) })
  const addNeed = (pid, qty, o, via) => {
    need[pid] = (need[pid] || 0) + qty;
    const m = by[pid] || (by[pid] = new Map());
    const k = String(o.id);
    const cur = m.get(k) || { no: o.ourNo || "", client: o.clientName || "", qty: 0, via: new Set() };
    cur.qty += qty;
    if (via) cur.via.add(via);   // В КОЕ ИЗДЕЛИЕ влиза (Данко, 17.12.2026)
    m.set(k, cur);
  };
  current.forEach(o => (o.lines || []).forEach(l => {
    const lv = left(l);
    if (lv <= 0) return;
    const pid0 = l.productId || pidByCode(String(l.code || "").trim());
    if (!pid0) return;
    if (isKind(pid0)) addNeed(pid0, lv, o);
    // Името на поръчаното ИЗДЕЛИЕ — за „влиза в …" на детайлите от рецептата му.
    const viaName = String(((ERP.prodById || {})[pid0] || {}).name || l.name || l.code || "").trim();
    (function walk(pid, mult, anc, depth) {
      if (depth > 6) return;
      ((ERP.linesByProduct || {})[pid] || []).forEach(ln => {
        const cid = ln.child_product_id;
        if (!cid || anc.has(cid)) return;
        const per = (Number(ln.quantity) || 1) * mult;
        if (isKind(cid)) addNeed(cid, lv * per, o, viaName);
        walk(cid, per, new Set([...anc, cid]), depth + 1);
      });
    })(pid0, 1, new Set([pid0]), 0);
  }));

  // 2) В ПРОИЗВОДСТВО: поточните серии за вида — оставащото на последната операция.
  //    ПРАВИЛО (Данко, 16.12.2026): групира се по ПАРТИДА, не по операция!
  //    Ключът на серията е "pid¦операция¦зая:ID" — всяка операция (Щанцоване,
  //    Фрезенк, Огъване, Боя…) носи РАЗЛИЧЕН ключ за СЪЩАТА партида. Броенето
  //    по пълния ключ броеше партидата по веднъж на операция (50 407 вместо
  //    14 580 за Винкел Италия). Затова: партида = pid + частта „¦зая:…" /
  //    „¦склад:…" от ключа; в нея се гледа само ПОСЛЕДНАТА операция — колкото
  //    остава там, толкова ще станат готови. Архивните серии („¦арх:") не са
  //    в производство и не се броят. Важи за ВСИЧКИ видове в Механизмите.
  const inProd = {};
  try {
    const data = await partsFlowTasks();
    const bySeries = {};
    (data || []).forEach(r => {
      const d = r.data || {}, src = d.source || {};
      if (src.kind !== "series" || src.pid == null || !isKind(src.pid)) return;
      const sk = String(src.seriesKey || "");
      if (sk.includes("¦арх:")) return;
      const batch = (sk.match(/¦(?:зая|склад):[^¦]*/) || [])[0];
      const k = String(src.pid) + (batch || "¦" + (sk || "?"));
      const step = Number(src.step) || 0;
      const cur = bySeries[k];
      if (!cur || step > cur.step) {
        bySeries[k] = { step, pid: src.pid, rem: r.done ? 0 : Math.max(0, (Number(d.qty) || 0) - (Number(d.produced) || 0)) };
      }
    });
    Object.values(bySeries).forEach(s => { inProd[s.pid] = (inProd[s.pid] || 0) + s.rem; });
  } catch (e) {}

  // 3) Редовете: всички продукти от вида.
  const rows = (ERP.products || []).filter(p => partsKindMatch(kind, p)).map(p => {
    const n = Math.round((need[p.id] || 0) * 100) / 100;
    const have = Math.max(0, Number((ERP.prodStock && ERP.prodStock[p.id] != null) ? ERP.prodStock[p.id] : p.stock) || 0);
    const prod = Math.round(inProd[p.id] || 0);
    const toLaunch = Math.max(0, Math.ceil(n - have - prod));
    const orders = by[p.id]
      ? [...by[p.id].values()].map(x => ({ ...x, qty: Math.round(x.qty * 100) / 100, via: [...(x.via || [])] }))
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

/* Разбивката „по кои заявки и за кой клиент“ под числото ТРЯБВАТ.
   След клиента — В КОИ ИЗДЕЛИЯ влиза детайлът (от рецептите на поръчаното),
   компактно в сиво (Данко, 17.12.2026). Директно поръчан ред няма добавка. */
function erpPartsOrdersHtml(r) {
  if (!r.orders || !r.orders.length) return "";
  const line = x => `№${escapeHtml(String(x.no || "?"))} · ${escapeHtml(x.client || "—")} — ${erpNum(x.qty)} бр.${x.via && x.via.length ? ` <span class="parts-via" title="В кои изделия от заявката влиза този детайл (по рецептите)">⤷ ${escapeHtml(x.via.join(", "))}</span>` : ""}`;
  return `<div class="parts-orders">${r.orders.map(line).join("<br>")}</div>`;
}

function erpPartsTableHtml(rows, opts) {
  const rep = !!(opts && opts.report);
  if (!rows.length) return `<p class="report-empty">Няма такива видове в каталога.</p>`;
  const repCell = r => {
    const can = partsOpenTasksFor(r.pid, r.code).length > 0;
    return can
      ? `<button type="button" class="btn btn-small btn-primary parts-rep" data-pid="${escapeAttr(String(r.pid))}" data-code="${escapeAttr(r.code)}" title="Записва направеното в задачата от Цеховете — склад, дневник и следващата операция се движат както при обикновен отчет">✅ Отчети</button>`
      : `<span class="erp-muted" title="В твоя цех няма пусната задача за този детайл — пуска се от Планирането">—</span>`;
  };
  // Симетрия (Данко, 16.12.2026): всички секции ползват ЕДНИ И СЪЩИ ширини
  // на колоните (colgroup + table-layout: fixed), за да стоят подредени
  // една под друга, а не всяка таблица да си разпъва колоните различно.
  const cols = rep
    ? `<colgroup><col style="width:7%"><col style="width:15%"><col style="width:9%"><col><col style="width:11%"><col style="width:10%"><col style="width:12%"><col style="width:8%"></colgroup>`
    : `<colgroup><col style="width:7%"><col style="width:16%"><col style="width:10%"><col><col style="width:12%"><col style="width:10%"><col style="width:13%"></colgroup>`;
  return `<div class="pay-scroll"><table class="report-table erp-table parts-table${opts && opts.compact ? " corep-table" : ""}">
    ${cols}
    <thead><tr><th>Код</th><th>Вид</th><th class="num">Трябват (заявки)</th><th>По заявки (клиент)</th><th class="num">Налични (Склад детайли)</th><th class="num">В производство</th><th>Да се пусне</th>${rep ? "<th>Отчет</th>" : ""}</tr></thead>
    <tbody>${rows.map(r => `<tr${r.toLaunch > 0 ? ` style="background:#fef2f2"` : ""}>
      <td data-label="Код"><b>${escapeHtml(r.code)}</b></td>
      <td data-label="Вид"><span class="dp-code" data-code="${escapeAttr(r.code)}" data-pid="${escapeAttr(r.pid)}" title="Посочи за чертежа">${escapeHtml(r.name)}</span></td>
      <td class="num" data-label="Трябват">${r.need ? `<b>${erpNum(r.need)}</b>` : "—"}</td>
      <td data-label="По заявки">${erpPartsOrdersHtml(r) || `<span class="erp-muted">—</span>`}</td>
      <td class="num" data-label="Налични">${erpNum(r.have)}</td>
      <td class="num" data-label="В производство">${r.prod ? erpNum(r.prod) : "—"}</td>
      <td data-label="Да се пусне">${erpPartsLaunchCell(r)}</td>
      ${rep ? `<td data-label="Отчет">${repCell(r)}</td>` : ""}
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

/* Една секция (вид) — заглавие със сбора + таблицата на активните редове. */
async function erpPartsSectionHtml(kind, opts) {
  const rows = await erpPartsCompute(kind);
  // onlyOrdered (Прозорец, Планка): само видовете, за които ИМА поръчка.
  const act = kind.onlyOrdered ? rows.filter(r => r.need > 0) : erpPartsActive(rows);
  const list = (opts && opts.showAll) ? rows : act;
  return `<section class="parts-sec">
    <div class="tasks-parts-head"><b>${kind.label}</b> · ${erpPartsTotals(rows)}
      ${!(opts && opts.showAll) && rows.length > list.length ? `<span class="erp-muted" style="font-size:12.5px">(скрити ${rows.length - list.length} вида ${kind.onlyOrdered ? "без поръчка" : "без движение"})</span>` : ""}
    </div>
    ${list.length ? erpPartsTableHtml(list, opts) : `<p class="erp-muted" style="margin:4px 0 10px">няма движение — нито заявки, нито наличност</p>`}
  </section>`;
}

/* Екранът „⚙ Механизми“: 4-те вида наведнъж + „Поръчани механизми
   (по заявки)“. Беше таб на основната страница; от 16.12.2026 се отваря
   от „Заявки от клиенти“ (бутонът до „🔁 Повтарящи се продукти“), затова
   носи onBack → „← Назад“ връща в Заявките. */
async function erpMechTab(showAll, onBack) {
  const v = erpView();
  const backBtn = typeof onBack === "function" ? `<button class="btn btn-small" id="mech-back">← Назад</button>` : "";
  v.innerHTML = `<div class="erp-toolbar">${backBtn}<span class="erp-count">⚙ Механизми</span></div>
    <p class="erp-muted" style="margin:10px 0">Смятам: заявки → рецепти → склад → производство…</p>`;
  const secs = [];
  // compact: стегнатата визия като „🔁 Повтарящи се продукти" (Данко,
  // 16.12.2026) — само тук; цеховите панели (Преси/Лазери) са непипнати.
  for (const k of PARTS_KINDS) secs.push(await erpPartsSectionHtml(k, { showAll, compact: true }));
  v.innerHTML = `
    <div class="erp-toolbar">
      ${backBtn}
      <span class="erp-count">⚙ Механизми — какво да се пуска</span>
      <button class="btn btn-small" id="mech-orders" title="Всички механизми от текущите заявки: модел, клиент, оставаща бройка — с обобщение по модели">📋 Поръчани механизми (по заявки)</button>
      <span class="spacer"></span>
      <label class="erp-inline"><input type="checkbox" id="parts-all" ${showAll ? "checked" : ""} /> покажи всички видове</label>
    </div>
    <p class="hint" style="margin:4px 0 8px">ТРЯБВАТ = оставащото по незавършените заявки (директни редове + през рецептите на поръчаните изделия). ДА СЕ ПУСНЕ = трябват − налични в Склад детайли − вече пуснато в Цеховете (оставащото на последната операция).</p>
    ${secs.join("")}`;
  const bk = v.querySelector("#mech-back");
  if (bk) bk.addEventListener("click", () => onBack());
  const mo = v.querySelector("#mech-orders");
  if (mo && typeof erpCOMechView === "function") mo.addEventListener("click", () => erpCOMechView(v, () => erpMechTab(showAll, onBack)));
  const all = v.querySelector("#parts-all");
  if (all) all.addEventListener("change", () => erpMechTab(all.checked, onBack));
}

/* ---------- Панелът „⚙ Механизми“ в Цех ПРЕСИ и Цех ЛАЗЕРИ ---------- */
/* Показва/крие бутона според цеха — вика се от renderTasks. */
function tasksPartsRefresh() {
  const host = document.getElementById("tasks-parts-btns");
  if (!host) return;
  const ws = (typeof currentWorkshop === "function" && currentWorkshop()) || "";
  const adm = !(typeof amWorker === "function" && amWorker());
  // Цехов акаунт с ЕДИН цех влиза направо (без екрана-избор) и WS_PICKED
  // остава false — за него „избрано“ е винаги вярно.
  const picked = (typeof WS_PICKED === "undefined") || WS_PICKED || !adm;
  // Цеховите акаунти на ПРЕСИ и ЛАЗЕРИ също виждат справката.
  const acc = (typeof MY_ACCESS !== "undefined" && MY_ACCESS) || null;
  const em = ((acc && acc.email) || "").toLowerCase();
  const mechWs = x => /^(преси|лазери)$/i.test(String(x || "").trim());
  const mechWorker = !adm && !!acc && (em === "presi@danko.local" || em === "laseri@danko.local" ||
    mechWs(acc.workshop) || (acc.workshops || []).some(mechWs));
  const show = (adm || mechWorker) && picked && /преси|лазер/i.test(String(ws));
  host.hidden = !show;
  if (!show) {
    const p = document.getElementById("tasks-parts-panel");
    if (p && !p.hidden) { p.hidden = true; p.innerHTML = ""; }
  }
}

/* Отворените задачи за детайла в ЕКРАННИЯ цех (Преси или Лазери). */
function partsOpenTasksFor(pid, code) {
  const sel = (typeof currentWorkshop === "function" && currentWorkshop()) || "";
  const mine = sel === "__mine" && typeof myWorkshops === "function" ? myWorkshops() : null;
  return (typeof TASKS !== "undefined" ? TASKS : [])
    .filter(t => taskIsOpen(t)
      && !(t.source && t.source.kind === "extra")
      && ((t.source && t.source.pid != null && String(t.source.pid) === String(pid))
        || (code && String(t.code || "").trim() === String(code)))
      && (mine ? mine.includes(t.workshop) : wsInScope(t.workshop, sel)))
    .sort((a, b) => String(a.due || "9999").localeCompare(String(b.due || "9999")));
}

async function tasksMechToggle() {
  const p = document.getElementById("tasks-parts-panel");
  if (!p) return;
  if (!p.hidden) { p.hidden = true; p.innerHTML = ""; return; }
  p.hidden = false;
  await tasksMechFill(p);
}

async function tasksMechFill(p) {
  p.innerHTML = `<p class="erp-muted" style="margin:8px 0">⚙ Механизми: смятам какво да се пуска…</p>`;
  // В Цех ЛАЗЕРИ се виждат само двата винкела (Данко, 15.12.2026);
  // в Преси (и навсякъде другаде) — всички видове.
  const ws = (typeof currentWorkshop === "function" && currentWorkshop()) || "";
  const kinds = /лазер/i.test(String(ws))
    ? PARTS_KINDS.filter(k => k.key === "vinkelit" || k.key === "vinkelpot")
    : PARTS_KINDS;
  const secs = [];
  for (const k of kinds) secs.push(await erpPartsSectionHtml(k, { report: true }));
  p.innerHTML = `
    <div class="tasks-parts-head">
      <b>⚙ Механизми — какво да се пуска</b>
      <span class="spacer"></span>
      <button type="button" class="btn btn-small" id="parts-hide">✕ Скрий</button>
    </div>${secs.join("")}`;
  const hb = p.querySelector("#parts-hide");
  if (hb) hb.addEventListener("click", () => { p.hidden = true; p.innerHTML = ""; });
  p.querySelectorAll(".parts-rep").forEach(b =>
    b.addEventListener("click", () => tasksPartsReport(b.dataset.pid, b.dataset.code)));
}

/* „✅ Отчети“: записва направеното в ЗАДАЧАТА от Цеховете — същата верига
   като обикновения отчет (logProduction: гейт, склад, дневник, следваща
   операция). При няколко задачи за детайла се избира в коя (по подразбиране
   най-ранният срок). */
function tasksPartsReport(pid, code) {
  const list = partsOpenTasksFor(pid, code);
  if (!list.length) { alert("Няма пусната задача за този детайл в този цех — пуска се от Планирането."); return; }
  const left = t => Math.max(0, (Number(t.qty) || 0) - (Number(t.produced) || 0));
  const nosOf = t => (typeof taskOrderNos === "function" ? taskOrderNos(t) : []).filter(Boolean).map(n => "№" + n).join(", ");
  const optTxt = t => `${nosOf(t) || "без №"} · ${t.operation || "операция"} · остават ${erpNum(left(t))} бр.${t.client ? " · " + t.client : ""}`;
  const p0 = ERP && ERP.prodById && ERP.prodById[pid];
  const { wrap, close } = erpDialog(`
    <h3>✅ Отчитане — ${escapeHtml((p0 && p0.name) || code || "")}</h3>
    ${list.length > 1 ? `<label class="tv2-rep-lbl" for="parts-rep-task">В коя задача?</label>
      <select id="parts-rep-task" style="width:100%;font-size:16px">${list.map((t, i) => `<option value="${escapeAttr(String(t.id))}" ${i ? "" : "selected"}>${escapeHtml(optTxt(t))}</option>`).join("")}</select>`
      : `<p class="erp-muted" style="margin:6px 0">${escapeHtml(optTxt(list[0]))}</p>`}
    <label class="tv2-rep-lbl" for="parts-rep-qty">Колко броя са направени?</label>
    <input type="number" id="parts-rep-qty" value="${left(list[0]) || ""}" min="1" step="1" inputmode="numeric" autocomplete="off" style="font-size:28px;font-weight:900;width:100%" />
    <div class="erp-dialog-actions">
      <button type="button" class="btn btn-primary tv2-big" id="parts-rep-save">✅ ЗАПИШИ</button>
      <span class="spacer"></span>
      <button type="button" class="btn" id="parts-rep-cancel">Отказ</button>
    </div>`);
  wrap.querySelector("#parts-rep-cancel").addEventListener("click", close);
  const inp = wrap.querySelector("#parts-rep-qty");
  const sel = wrap.querySelector("#parts-rep-task");
  if (sel) sel.addEventListener("change", () => {
    const t = list.find(x => String(x.id) === sel.value);
    if (t) inp.value = left(t) || "";
  });
  setTimeout(() => { try { inp.focus(); inp.select(); } catch (e) {} }, 50);
  wrap.querySelector("#parts-rep-save").addEventListener("click", async () => {
    const t = sel ? list.find(x => String(x.id) === sel.value) : list[0];
    const qty = Number(inp.value);
    if (!t) return;
    if (!(qty > 0)) { alert("Напиши колко броя са направени."); return; }
    const b = wrap.querySelector("#parts-rep-save");
    b.disabled = true; b.textContent = "записвам…";
    const before = Number(t.produced) || 0;
    const opts = (typeof amWorker === "function" && amWorker())
      ? undefined
      : (t.assignee ? { worker: t.assignee } : undefined);
    try { await logProduction(t, qty, { origin: "Механизми — панел в цеха" }, opts); }
    catch (e) { alert("Грешка при отчитане: " + (e.message || e)); }
    if ((Number(t.produced) || 0) > before) {
      close();
      PARTS_TASKS = null;   // кешът пада — панелът да смята с новите числа
      const p = document.getElementById("tasks-parts-panel");
      if (p && !p.hidden) tasksMechFill(p).catch(() => {});   // панелът с новите числа
    } else { b.disabled = false; b.textContent = "✅ ЗАПИШИ"; }
  });
}

/* Закачане на статичния бутон (index.html). */
(function partsWireTasks() {
  const b = document.getElementById("tasks-mech");
  if (b && !b._pw) { b._pw = true; b.addEventListener("click", () => tasksMechToggle()); }
})();
