/* Данко Системс — „🗓 ПЛАНИРАНЕ“ (Данко, 16.12.2026): ПРОБЕН РЕЖИМ.
   Отваря се от „Заявки от клиенти“ (бутонът до „⚙ Механизми“).
   „💾 Запамети – Тест“ помни подредбата в app_config "planning_draft"
   (Данко, 16.12.2026) — САМО запомня избора, нищо не тръгва към
   производство/цеховете. „🖨 Принтирай“ работи.
   Устройство: тясна колона с клиентите и заявките им в папки + ЧЕТИРИ
   седмици (с номера на седмицата отгоре); стрелките ◀ ▶ местят кой
   прозорец от седмици се вижда (Данко, 16.12.2026 — края на годината).
   Двоен клик на заявка в папката → квадратче в първата седмица с
   ВСИЧКИ продукти. Клик на квадратче го избира; клик в друга седмица
   го мести (работи и с влачене). ✕ на квадратчето го връща при
   клиента, а ✕ на ОТДЕЛЕН продукт го мести в СЛЕДВАЩАТА седмица —
   така една заявка може да се достави на части (Данко, 16.12.2026). */

let PLN_LINES = {};           // "orderId¦lineIdx" → седмица (0 = текущата, 1 = следващата…)
let PLN_SEL = null;           // избраното квадратче: "orderId¦week"
let PLN_START = 0;            // първата ПОКАЗАНА седмица (стрелките ◀ ▶ я местят)
const PLN_WEEKS = 4;          // по 4 седмици напред (Данко, 16.12.2026)
const PLN_OPEN = new Set();   // отворените клиентски папки
const PLN_PREVIEW = new Set(); // заявки с отворен преглед на продуктите
let PLN_LOADED = false;       // запазеният пробен план е прочетен веднъж
let PLN_SAVED_AT = null;      // кога е запазен за последно (ISO)
let PLN_SEQ = {};             // седмица → [orderId, …]: ръчната подредба в колоната

/* Ръчна подредба в колоната (Данко, 16.12.2026): влачиш квадратче върху
   друго в същата седмица → застава ПРЕД него. Пази се в PLN_SEQ и влиза
   в „Запамети – Тест“. */
function plnSeqPlace(id, week, beforeId) {
  id = String(id);
  Object.keys(PLN_SEQ).forEach(w => { PLN_SEQ[w] = PLN_SEQ[w].filter(x => x !== id); });
  const arr = PLN_SEQ[week] = PLN_SEQ[week] || [];
  const at = beforeId != null ? arr.indexOf(String(beforeId)) : -1;
  if (at >= 0) arr.splice(at, 0, id); else arr.push(id);
}
function plnSeqSort(entries, week) {
  const seq = PLN_SEQ[week] || [];
  return entries.slice().sort((a, b) => {
    const ia = seq.indexOf(String(a[0])), ib = seq.indexOf(String(b[0]));
    return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
  });
}

/* „💾 Запамети – Тест“ (Данко, 16.12.2026): помни подредбата на ЦЕЛИЯ
   план в app_config "planning_draft", за да не се губи при затваряне.
   САМО запомня избора — нищо не тръгва към производство/цеховете. */
async function plnSaveDraft() {
  const saved = new Date().toISOString();
  const { error } = await sb.from("app_config").upsert(
    { id: "planning_draft", data: { saved, lines: PLN_LINES, seq: PLN_SEQ }, updated_at: saved });
  if (error) { alert("Грешка при записа на пробния план: " + error.message); return false; }
  PLN_SAVED_AT = saved;
  return true;
}
function plnSavedLbl(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return `${plnDM(d)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function plnMonday(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
function plnWeekNo(d) {   // ISO номер на седмицата (както в Плана за товарене)
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() + 3 - ((x.getDay() + 6) % 7));
  const w1 = new Date(x.getFullYear(), 0, 4);
  return 1 + Math.round(((x - w1) / 86400000 - 3 + ((w1.getDay() + 6) % 7)) / 7);
}
function plnDM(d) { return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`; }

