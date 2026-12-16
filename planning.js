/* Данко Системс — „🗓 ПЛАНИРАНЕ“ (Данко, 16.12.2026): ЧЕРНОВА НА ДИЗАЙНА.
   Отваря се от „Заявки от клиенти“ (бутонът до „⚙ Механизми“).
   НАРОЧНО НЕ Е СВЪРЗАНО С НИЩО: подреденото стои само докато е отворена
   Системата и НЕ се записва никъде — първо се одобрява дизайнът
   („💾 Запамети“ само обяснява; „🖨 Принтирай“ обаче РАБОТИ).
   Устройство: 4 колони. Първата (1/4 от екрана) — клиентите с заявките
   им в папки; другите три — седмици (с номера на седмицата отгоре).
   Двоен клик на заявка в папката → квадратче в първата седмица с
   ВСИЧКИ продукти. Клик на квадратче го избира; клик в друга седмица
   го мести (работи и с влачене). ✕ на квадратчето го връща при
   клиента, а ✕ на ОТДЕЛЕН продукт го мести в СЛЕДВАЩАТА седмица —
   така една заявка може да се достави на части (Данко, 16.12.2026). */

let PLN_LINES = {};           // "orderId¦lineIdx" → 0 | 1 | 2 (коя седмица)
let PLN_SEL = null;           // избраното квадратче: "orderId¦week"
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

/* Печат на една седмица: нов прозорец само със заявките ѝ и print(). */
function plnPrintWeek(week, groups) {
  const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = `<!DOCTYPE html><html lang="bg"><head><meta charset="utf-8"><title>Седмица ${week.no}</title>
    <style>
      body { font: 14px/1.45 system-ui, "Segoe UI", sans-serif; margin: 24px; color: #111; }
      h1 { font-size: 20px; margin: 0 0 2px; } .sub { color: #555; margin: 0 0 14px; }
      .ord { border: 1px solid #bbb; border-radius: 8px; padding: 10px 12px; margin: 0 0 10px; page-break-inside: avoid; }
      .oh { font-weight: 700; margin-bottom: 2px; } .om { color: #555; font-size: 12.5px; margin-bottom: 6px; }
      table { border-collapse: collapse; width: 100%; } td, th { border-bottom: 1px solid #ddd; padding: 3px 6px; text-align: left; font-size: 13px; }
      td.n, th.n { text-align: right; white-space: nowrap; } .tot { font-weight: 700; margin-top: 6px; }
    </style></head><body>
    <h1>🗓 План — седмица ${week.no}</h1>
    <p class="sub">${plnDM(week.from)} – ${plnDM(week.to)} · ${groups.length} ${groups.length === 1 ? "заявка" : "заявки"}</p>
    ${groups.map(g => `<div class="ord">
      <div class="oh">№${esc(g.no)} · ${esc(g.client)}</div>
      <div class="om">${[g.dest ? "дестинация: " + esc(g.dest) : "", g.deadline ? "срок: " + esc(g.deadline) : "", g.status ? esc(g.status) : ""].filter(Boolean).join(" · ") || ""}</div>
      <table><thead><tr><th>Продукт</th><th class="n">Бройка</th></tr></thead>
      <tbody>${g.items.map(it => `<tr><td>${esc(it.name)}</td><td class="n">${esc(it.qty)}</td></tr>`).join("")}</tbody></table>
      <div class="tot">общо ${esc(g.tot)} бр.</div>
    </div>`).join("") || "<p>Седмицата е празна.</p>"}
    </body></html>`;
  const w2 = window.open("", "_blank", "width=820,height=900");
  if (!w2) { alert("Браузърът спря изскачащия прозорец за печат — позволи го за Системата."); return; }
  w2.document.write(html);
  w2.document.close();
  w2.focus();
  setTimeout(() => { try { w2.print(); } catch (e) {} }, 300);
}

