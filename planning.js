/* Данко Системс — „🗓 ПЛАНИРАНЕ“ (Данко, 16.12.2026): ЧЕРНОВА НА ДИЗАЙНА.
   Отваря се от „Заявки от клиенти“ (бутонът до „⚙ Механизми“).
   НАРОЧНО НЕ Е СВЪРЗАНО С НИЩО: подреденото стои само докато е отворена
   Системата и НЕ се записва никъде — първо се одобрява дизайнът.
   Устройство: 4 колони. Първата (1/4 от екрана) — клиентите с заявките
   им в папки; другите три — седмици (с номера на седмицата отгоре).
   Двоен клик на заявка в папката → квадратче в първата седмица.
   Клик на квадратче го избира; клик в друга седмица го мести (работи
   и с влачене). ✕ на квадратчето го връща при клиента. */

let PLN_PLACED = {};          // orderId → 0 | 1 | 2 (коя седмица)
let PLN_SEL = null;           // избраното квадратче (orderId)
const PLN_OPEN = new Set();   // отворените клиентски папки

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

async function erpPlanningView(v, onBack) {
  v = v || erpView();
  if (!erpCOList) { try { await erpLoadCustomerOrders(); } catch (e) {} }
  const current = (erpCOList || []).filter(o => !erpCODoneish(o));
  // Изчезнали/завършени заявки отпадат тихо от черновата.
  Object.keys(PLN_PLACED).forEach(id => { if (!current.some(o => String(o.id) === id)) delete PLN_PLACED[id]; });
  const byClient = new Map();
  current.forEach(o => {
    const c = o.clientName || "—";
    if (!byClient.has(c)) byClient.set(c, []);
    byClient.get(c).push(o);
  });
  const clients = [...byClient.entries()].sort((a, b) => a[0].localeCompare(b[0], "bg"));
  clients.forEach(([, list]) => list.sort((a, b) => String(a.ourNo || "").localeCompare(String(b.ourNo || ""), "bg", { numeric: true })));
  const oById = {};
  current.forEach(o => { oById[String(o.id)] = o; });

  // Трите седмици: текущата + следващите две.
  const mon0 = plnMonday(new Date());
  const weeks = [0, 1, 2].map(i => {
    const from = new Date(mon0); from.setDate(from.getDate() + 7 * i);
    const to = new Date(from); to.setDate(to.getDate() + 6);
    return { idx: i, no: plnWeekNo(from), from, to };
  });

  // Взетото от стария Производствен план (Данко, 16.12.2026 — „ако видиш
  // функционалност… въведи я и тук"): дестинацията на блокчето, статусът
  // като цветна лентичка, срокът с ЧЕРВЕНО при просрочие и сборът на
  // седмицата в заглавието ѝ. Само визия — нищо не се записва/пуска.
  const plnDest = o => {
    const raw = String(((o || {}).consignee || {}).city || "").trim();
    return raw.replace(/^[\s\d,.\-]+/, "").replace(/[\s,]+$/, "");
  };
  const today = (() => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; })();
  const dueHtml = o => {
    if (!o.deadline) return "";
    const late = new Date(o.deadline) < today;
    return ` · <span${late ? ` class="pln-late" title="Срокът е минал"` : ""}>срок ${erpDMY(o.deadline)}</span>`;
  };
  const totOf = o => (o.lines || []).reduce((s, l) => s + (erpToNum(l.qty) || 0), 0);
  const cardHtml = o => {
    const items = (o.lines || []).filter(l => (erpToNum(l.qty) || 0) > 0);
    const lis = items.slice(0, 3).map(l =>
      `<div class="pln-line">${escapeHtml(String(l.name || l.code || "—"))} <b>× ${erpNum(erpToNum(l.qty) || 0)}</b></div>`).join("")
      + (items.length > 3 ? `<div class="pln-line erp-muted">+ още ${items.length - 3} продукта…</div>` : "");
    const dest = plnDest(o);
    return `<div class="pln-card${PLN_SEL === String(o.id) ? " pln-sel" : ""}" data-card="${escapeAttr(String(o.id))}" draggable="true" title="Клик = избери, после клик в друга седмица я мести. Може и с влачене.">
      <button type="button" class="pln-x" data-unplace="${escapeAttr(String(o.id))}" title="Махни от плана (връща се при клиента)">✕</button>
      <div class="pln-cl">№${escapeHtml(String(o.ourNo || "—"))} · ${escapeHtml(o.clientName || "—")}</div>
      ${dest || o.status ? `<div class="pln-sub">${dest ? `🗺 ${escapeHtml(dest)}` : ""}${o.status ? `<span class="pln-badge pln-st-${o.status === "в производство" ? "prod" : "new"}">${escapeHtml(o.status)}</span>` : ""}</div>` : ""}
      ${lis || `<div class="pln-line erp-muted">няма редове</div>`}
      <div class="pln-tot">общо <b>${erpNum(totOf(o))}</b> бр.${dueHtml(o)}</div>
    </div>`;
  };

  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="pln-back">← Назад</button>
      <span class="erp-count">🗓 Планиране</span>
      <span class="erp-muted" style="font-size:12.5px">чернова на дизайна — НИЩО не се записва още</span>
      <span class="spacer"></span>
      <span class="erp-count"><b>${Object.keys(PLN_PLACED).length}</b> заявки в плана</span>
    </div>
    <p class="hint" style="margin:4px 0 8px">Цъкни папка на клиент → излизат заявките му. ДВОЕН клик на заявка → квадратче в първата седмица. Клик на квадратче го избира, клик в друга седмица го мести (може и с влачене); ✕ го връща при клиента.</p>
    <div class="pln-grid">
      <div class="pln-folders">
        <div class="pln-head">📁 Клиенти и заявки</div>
        ${clients.map(([c, list]) => `
          <div class="pln-folder" data-folder="${escapeAttr(c)}">${PLN_OPEN.has(c) ? "📂" : "📁"} ${escapeHtml(c)} <span class="erp-muted">(${list.length})</span></div>
          ${PLN_OPEN.has(c) ? list.map(o => {
            const placed = PLN_PLACED[String(o.id)] != null;
            return `<div class="pln-order${placed ? " pln-placed" : ""}" data-order="${escapeAttr(String(o.id))}" draggable="true" title="${placed ? "Вече е в плана" : "Двоен клик → в първата седмица (или завлечи в седмица)"}">📋 №${escapeHtml(String(o.ourNo || "—"))}${o.deadline ? ` · срок ${erpDMY(o.deadline)}` : ""}${placed ? " · 🗓 в плана" : ""}</div>`;
          }).join("") : ""}`).join("") || `<p class="report-empty">Няма незавършени заявки.</p>`}
      </div>
      ${weeks.map(w => {
        const ids = Object.entries(PLN_PLACED).filter(([, wi]) => wi === w.idx).map(([id]) => id).filter(id => oById[id]);
        const wTot = ids.reduce((s, id) => s + totOf(oById[id]), 0);
        return `
      <div class="pln-week" data-week="${w.idx}">
        <div class="pln-week-head">Седмица ${w.no}<span>${plnDM(w.from)} – ${plnDM(w.to)}</span>
          <span class="pln-wsum">${ids.length ? `${ids.length} ${ids.length === 1 ? "заявка" : "заявки"} · <b>${erpNum(wTot)}</b> бр.` : "празна"}</span></div>
        ${ids.map(id => cardHtml(oById[id])).join("") || `<div class="pln-empty">пусни заявка тук</div>`}
      </div>`; }).join("")}
    </div>`;

  const rr = () => erpPlanningView(v, onBack);
  v.querySelector("#pln-back").addEventListener("click", () => (typeof onBack === "function" ? onBack() : erpRenderCustomerOrders()));
  v.querySelectorAll("[data-folder]").forEach(el => el.addEventListener("click", () => {
    const c = el.dataset.folder;
    if (PLN_OPEN.has(c)) PLN_OPEN.delete(c); else PLN_OPEN.add(c);
    rr();
  }));
  v.querySelectorAll("[data-order]").forEach(el => {
    el.addEventListener("dblclick", () => {
      const id = el.dataset.order;
      if (PLN_PLACED[id] == null) { PLN_PLACED[id] = 0; rr(); }
    });
    el.addEventListener("dragstart", ev => ev.dataTransfer.setData("text/plain", el.dataset.order));
  });
  v.querySelectorAll("[data-card]").forEach(el => {
    el.addEventListener("click", ev => {
      if (ev.target.closest("[data-unplace]")) return;
      PLN_SEL = PLN_SEL === el.dataset.card ? null : el.dataset.card;
      rr();
    });
    el.addEventListener("dragstart", ev => ev.dataTransfer.setData("text/plain", el.dataset.card));
  });
  v.querySelectorAll("[data-unplace]").forEach(el => el.addEventListener("click", ev => {
    ev.stopPropagation();
    delete PLN_PLACED[el.dataset.unplace];
    if (PLN_SEL === el.dataset.unplace) PLN_SEL = null;
    rr();
  }));
  v.querySelectorAll("[data-week]").forEach(col => {
    const wi = Number(col.dataset.week);
    col.addEventListener("click", ev => {
      if (ev.target.closest("[data-card]")) return;   // кликът по квадратче е избор
      if (PLN_SEL != null) { PLN_PLACED[PLN_SEL] = wi; PLN_SEL = null; rr(); }
    });
    col.addEventListener("dragover", ev => { ev.preventDefault(); col.classList.add("pln-over"); });
    col.addEventListener("dragleave", () => col.classList.remove("pln-over"));
    col.addEventListener("drop", ev => {
      ev.preventDefault();
      const id = ev.dataTransfer.getData("text/plain");
      if (id && oById[id]) { PLN_PLACED[id] = wi; PLN_SEL = null; rr(); }
    });
  });
}