// Дестинацията от получателя, изчистена за показване: без пощенския
// код и скобите, с нормални букви — „75100 Matera,“ → „Matera“,
// „31044 MONTEBELLUNA (TV)“ → „Montebelluna“ (Данко, 16.12.2026).
function plnDest(o) {
  const raw = String(((o || {}).consignee || {}).city || "").trim();
  const base = raw.replace(/^[\s\d,.\-]+/, "").replace(/[\s,]+$/, "")
    .replace(/\(.*?\)/g, " ").replace(/\s+/g, " ").trim();
  return base.replace(/\S+/g, w => w[0] + w.slice(1).toLowerCase());
}

/* Печат на една седмица — СЪЩИЯТ вид като разпечатката на „🚚 План за
   седмицата“ (lpPrintWeek в loading-plan.js): лента на заявка със
   сбора вдясно, таблица с рамки и колона „Готово ✓“ за отмятане на
   ръка, бутон „🖨 Печат“ и A4 (Данко, 16.12.2026). */
const PLN_PRINT_COLS = `<colgroup>
  <col style="width:12%"><col><col style="width:12%"><col style="width:12%"></colgroup>`;
function plnPrintWeek(week, groups) {
  if (!groups.length) { alert("Няма какво да се печата за тази седмица."); return; }
  const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const totQty = groups.reduce((s, g) => s + (Number(g.totNum) || 0), 0);
  const body = groups.map(g => `<h3>${esc(g.client)} · заявка № ${esc(g.no)}${g.dest ? " · " + esc(g.dest) : ""}${g.deadline ? " · срок " + esc(g.deadline) : ""}
      <span style="float:right;font-weight:400">${esc(g.tot)} бр.</span></h3>
    <table>${PLN_PRINT_COLS}<thead><tr><th>Код</th><th>Изделие</th><th class="r">Бройка</th><th>Готово ✓</th></tr></thead>
    <tbody>${g.items.map(it => `<tr><td>${esc(it.code)}</td><td>${esc(it.name)}</td><td class="r">${esc(it.qty)}</td><td></td></tr>`).join("")}</tbody></table>`).join("");
  const html = `<!doctype html><html lang="bg"><head><meta charset="utf-8"><title>Планиране — седмица ${week.no}</title>
    <style>body{font-family:Arial,sans-serif;margin:14px 18px;color:#111}
    h1{font-size:20px;margin:0 0 2px}h2{font-size:13px;font-weight:400;color:#555;margin:0 0 12px}
    h3{font-size:14px;margin:14px 0 4px;background:#eef2ff;padding:5px 8px;border-radius:6px;break-after:avoid;page-break-after:avoid}
    table{width:100%;border-collapse:collapse;margin-bottom:6px;table-layout:fixed}
    th,td{border:1px solid #94a3b8;padding:4px 6px;font-size:12px;text-align:left;word-wrap:break-word}
    th{background:#f1f5f9}.r{text-align:right}
    thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}
    @page{size:A4 portrait;margin:10mm}@media print{.noprint{display:none}}</style></head><body>
    <div class="noprint" style="text-align:center;margin-bottom:8px"><button onclick="window.print()" style="padding:8px 18px;font-size:14px">🖨 Печат</button></div>
    <h1>Планиране — седмица ${week.no}</h1>
    <h2>${plnDM(week.from)}–${plnDM(week.to)}.${week.to.getFullYear()} · ${groups.length} ${groups.length === 1 ? "заявка" : "заявки"} · ${esc(erpNum(totQty))} бр.</h2>
    ${body}</body></html>`;
  const w2 = window.open("", "_blank");
  if (!w2) { alert("Изскачащият прозорец е блокиран. Разреши popup за сайта."); return; }
  w2.document.write(html);
  w2.document.close();
  w2.focus();
}