async function erpPlanningView(v, onBack) {
  v = v || erpView();
  if (!erpCOList) { try { await erpLoadCustomerOrders(); } catch (e) {} }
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

  // Трите седмици: текущата + следващите две.
  const mon0 = plnMonday(new Date());
  const weeks = [0, 1, 2].map(i => {
    const from = new Date(mon0); from.setDate(from.getDate() + 7 * i);
    const to = new Date(from); to.setDate(to.getDate() + 6);
    return { idx: i, no: plnWeekNo(from), from, to };
  });
  const LAST = weeks.length - 1;

  const lineQty = l => erpToNum(l && l.qty) || 0;
  const linesOf = o => (o.lines || []).map((l, i) => ({ l, i })).filter(x => lineQty(x.l) > 0);
  const placedOf = id => Object.keys(PLN_LINES).filter(k => k.split("¦")[0] === String(id));
  const inPlan = id => placedOf(id).length > 0;

  // Взетото от стария Производствен план: дестинацията на блокчето,
  // статусът като цветна лентичка, срокът с ЧЕРВЕНО при просрочие и
  // сборът на седмицата в заглавието ѝ. Само визия — нищо не се записва.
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

  // Квадратчетата по седмици: orderId → [индекси на редове].
  const weekCards = weeks.map(() => new Map());
  Object.entries(PLN_LINES).forEach(([k, wi]) => {
    const [id, idx] = k.split("¦");
    if (!oById[id] || weekCards[wi] == null) return;
    if (!weekCards[wi].has(id)) weekCards[wi].set(id, []);
    weekCards[wi].get(id).push(Number(idx));
  });
  weekCards.forEach(m => m.forEach(a => a.sort((x, y) => x - y)));

  const planOrders = new Set(Object.keys(PLN_LINES).map(k => k.split("¦")[0]));
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="pln-back">← Назад</button>
      <span class="erp-count">🗓 Планиране</span>
      <span class="erp-muted" style="font-size:12.5px">чернова на дизайна — НИЩО не се записва още</span>
      <span class="spacer"></span>
      <span class="erp-count"><b>${planOrders.size}</b> заявки в плана</span>
    </div>
    <p class="hint" style="margin:4px 0 8px">Цъкни папка на клиент → излизат заявките му. ДВОЕН клик на заявка → квадратче в първата седмица с всичките ѝ продукти. Клик на квадратче го избира, клик в друга седмица го мести (може и с влачене); ✕ горе го връща при клиента, а ✕ до ОТДЕЛЕН продукт го праща за СЛЕДВАЩАТА седмица (доставка на части).</p>
    <div class="pln-grid">
      <div class="pln-folders">
        <div class="pln-head">📁 Клиенти и заявки</div>
        ${clients.map(([c, list]) => `
          <div class="pln-folder" data-folder="${escapeAttr(c)}">${PLN_OPEN.has(c) ? "📂" : "📁"} ${escapeHtml(c)} <span class="erp-muted">(${list.length})</span></div>
          ${PLN_OPEN.has(c) ? list.map(o => {
            const placed = inPlan(o.id);
            return `<div class="pln-order${placed ? " pln-placed" : ""}" data-order="${escapeAttr(String(o.id))}" draggable="true" title="${placed ? "Вече е в плана" : "Двоен клик → в първата седмица (или завлечи в седмица)"}">📋 №${escapeHtml(String(o.ourNo || "—"))}${o.deadline ? ` · срок ${erpDMY(o.deadline)}` : ""}${placed ? " · 🗓 в плана" : ""}</div>`;
          }).join("") : ""}`).join("") || `<p class="report-empty">Няма незавършени заявки.</p>`}
      </div>
      ${weeks.map(w => {
        const cards = [...weekCards[w.idx].entries()];
        const wTot = cards.reduce((s, [id, idxs]) => s + idxs.reduce((s2, i) => s2 + lineQty((oById[id].lines || [])[i]), 0), 0);
        return `
      <div class="pln-week" data-week="${w.idx}">
        <div class="pln-wbtns">
          <button type="button" class="btn btn-small" data-wsave="${w.idx}" title="Чернова: запазването се пуска след одобрението на дизайна">💾 Запамети</button>
          <button type="button" class="btn btn-small" data-wprint="${w.idx}" title="Печат на седмицата: заявките с всички продукти и бройки">🖨 Принтирай</button>
        </div>
        <div class="pln-week-head">Седмица ${w.no}<span>${plnDM(w.from)} – ${plnDM(w.to)}</span>
          <span class="pln-wsum">${cards.length ? `${cards.length} ${cards.length === 1 ? "заявка" : "заявки"} · <b>${erpNum(wTot)}</b> бр.` : "празна"}</span></div>
        ${cards.map(([id, idxs]) => cardHtml(oById[id], w.idx, idxs)).join("") || `<div class="pln-empty">пусни заявка тук</div>`}
      </div>`; }).join("")}
    </div>`;

  const rr = () => erpPlanningView(v, onBack);
  const moveCard = (id, from, to) => {
    placedOf(id).forEach(k => { if (PLN_LINES[k] === from || from == null) PLN_LINES[k] = to; });
  };
  v.querySelector("#pln-back").addEventListener("click", () => (typeof onBack === "function" ? onBack() : erpRenderCustomerOrders()));
  v.querySelectorAll("[data-folder]").forEach(el => el.addEventListener("click", () => {
    const c = el.dataset.folder;
    if (PLN_OPEN.has(c)) PLN_OPEN.delete(c); else PLN_OPEN.add(c);
    rr();
  }));
  v.querySelectorAll("[data-order]").forEach(el => {
    el.addEventListener("dblclick", () => {
      const id = el.dataset.order;
      if (!inPlan(id)) { linesOf(oById[id]).forEach(x => { PLN_LINES[id + "¦" + x.i] = 0; }); rr(); }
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
  });
  v.querySelectorAll("[data-unplace]").forEach(el => el.addEventListener("click", ev => {
    ev.stopPropagation();
    const [id, w] = el.dataset.unplace.split("¦");
    placedOf(id).forEach(k => { if (PLN_LINES[k] === Number(w)) delete PLN_LINES[k]; });
    if (PLN_SEL === el.dataset.unplace) PLN_SEL = null;
    rr();
  }));
  // ✕ на отделен продукт: за СЛЕДВАЩАТА седмица (доставка на части).
  v.querySelectorAll("[data-lx]").forEach(el => el.addEventListener("click", ev => {
    ev.stopPropagation();
    const [id, idx, w] = el.dataset.lx.split("¦");
    if (Number(w) < LAST) PLN_LINES[id + "¦" + idx] = Number(w) + 1;
    rr();
  }));
  v.querySelectorAll("[data-wsave]").forEach(el => el.addEventListener("click", () =>
    alert("ЧЕРНОВА: запазването още не е пуснато нарочно — първо се одобрява дизайнът.\nЩом кажеш, ще го свържа както му е редът: със снимка на данните преди записа и бутон „↩ Върни“.")));
  v.querySelectorAll("[data-wprint]").forEach(el => el.addEventListener("click", () => {
    const wi = Number(el.dataset.wprint);
    const groups = [...weekCards[wi].entries()].map(([id, idxs]) => {
      const o = oById[id];
      return {
        no: String(o.ourNo || "—"), client: o.clientName || "—",
        dest: plnDest(o), deadline: o.deadline ? erpDMY(o.deadline) : "", status: o.status || "",
        items: idxs.map(i => { const l = (o.lines || [])[i] || {}; return { name: String(l.name || l.code || "—"), qty: erpNum(lineQty(l)) }; }),
        tot: erpNum(idxs.reduce((s, i) => s + lineQty((o.lines || [])[i]), 0)),
      };
    });
    plnPrintWeek(weeks[wi], groups);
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
      else if (d.startsWith("o:")) { const id = d.slice(2); if (oById[id]) linesOf(oById[id]).forEach(x => { if (PLN_LINES[id + "¦" + x.i] == null) PLN_LINES[id + "¦" + x.i] = wi; }); }
      PLN_SEL = null;
      rr();
    });
  });
}