async function erpPlanningView(v, onBack) {
  v = v || erpView();
  if (!erpCOList) { try { await erpLoadCustomerOrders(); } catch (e) {} }
  // Запазеният пробен план се чете веднъж при отваряне.
  if (!PLN_LOADED) {
    PLN_LOADED = true;
    try {
      const r = await sb.from("app_config").select("data").eq("id", "planning_draft").maybeSingle();
      const d = r && r.data && r.data.data;
      if (d && d.lines && !Object.keys(PLN_LINES).length) { PLN_LINES = d.lines; PLN_SEQ = d.seq || {}; PLN_SAVED_AT = d.saved || null; }
    } catch (e) {}
  }
  const current = (erpCOList || []).filter(o => !erpCODoneish(o));
  const oById = {};
  current.forEach(o => { oById[String(o.id)] = o; });
  // Редове на изчезнали/завършени заявки отпадат тихо от черновата.
  Object.keys(PLN_LINES).forEach(k => { if (!oById[k.split("¦")[0]]) delete PLN_LINES[k]; });
  const byClient = new Map();
  current.forEach(o => {
    const c = o.clientName || "—";
    if (!byClient.has(c)) byClient.set(c, []);
    byClient.get(c).push(o);
  });
  const clients = [...byClient.entries()].sort((a, b) => a[0].localeCompare(b[0], "bg"));
  clients.forEach(([, list]) => list.sort((a, b) => String(a.ourNo || "").localeCompare(String(b.ourNo || ""), "bg", { numeric: true })));

  // Четирите показани седмици: от PLN_START (стрелките я местят) нататък.
  // Седмица 53 (между Коледа и Нова година) е ПОЧИВНА и не се планира —
  // прескача се: след 52 идва направо 1-ва (Данко, 16.12.2026).
  const mon0 = plnMonday(new Date());
  const wkFrom = off => { const d = new Date(mon0); d.setDate(d.getDate() + 7 * off); return d; };
  const plnSkip = off => plnWeekNo(wkFrom(off)) === 53;
  const plnNextOff = off => { let n = off + 1; while (plnSkip(n)) n++; return n; };
  while (plnSkip(PLN_START)) PLN_START++;
  const weeks = [];
  for (let off = PLN_START; weeks.length < PLN_WEEKS; off++) {
    if (plnSkip(off)) continue;
    const from = wkFrom(off);
    const to = new Date(from); to.setDate(to.getDate() + 6);
    weeks.push({ idx: off, no: plnWeekNo(from), from, to });
  }
  const LAST = weeks[weeks.length - 1].idx;

  const lineQty = l => erpToNum(l && l.qty) || 0;
  const linesOf = o => (o.lines || []).map((l, i) => ({ l, i })).filter(x => lineQty(x.l) > 0);
  const placedOf = id => Object.keys(PLN_LINES).filter(k => k.split("¦")[0] === String(id));
  const inPlan = id => placedOf(id).length > 0;

  // Взетото от стария Производствен план: дестинацията на блокчето,
  // статусът като цветна лентичка, срокът с ЧЕРВЕНО при просрочие и
  // сборът на седмицата в заглавието ѝ. Само визия — нищо не се записва.
  const today = (() => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; })();
  const dueHtml = o => {
    if (!o.deadline) return "";
    const late = new Date(o.deadline) < today;
    return ` · <span${late ? ` class="pln-late" title="Срокът е минал"` : ""}>срок ${erpDMY(o.deadline)}</span>`;
  };

  // Квадратче = заявка + НЕЙНИТЕ редове в тази седмица. ВСИЧКИ продукти
  // се изписват (без „+ още N“ — Данко, 16.12.2026); ✕ до продукта го
  // мести в СЛЕДВАЩАТА седмица (в последната няма ✕).
  const cardHtml = (o, w, idxs) => {
    const key = String(o.id) + "¦" + w;
    const tot = idxs.reduce((s, i) => s + lineQty((o.lines || [])[i]), 0);
    const lis = idxs.map(i => {
      const l = (o.lines || [])[i] || {};
      return `<div class="pln-line"><span>${escapeHtml(String(l.name || l.code || "—"))} <b>× ${erpNum(lineQty(l))}</b></span>${w < LAST ? `<button type="button" class="pln-lx" data-lx="${escapeAttr(String(o.id) + "¦" + i + "¦" + w)}" title="Няма да се доставя тази седмица — мести се в следващата">✕</button>` : ""}</div>`;
    }).join("");
    const dest = plnDest(o);
    return `<div class="pln-card${PLN_SEL === key ? " pln-sel" : ""}" data-card="${escapeAttr(key)}" draggable="true" title="Клик = избери, после клик в друга седмица я мести. Може и с влачене.">
      <button type="button" class="pln-x" data-unplace="${escapeAttr(key)}" title="Махни от плана (връща се при клиента)">✕</button>
      <div class="pln-cl">№${escapeHtml(String(o.ourNo || "—"))} · ${escapeHtml(o.clientName || "—")}</div>
      ${dest || o.status ? `<div class="pln-sub">${dest ? `🗺 ${escapeHtml(dest)}` : ""}${o.status ? `<span class="pln-badge pln-st-${o.status === "в производство" ? "prod" : "new"}">${escapeHtml(o.status)}</span>` : ""}</div>` : ""}
      ${lis || `<div class="pln-line erp-muted">няма редове</div>`}
      <div class="pln-tot">общо <b>${erpNum(tot)}</b> бр.${dueHtml(o)}</div>
    </div>`;
  };

  // Квадратчетата по седмици: offset на седмица → (orderId → [индекси на редове]).
  const weekCards = {};
  weeks.forEach(w => { weekCards[w.idx] = new Map(); });
  let offView = 0; // редове в седмици ИЗВЪН показания прозорец (пазят се)
  Object.entries(PLN_LINES).forEach(([k, wi]) => {
    const [id, idx] = k.split("¦");
    if (!oById[id]) return;
    if (!weekCards[wi]) { offView++; return; }
    if (!weekCards[wi].has(id)) weekCards[wi].set(id, []);
    weekCards[wi].get(id).push(Number(idx));
  });
  Object.values(weekCards).forEach(m => m.forEach(a => a.sort((x, y) => x - y)));

  const planOrders = new Set(Object.keys(PLN_LINES).map(k => k.split("¦")[0]));
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="pln-back">← Назад</button>
      <span class="erp-count">🗓 Планиране</span>
      <span class="erp-muted" style="font-size:12.5px">пробен режим — „Запамети – Тест“ помни подредбата, нищо не тръгва към производство${PLN_SAVED_AT ? ` · запазено ${plnSavedLbl(PLN_SAVED_AT)}` : ""}</span>
      <span class="spacer"></span>
      <button class="btn btn-small" id="pln-prev-w" ${PLN_START <= 0 ? "disabled" : ""} title="Към по-ранните седмици">◀</button>
      <span class="erp-count">седмици ${weeks[0].no}–${weeks[weeks.length - 1].no}</span>
      <button class="btn btn-small" id="pln-next-w" title="Към по-късните седмици">▶</button>
      <span class="erp-count" style="margin-left:14px"><b>${planOrders.size}</b> заявки в плана${offView ? ` <span class="erp-muted">(част са извън показаните седмици)</span>` : ""}</span>
    </div>
    <p class="hint" style="margin:4px 0 8px">Цъкни папка на клиент → излизат заявките му. ЕДИН клик на заявка → показва какво е поръчано; ДВОЕН клик → квадратче в първата седмица с всичките ѝ продукти. Цъкни „Седмица N“ → цялата седмица на цял екран. Клик на квадратче го избира, клик в друга седмица го мести (може и с влачене); ✕ горе го връща при клиента, а ✕ до ОТДЕЛЕН продукт го праща за СЛЕДВАЩАТА седмица (доставка на части). Влачиш квадратче ВЪРХУ друго → застава пред него (подредба по клиенти в колоната).</p>
    <div class="pln-grid">
      <div class="pln-folders">
        <div class="pln-head">📁 Клиенти и заявки</div>
        ${clients.map(([c, list]) => `
          <div class="pln-folder" data-folder="${escapeAttr(c)}" title="${escapeAttr(c)}">${PLN_OPEN.has(c) ? "📂" : "📁"} <span class="pln-fname">${escapeHtml(c)}</span> <span class="erp-muted">(${list.length})</span></div>
          ${PLN_OPEN.has(c) ? list.map(o => {
            const placed = inPlan(o.id);
            const oid = String(o.id);
            // Преглед на заявката с ЕДИН клик на реда (Данко, 16.12.2026):
            // какво е поръчано, без да се слага в плана (това е двойният клик).
            const prev = PLN_PREVIEW.has(oid) ? `<div class="pln-prev">${linesOf(o).map(x =>
              `<div class="pln-line"><span>${escapeHtml(String(x.l.name || x.l.code || "—"))} <b>× ${erpNum(lineQty(x.l))}</b></span></div>`).join("") || `<div class="pln-line erp-muted">няма редове</div>`}
              <div class="pln-line pln-pt"><span>общо <b>${erpNum(linesOf(o).reduce((s, x) => s + lineQty(x.l), 0))}</b> бр.${dueHtml(o)}</span></div></div>` : "";
            const dst = plnDest(o); // дестинацията до номера — Matera/Montebelluna (Данко, 16.12.2026)
            return `<div class="pln-order${placed ? " pln-placed" : ""}" data-order="${escapeAttr(oid)}" draggable="true" title="${dst ? escapeAttr(dst) + " — " : ""}Клик = покажи продуктите; ${placed ? "вече е в плана" : "двоен клик → в първата седмица (или завлечи в седмица)"}">📋 №${escapeHtml(String(o.ourNo || "—"))}${dst ? ` · <b class="pln-odest">🗺 ${escapeHtml(dst)}</b>` : ""}${o.deadline ? ` · срок ${erpDMY(o.deadline)}` : ""}${placed ? " · 🗓 в плана" : ""}</div>${prev}`;
          }).join("") : ""}`).join("") || `<p class="report-empty">Няма незавършени заявки.</p>`}
      </div>
      ${weeks.map(w => {
        const cards = plnSeqSort([...weekCards[w.idx].entries()], w.idx);
        const wTot = cards.reduce((s, [id, idxs]) => s + idxs.reduce((s2, i) => s2 + lineQty((oById[id].lines || [])[i]), 0), 0);
        return `
      <div class="pln-week" data-week="${w.idx}">
        <div class="pln-wbtns">
          <button type="button" class="btn btn-small" data-wsave="${w.idx}" title="Пробен режим: запомня подредбата на ЦЕЛИЯ план, за да не се губи. Нищо не тръгва към производство.">💾 Запамети – Тест</button>
          <button type="button" class="btn btn-small" data-wprint="${w.idx}" title="Печат на седмицата: заявките с всички продукти и бройки">🖨 Принтирай</button>
        </div>
        <div class="pln-week-head" data-wopen="${w.idx}" title="Цъкни — цялата седмица на цял екран с всички поръчки">Седмица ${w.no}<span class="pln-wdate">${plnDM(w.from)} – ${plnDM(w.to)}</span>
          <span class="pln-wsum">${cards.length ? `${cards.length} ${cards.length === 1 ? "заявка" : "заявки"} · <b>${erpNum(wTot)}</b> бр.` : "празна"}</span></div>
        ${cards.map(([id, idxs]) => cardHtml(oById[id], w.idx, idxs)).join("") || `<div class="pln-empty">пусни заявка тук</div>`}
      </div>`; }).join("")}
    </div>`;

  const rr = () => erpPlanningView(v, onBack);
  const moveCard = (id, from, to) => {
    placedOf(id).forEach(k => { if (PLN_LINES[k] === from || from == null) PLN_LINES[k] = to; });
    plnSeqPlace(id, to);
  };
  v.querySelector("#pln-back").addEventListener("click", () => (typeof onBack === "function" ? onBack() : erpRenderCustomerOrders()));
  v.querySelector("#pln-prev-w").addEventListener("click", () => {
    if (PLN_START <= 0) return;
    PLN_START--;
    while (PLN_START > 0 && plnSkip(PLN_START)) PLN_START--;
    rr();
  });
  v.querySelector("#pln-next-w").addEventListener("click", () => { PLN_START = plnNextOff(PLN_START); rr(); });
  v.querySelectorAll("[data-folder]").forEach(el => el.addEventListener("click", () => {
    const c = el.dataset.folder;
    if (PLN_OPEN.has(c)) PLN_OPEN.delete(c); else PLN_OPEN.add(c);
    rr();
  }));
  v.querySelectorAll("[data-order]").forEach(el => {
    // Единичен клик = преглед на продуктите; изчаква малко, за да не се
    // бие с двойния клик (той слага заявката в плана) — Данко, 16.12.2026.
    let clkT = null;
    el.addEventListener("click", () => {
      clearTimeout(clkT);
      clkT = setTimeout(() => {
        const id = el.dataset.order;
        if (PLN_PREVIEW.has(id)) PLN_PREVIEW.delete(id); else PLN_PREVIEW.add(id);
        rr();
      }, 260);
    });
    el.addEventListener("dblclick", () => {
      clearTimeout(clkT);
      const id = el.dataset.order;
      if (!inPlan(id)) { linesOf(oById[id]).forEach(x => { PLN_LINES[id + "¦" + x.i] = PLN_START; }); plnSeqPlace(id, PLN_START); rr(); }
    });
    el.addEventListener("dragstart", ev => ev.dataTransfer.setData("text/plain", "o:" + el.dataset.order));
  });
  v.querySelectorAll("[data-card]").forEach(el => {
    el.addEventListener("click", ev => {
      if (ev.target.closest("[data-unplace],[data-lx]")) return;
      PLN_SEL = PLN_SEL === el.dataset.card ? null : el.dataset.card;
      rr();
    });
    el.addEventListener("dragstart", ev => ev.dataTransfer.setData("text/plain", "c:" + el.dataset.card));
    // Пускане ВЪРХУ квадратче: застава ПРЕД него — така се подрежда
    // нагоре/надолу в колоната (Данко, 16.12.2026). Работи и за влачене
    // от друга седмица, и за заявка от папката.
    el.addEventListener("dragover", ev => { ev.preventDefault(); ev.stopPropagation(); el.classList.add("pln-drop-before"); });
    el.addEventListener("dragleave", () => el.classList.remove("pln-drop-before"));
    el.addEventListener("drop", ev => {
      ev.preventDefault(); ev.stopPropagation();
      el.classList.remove("pln-drop-before");
      const [tid, tw] = el.dataset.card.split("¦");
      // Снимка на видимия ред на колоната → PLN_SEQ, за да е стабилна
      // подредбата и на неместените квадратчета.
      const col = el.closest(".pln-week");
      if (col) PLN_SEQ[Number(tw)] = [...col.querySelectorAll("[data-card]")].map(c => c.dataset.card.split("¦")[0]);
      const d = ev.dataTransfer.getData("text/plain") || "";
      if (d.startsWith("c:")) {
        const [id, w] = d.slice(2).split("¦");
        if (id !== tid) { moveCard(id, Number(w), Number(tw)); plnSeqPlace(id, Number(tw), tid); }
      } else if (d.startsWith("o:")) {
        const id = d.slice(2);
        if (oById[id]) { linesOf(oById[id]).forEach(x => { if (PLN_LINES[id + "¦" + x.i] == null) PLN_LINES[id + "¦" + x.i] = Number(tw); }); plnSeqPlace(id, Number(tw), tid); }
      } else return;
      PLN_SEL = null;
      rr();
    });
  });
  v.querySelectorAll("[data-unplace]").forEach(el => el.addEventListener("click", ev => {
    ev.stopPropagation();
    const [id, w] = el.dataset.unplace.split("¦");
    placedOf(id).forEach(k => { if (PLN_LINES[k] === Number(w)) delete PLN_LINES[k]; });
    if (PLN_SEQ[w]) PLN_SEQ[w] = PLN_SEQ[w].filter(x => x !== String(id));
    if (PLN_SEL === el.dataset.unplace) PLN_SEL = null;
    rr();
  }));
  // ✕ на отделен продукт: за СЛЕДВАЩАТА седмица (доставка на части);
  // почивната 53-та се прескача.
  v.querySelectorAll("[data-lx]").forEach(el => el.addEventListener("click", ev => {
    ev.stopPropagation();
    const [id, idx, w] = el.dataset.lx.split("¦");
    if (Number(w) < LAST) PLN_LINES[id + "¦" + idx] = plnNextOff(Number(w));
    rr();
  }));
  // Клик на „Седмица N“ → цялата седмица на цял екран (с избрано
  // квадратче кликът продължава да МЕСТИ — тогава не отваряме).
  v.querySelectorAll("[data-wopen]").forEach(el => el.addEventListener("click", ev => {
    if (PLN_SEL != null) return;
    ev.stopPropagation();
    erpPlanningWeekView(v, Number(el.dataset.wopen), onBack);
  }));
  v.querySelectorAll("[data-wsave]").forEach(el => el.addEventListener("click", async () => {
    el.disabled = true;
    if (await plnSaveDraft()) rr(); else el.disabled = false;
  }));
  v.querySelectorAll("[data-wprint]").forEach(el => el.addEventListener("click", () => {
    const wi = Number(el.dataset.wprint);
    const groups = plnSeqSort([...weekCards[wi].entries()], wi).map(([id, idxs]) => {
      const o = oById[id];
      return {
        no: String(o.ourNo || "—"), client: o.clientName || "—",
        dest: plnDest(o), deadline: o.deadline ? erpDMY(o.deadline) : "", status: o.status || "",
        items: idxs.map(i => { const l = (o.lines || [])[i] || {}; return { code: String(l.code || ""), name: String(l.name || l.code || "—"), qty: erpNum(lineQty(l)) }; }),
        tot: erpNum(idxs.reduce((s, i) => s + lineQty((o.lines || [])[i]), 0)),
        totNum: idxs.reduce((s, i) => s + lineQty((o.lines || [])[i]), 0),
      };
    });
    plnPrintWeek(weeks.find(x => x.idx === wi), groups);
  }));
  v.querySelectorAll("[data-week]").forEach(col => {
    const wi = Number(col.dataset.week);
    col.addEventListener("click", ev => {
      if (ev.target.closest("[data-card],[data-wsave],[data-wprint]")) return;
      if (PLN_SEL != null) { const [id, w] = PLN_SEL.split("¦"); moveCard(id, Number(w), wi); PLN_SEL = null; rr(); }
    });
    col.addEventListener("dragover", ev => { ev.preventDefault(); col.classList.add("pln-over"); });
    col.addEventListener("dragleave", () => col.classList.remove("pln-over"));
    col.addEventListener("drop", ev => {
      ev.preventDefault();
      const d = ev.dataTransfer.getData("text/plain") || "";
      if (d.startsWith("c:")) { const [id, w] = d.slice(2).split("¦"); moveCard(id, Number(w), wi); }
      else if (d.startsWith("o:")) { const id = d.slice(2); if (oById[id]) { linesOf(oById[id]).forEach(x => { if (PLN_LINES[id + "¦" + x.i] == null) PLN_LINES[id + "¦" + x.i] = wi; }); plnSeqPlace(id, wi); } }
      PLN_SEL = null;
      rr();
    });
  });
}

/* Цялата седмица на цял екран (Данко, 16.12.2026): цъкаш заглавието
   „Седмица N“ в Планирането → всички поръчки на седмицата в стегнат
   списък (corep-стил) с „← Назад“ и „🖨 Принтирай“. В екрана, не попъп. */
async function erpPlanningWeekView(v, wIdx, onBack) {
  v = v || erpView();
  if (!erpCOList) { try { await erpLoadCustomerOrders(); } catch (e) {} }
  const oById = {};
  (erpCOList || []).filter(o => !erpCODoneish(o)).forEach(o => { oById[String(o.id)] = o; });
  const mon0 = plnMonday(new Date());
  const from = new Date(mon0); from.setDate(from.getDate() + 7 * wIdx);
  const to = new Date(from); to.setDate(to.getDate() + 6);
  const week = { idx: wIdx, no: plnWeekNo(from), from, to };
  const lineQty = l => erpToNum(l && l.qty) || 0;
  const byOrder = new Map();
  Object.entries(PLN_LINES).forEach(([k, wi]) => {
    if (Number(wi) !== wIdx) return;
    const [id, idx] = k.split("¦");
    if (!oById[id]) return;
    if (!byOrder.has(id)) byOrder.set(id, []);
    byOrder.get(id).push(Number(idx));
  });
  byOrder.forEach(a => a.sort((x, y) => x - y));
  const today = (() => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; })();
  const groups = plnSeqSort([...byOrder.entries()], wIdx).map(([id, idxs]) => {
    const o = oById[id];
    const totNum = idxs.reduce((s, i) => s + lineQty((o.lines || [])[i]), 0);
    return {
      id, no: String(o.ourNo || "—"), client: o.clientName || "—",
      dest: plnDest(o), status: o.status || "",
      deadline: o.deadline ? erpDMY(o.deadline) : "",
      late: o.deadline ? new Date(o.deadline) < today : false,
      items: idxs.map(i => { const l = (o.lines || [])[i] || {}; return { code: String(l.code || ""), name: String(l.name || l.code || "—"), qty: erpNum(lineQty(l)) }; }),
      tot: erpNum(totNum), totNum,
    };
  });   // редът следва ръчната подредба от колоната (PLN_SEQ)
  const totQty = groups.reduce((s, g) => s + g.totNum, 0);

  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="plw-back">← Назад към Планирането</button>
      <span class="erp-count">🗓 Седмица ${week.no} · ${plnDM(from)} – ${plnDM(to)}</span>
      <span class="erp-muted">${groups.length} ${groups.length === 1 ? "заявка" : "заявки"} · <b>${erpNum(totQty)}</b> бр.</span>
      <span class="spacer"></span>
      ${groups.length ? `<button class="btn btn-small" id="plw-print">🖨 Принтирай</button>` : ""}
    </div>
    ${groups.length ? `<table class="report-table corep-table"><thead><tr><th>Код</th><th>Изделие</th><th class="r">Бройка</th></tr></thead><tbody>
      ${groups.map(g => `
        <tr class="corep-prod"><td colspan="3">📋 №${escapeHtml(g.no)} · ${escapeHtml(g.client)}${g.dest ? ` · 🗺 ${escapeHtml(g.dest)}` : ""}${g.status ? ` <span class="pln-badge pln-st-${g.status === "в производство" ? "prod" : "new"}">${escapeHtml(g.status)}</span>` : ""}<span class="corep-meta">${g.items.length} ${g.items.length === 1 ? "ред" : "реда"} · <b>${g.tot}</b> бр.${g.deadline ? ` · <span${g.late ? ` class="pln-late" title="Срокът е минал"` : ""}>срок ${escapeHtml(g.deadline)}</span>` : ""}${typeof erpOpenCO === "function" ? ` <button type="button" class="btn btn-small" data-wo="${escapeAttr(g.id)}" title="Отвори заявката">Отвори →</button>` : ""}</span></td></tr>
        ${g.items.map(it => `<tr><td><span class="dp-code" data-code="${escapeAttr(it.code)}">${escapeHtml(it.code)}</span></td><td>${escapeHtml(it.name)}</td><td class="r"><b>${escapeHtml(it.qty)}</b></td></tr>`).join("")}`).join("")}
    </tbody></table>` : `<p class="report-empty">Седмица ${week.no} е празна — още няма сложени заявки.</p>`}`;

  v.querySelector("#plw-back").addEventListener("click", () => erpPlanningView(v, onBack));
  const pr = v.querySelector("#plw-print");
  if (pr) pr.addEventListener("click", () => plnPrintWeek(week, groups));
  v.querySelectorAll("[data-wo]").forEach(el => el.addEventListener("click", () => erpOpenCO(el.dataset.wo)));
}
