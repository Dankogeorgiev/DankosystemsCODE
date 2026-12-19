/* Данко Системс — Ценови листи по клиенти.
   Всеки клиент има собствена листа: наш продукт -> как го нарича клиентът + цена.
   Пази се в app_config (id=pricelist_<clientId>), без нов SQL.
   Ползва се за авто-цена и клиентско име при „Заявки от клиенти". */

let PL_CLIENT = null;     // { id, company } — избраният клиент
let PL_ENTRIES = null;    // { [productId]: { cname, price, currency } }
let PL_NEXT = null;       // НОВАТА листа: { from: "2027-01-01", entries: { pid: цена } } (Данко, 03.12.2026)
let PL_CACHE = null;      // clientId -> data (за интеграция в заявките)
let PL_TERM = "";
let PL_STATS = null;      // периодичност по код/продукт (от историята на заявките)
let PL_PENDING = "";      // клиент за авто-отваряне (бутонът 💲 от формата на заявка)

// Отваря Ценовите листи направо на листата на клиент (от формата на заявка).
function erpPLOpenFor(clientName) {
  PL_PENDING = String(clientName || "").trim();
  if (typeof erpSetTab === "function") erpSetTab("pricelists", true);
}

/* ---------- Периодичност: колко често и по колко поръчва клиентът ----------
   От историята на ЗАЯВКИТЕ: медиана на интервалите между заявките за всеки
   код + типично количество (медиана) → очаквана дата на следващата заявка. */
async function erpPLStats(clientName) {
  try { if ((typeof erpCOList === "undefined" || !erpCOList) && typeof erpLoadCustomerOrders === "function") await erpLoadCustomerOrders(); } catch (e) {}
  const list = (typeof erpCOList !== "undefined" && erpCOList) || [];
  const cn = String(clientName || "").trim().toLowerCase();
  const ev = {};
  list.forEach(o => {
    if (String(o.clientName || "").trim().toLowerCase() !== cn) return;
    const d = o.date; if (!d) return;
    (o.lines || []).forEach(l => {
      const q = erpToNum(l.qty) || 0; if (!q) return;
      [l.productId != null ? "p" + l.productId : null, l.code ? "c" + String(l.code).trim().toLowerCase() : null]
        .filter(Boolean).forEach(k => { (ev[k] = ev[k] || []).push({ d, q }); });
    });
  });
  const med = a => { const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const out = {};
  Object.keys(ev).forEach(k => {
    const rows = ev[k].sort((a, b) => String(a.d).localeCompare(String(b.d)));
    const n = rows.length, last = rows[n - 1].d;
    const qty = Math.round(med(rows.map(r => r.q)));
    if (n < 2) { out[k] = { n, last, qty }; return; }
    const gaps = [];
    for (let i = 1; i < n; i++) { const g = Math.round((new Date(rows[i].d) - new Date(rows[i - 1].d)) / 864e5); if (g > 0) gaps.push(g); }
    if (!gaps.length) { out[k] = { n, last, qty }; return; }
    const per = Math.round(med(gaps));
    out[k] = { n, last, qty, per, next: new Date(new Date(last).getTime() + per * 864e5).toISOString().slice(0, 10) };
  });
  return out;
}
function erpPLStatFor(pid, code) {
  if (!PL_STATS) return null;
  return PL_STATS["p" + pid] || (code ? PL_STATS["c" + String(code).trim().toLowerCase()] : null) || null;
}
function erpPLNextBadge(stat) {
  const days = Math.round((new Date(stat.next) - new Date(new Date().toISOString().slice(0, 10))) / 864e5);
  const dmy = (typeof erpDMY === "function") ? erpDMY(stat.next) : stat.next;
  if (days < 0) return `<span class="erp-co-status" style="background:#fef3c7;color:#92400e" title="Според ритъма на клиента заявката е закъсняла">⏰ очаквана от ${dmy} (${-days} дни)</span>`;
  if (days <= 14) return `<span class="erp-co-status" style="background:#dcfce7;color:#166534">📅 ок. ${dmy} (след ${days} дни)</span>`;
  return `<span class="erp-muted">ок. ${dmy}</span>`;
}

/* ---------- Съхранение ---------- */
async function erpPLLoad(clientId) {
  try { const { data } = await sb.from("app_config").select("data").eq("id", "pricelist_" + clientId).maybeSingle(); return (data && data.data) || null; }
  catch (e) { return null; }
}
async function erpPLSave(clientId, clientName, entries, next) {
  // next = НОВАТА листа ({from, entries}) — подава се винаги, когато я има,
  // за да не се губи при автоматичните обновявания от фактури/импорт.
  const data = { clientId, clientName, entries };
  if (next && next.entries && Object.keys(next.entries).length) data.next = { from: next.from || "2027-01-01", entries: next.entries };
  const { error } = await sb.from("app_config").upsert({ id: "pricelist_" + clientId, data, updated_at: new Date().toISOString() });
  if (error) { alert("Грешка при запис: " + error.message); return false; }
  PL_CACHE = null;   // да се презареди кешът при следваща заявка
  return true;
}
async function erpPLAllRows() {
  try { const { data } = await sb.from("app_config").select("id,data").like("id", "pricelist_%"); return data || []; }
  catch (e) { return []; }
}
async function erpPLEnsureCache() {
  if (PL_CACHE) return PL_CACHE;
  PL_CACHE = {};
  const rows = await erpPLAllRows();
  rows.forEach(r => { const d = r.data || {}; if (d.clientId != null) PL_CACHE[String(d.clientId)] = d; });
  return PL_CACHE;
}
// Интеграция: намира записа за клиент+продукт (по id, после по име).
function erpPriceListEntry(clientId, clientName, productId) {
  if (!PL_CACHE) return null;
  let d = (clientId != null) ? PL_CACHE[String(clientId)] : null;
  if (!d && clientName) { const n = String(clientName).trim().toLowerCase(); d = Object.values(PL_CACHE).find(x => String(x.clientName || "").trim().toLowerCase() === n); }
  if (!d || !d.entries) return null;
  const e = d.entries[String(productId)] || d.entries[productId] || null;
  // НОВАТА листа (увеличението): щом датата ѝ на влизане в сила е дошла,
  // новата цена ПЕЧЕЛИ — новите заявки влизат с нея (Данко, 03.12.2026).
  const nx = d.next;
  if (nx && nx.entries && nx.from && new Date().toISOString().slice(0, 10) >= String(nx.from)) {
    const np = erpToNum(nx.entries[String(productId)] != null ? nx.entries[String(productId)] : nx.entries[productId]) || 0;
    if (np > 0) return Object.assign({}, e || { cname: "" }, { price: np, currency: "EUR" });
  }
  return e;
}

/* ---------- Авто-попълване от издадените фактури ----------
   Всяка ИЗДАДЕНА фактура (обикновена/дебитно; проформите и кредитните не)
   обновява ценовата листа на клиента: продукт → последната фактурирана цена
   (+ клиентският код от реда, ако листата няма клиентско име). Ръчно
   въведените клиентски имена НЕ се пипат — само цената се опреснява. */
function erpPLLineProductId(l) {
  if (l && l.productId) return String(l.productId);
  if (l && l.code && typeof ERP !== "undefined" && (ERP.products || []).length) {
    const p = ERP.products.find(x => String(x.code || "") === String(l.code).trim());
    if (p) return String(p.id);
  }
  return null;
}
// Слива редовете на една фактура в entries; връща броя реални промени.
function erpPLMergeInvoice(entries, o) {
  let changed = 0;
  const cur = o.currency || "EUR";
  (o.lines || []).forEach(l => {
    const price = erpToNum(l.unitPrice) || 0;
    if (!(price > 0)) return;
    const pid = erpPLLineProductId(l);
    if (!pid) return;
    const e = entries[pid] || {};
    const ne = { cname: e.cname || l.clientCode || "", price, currency: cur };
    if (!entries[pid] || Number(e.price) !== price || (e.currency || "EUR") !== cur || (e.cname || "") !== ne.cname) changed++;
    entries[pid] = ne;
  });
  return changed;
}
function erpPLInvClient(o, clients) {
  if (o.clientId != null) { const c = clients.find(x => String(x.id) === String(o.clientId)); if (c) return c; }
  const nm = String((o.client && o.client.name) || "").trim().toLowerCase();
  return nm ? clients.find(x => String(x.company || "").trim().toLowerCase() === nm) || null : null;
}
// Кука при издаване на фактура (вика се от erpInvIssue).
async function erpPLApplyInvoice(o) {
  if (!o || !o.docNo || o.kind === "proforma" || o.kind === "credit" || !(o.lines || []).length) return;
  const clients = await erpLoadClients();
  const c = erpPLInvClient(o, clients);
  if (!c) return;
  const d = await erpPLLoad(c.id);
  const entries = (d && d.entries) || {};
  if (erpPLMergeInvoice(entries, o) > 0) await erpPLSave(c.id, c.company, entries, d && d.next);
}
/* Първоначално зареждане: минава ВСИЧКИ вече издадени фактури хронологично
   (по-новата цена печели) и попълва листите. Идемпотентно — може да се пуска
   многократно; пуска се само веднъж автоматично (маркер pricelist_backfill). */
async function erpPLBackfillFromInvoices(statusEl) {
  const say = t => { if (statusEl) statusEl.textContent = t; };
  try { await erpEnsureLoaded(); } catch (e) {}
  if (typeof erpInvoices === "undefined" || !erpInvoices) { try { await erpLoadInvoices(); } catch (e) { return null; } }
  const clients = await erpLoadClients();
  const inv = (erpInvoices || [])
    .filter(o => o.docNo && o.kind !== "proforma" && o.kind !== "credit" && (o.lines || []).length)
    .sort((a, b) => String(a.issueDate || a.date || "").localeCompare(String(b.issueDate || b.date || "")));
  const byClient = {};
  inv.forEach(o => { const c = erpPLInvClient(o, clients); if (c) (byClient[c.id] = byClient[c.id] || { c, list: [] }).list.push(o); });
  let clientsTouched = 0, entriesSet = 0, invUsed = 0;
  const keys = Object.keys(byClient);
  for (let i = 0; i < keys.length; i++) {
    const { c, list } = byClient[keys[i]];
    say(`Зареждам цените от фактурите… ${i + 1}/${keys.length} (${c.company})`);
    const d = await erpPLLoad(c.id);
    const entries = (d && d.entries) || {};
    let changed = 0;
    list.forEach(o => { changed += erpPLMergeInvoice(entries, o); invUsed++; });
    if (changed) { const ok = await erpPLSave(c.id, c.company, entries, d && d.next); if (ok) { clientsTouched++; entriesSet += changed; } }
  }
  return { clientsTouched, entriesSet, invUsed, clientsAll: keys.length };
}

/* ---------- Екран ---------- */
async function erpRenderPriceLists() {
  try { await erpEnsureLoaded(); }
  catch (e) { erpView().innerHTML = `<div class="erp-error"><h3>Грешка</h3><p>${escapeHtml(e.message || String(e))}</p></div>`; return; }
  const clients = await erpLoadClients();
  const v = erpView();
  v.innerHTML = `
    <div class="erp-head-row"><h3 class="erp-h">💲 Ценови листи по клиенти</h3></div>
    <p class="hint">Всеки клиент има своя листа: за всеки наш продукт — <b>как го нарича клиентът</b> и <b>на каква цена</b>.
      Използва се автоматично при „Заявки от клиенти" (попълва цена и клиентско име).</p>
    <div class="erp-toolbar">
      <label class="erp-inline">Клиент
        <input type="text" id="pl-client" list="pl-clients" placeholder="избери клиент" value="${escapeAttr(PL_CLIENT ? PL_CLIENT.company : "")}" autocomplete="off" />
        <datalist id="pl-clients">${clients.map(c => `<option value="${escapeAttr(c.company || "")}"></option>`).join("")}</datalist>
      </label>
      <button class="btn btn-small" id="pl-frominv" title="Минава всички издадени фактури и опреснява цените по клиенти (по-новата фактура печели). Клиентските имена не се пипат.">⟳ Обнови от фактурите</button>
      <span id="pl-status" class="erp-muted"></span>
    </div>
    <div id="pl-clientlist" class="hint" style="line-height:2"></div>
    <div id="pl-body"></div>`;
  const ci = v.querySelector("#pl-client");
  ci.addEventListener("change", () => erpPLPickClient(ci.value, clients));
  ci.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); erpPLPickClient(ci.value, clients); } });
  // Списъкът на клиентите, за които ВЕЧЕ има цени — клик отваря листата им.
  const renderClientList = async () => {
    const host = v.querySelector("#pl-clientlist"); if (!host) return;
    const rows = await erpPLAllRows();
    const items = rows.map(r => (r.data || {}))
      .map(d => ({ name: d.clientName || "", n: Object.keys(d.entries || {}).length }))
      .filter(x => x.name && x.n > 0)
      .sort((a, b) => a.name.localeCompare(b.name, "bg"));
    // СПИСЪК по азбучен ред, в колони (Данко, 03.12.2026) — чете се отгоре надолу.
    host.innerHTML = items.length
      ? `📋 <b>Клиенти с готови цени (${items.length}):</b><div style="columns:4 240px;column-gap:18px;margin-top:6px">` + items.map(x => `<div style="break-inside:avoid"><button type="button" class="btn btn-small" data-plc="${escapeAttr(x.name)}" title="${x.n} продукта с цена — клик отваря листата" style="width:100%;text-align:left;margin:1px 0">${escapeHtml(x.name)} <span class="erp-muted">(${x.n})</span></button></div>`).join("") + `</div>`
      : `<span class="erp-muted">Още няма клиенти с попълнени цени — натисни „⟳ Обнови от фактурите".</span>`;
    host.querySelectorAll("[data-plc]").forEach(b => b.addEventListener("click", () => {
      ci.value = b.dataset.plc;
      erpPLPickClient(b.dataset.plc, clients);
    }));
  };
  renderClientList();
  const runBackfill = async () => {
    const st = document.getElementById("pl-status");
    const btn = document.getElementById("pl-frominv"); if (btn) btn.disabled = true;
    const r = await erpPLBackfillFromInvoices(st);
    if (btn) btn.disabled = false;
    if (st) st.textContent = r ? `✓ От ${r.invUsed} фактури: ${r.entriesSet} цени обновени при ${r.clientsTouched} клиенти.` : "⚠ Фактурите не се заредиха.";
    if (PL_CLIENT) { const d = await erpPLLoad(PL_CLIENT.id); PL_ENTRIES = (d && d.entries) || {}; erpPLRenderGrid(); }
    renderClientList();
    return r;
  };
  v.querySelector("#pl-frominv").addEventListener("click", runBackfill);
  if (PL_CLIENT && PL_ENTRIES) {
    erpPLRenderGrid();
    // Периодичността се дозарежда (заявките може още да не са в паметта).
    erpPLStats(PL_CLIENT.company).then(s => { PL_STATS = s; erpPLRenderGrid(); }).catch(() => {});
  }
  else v.querySelector("#pl-body").innerHTML = `<p class="report-empty">Избери клиент, за да видиш/съставиш неговата ценова листа.</p>`;
  // ЕДНОКРАТНО: първото отваряне зарежда листите от вече издадените фактури.
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "pricelist_backfill").maybeSingle();
    if (!(data && data.data && data.data.done)) {
      const r = await runBackfill();
      if (r) await sb.from("app_config").upsert({ id: "pricelist_backfill", data: { done: true, at: new Date().toISOString(), ...r }, updated_at: new Date().toISOString() });
    }
  } catch (e) { /* при грешка ще опита при следващо отваряне */ }
  // Дошли от „💲 Ценова листа“ във формата на заявка → отваряме клиента направо.
  if (PL_PENDING) { const nm = PL_PENDING; PL_PENDING = ""; ci.value = nm; erpPLPickClient(nm, clients); }
}

async function erpPLPickClient(name, clients) {
  clients = clients || await erpLoadClients();
  const c = (clients || []).find(x => (x.company || "") === name);
  const st = document.getElementById("pl-status");
  if (!c) { if (st) st.textContent = name ? "Няма такъв клиент в Клиенти/Доставчици." : ""; return; }
  if (st) st.textContent = "Зареждане…";
  PL_CLIENT = c;
  const d = await erpPLLoad(c.id);
  PL_ENTRIES = (d && d.entries) || {};
  PL_NEXT = (d && d.next) ? { from: d.next.from || "2027-01-01", entries: { ...(d.next.entries || {}) } } : { from: "2027-01-01", entries: {} };
  try { PL_STATS = await erpPLStats(c.company); } catch (e) { PL_STATS = null; }
  if (st) st.textContent = "";
  erpPLRenderGrid();
}

// Прочита текущите редакции от таблицата в PL_ENTRIES/PL_NEXT (за да не се
// губят при пре-рисуване). Клиентското име и валутата вече не са на екрана,
// но се ПАЗЯТ в данните (клиентското име се ползва от заявките).
function erpPLCollect() {
  const host = document.getElementById("pl-body");
  if (!host || !PL_ENTRIES) return;
  const fromEl = host.querySelector("#pl-nextfrom");
  if (fromEl && PL_NEXT) PL_NEXT.from = fromEl.value || "2027-01-01";
  host.querySelectorAll("tr[data-pid]").forEach(tr => {
    const pid = tr.getAttribute("data-pid");
    const old = PL_ENTRIES[pid] || {};
    const price = erpToNum(tr.querySelector(".pl-pr").value) || 0;
    PL_ENTRIES[pid] = { cname: old.cname || "", price, currency: "EUR" };
    const npEl = tr.querySelector(".pl-npr");
    if (npEl && PL_NEXT) {
      const np = erpToNum(npEl.value) || 0;
      if (np > 0) PL_NEXT.entries[pid] = np; else delete PL_NEXT.entries[pid];
    }
  });
}

function erpPLRenderGrid() {
  const host = document.getElementById("pl-body");
  if (!host || !PL_CLIENT) return;
  if (!PL_NEXT) PL_NEXT = { from: "2027-01-01", entries: {} };
  const all = Object.keys(PL_ENTRIES).map(pid => {
    const p = ERP.prodById[pid] || ERP.prodById[Number(pid)] || {};
    const e = PL_ENTRIES[pid] || {};
    return { pid, code: p.code || "", ourName: p.name || ("#" + pid), cname: e.cname || "", price: e.price || "", nprice: PL_NEXT.entries[pid] || "" };
  });
  let list = all;
  if (PL_TERM) { const q = PL_TERM.toLowerCase(); list = all.filter(r => (r.code + " " + r.ourName + " " + r.cname).toLowerCase().includes(q)); }
  list.sort((a, b) => (a.ourName || "").localeCompare(b.ourName || "", "bg"));

  host.innerHTML = `
    <div class="erp-toolbar">
      <input type="search" id="pl-q" placeholder="търси в листата… (Enter)" value="${escapeAttr(PL_TERM)}" autocomplete="off" />
      <button class="btn btn-small" id="pl-add">+ Добави продукт</button>
      <span class="erp-count">${all.length} продукта за <b>${escapeHtml(PL_CLIENT.company || "")}</b></span>
      <button class="btn btn-small" id="pl-passport" title="Паспорт на клиента — обобщение, контакти и рекламации (същият като в Клиенти/Доставчици)">🧭 Паспорт</button>
      <button class="btn btn-small" id="pl-history" title="Изпълнените (минали) заявки на този клиент — отваря се в екрана, с „← Назад“">📜 Минали заявки</button>
      <span class="spacer"></span>
      <button class="btn btn-small" id="pl-export">⤓ Excel</button>
      <label class="btn btn-small" for="pl-import">⤴ Импортирай</label>
      <input type="file" id="pl-import" accept=".xlsx,.xls,.csv" hidden />
      <button class="btn btn-small btn-primary" id="pl-save">💾 Запази листата</button>
      <span class="save-status" id="pl-save-st"></span>
    </div>
    <div class="erp-toolbar" style="background:#fff7ec;border:1px solid #fcd34d;border-radius:10px;padding:8px 10px">
      <b>📈 Нова ценова листа</b>
      <label class="erp-inline">в сила от <input type="date" id="pl-nextfrom" value="${escapeAttr(PL_NEXT.from || "2027-01-01")}" title="От тази дата новите заявки влизат с НОВИТЕ цени. До нея важат сегашните." /></label>
      <button class="btn btn-small" id="pl-bulk" title="Попълва колоната „Нова цена" = сегашната + процент, за всички редове БЕЗ въведена нова цена (въведените на ръка не се пипат)">⚡ + % върху всички</button>
      <button class="btn btn-small" id="pl-export-new" title="Файл за клиента: код, продукт, сегашна и нова цена — пращаш го по имейл">⤓ Нови цени (файл за клиента)</button>
      <span class="erp-muted">${Object.keys(PL_NEXT.entries).length ? `попълнени нови цени: ${Object.keys(PL_NEXT.entries).length}` : "пиши в колоната „Нова цена“ или ползвай ⚡"}</span>
    </div>
    ${(() => {
      // 📅 Прогноза за планиране: кодовете, чиято следваща заявка се очаква
      // до 21 дни (или е закъсняла според ритъма на клиента).
      const today = new Date(new Date().toISOString().slice(0, 10));
      const soon = list.map(r => ({ r, s: erpPLStatFor(r.pid, r.code) }))
        .filter(x => x.s && x.s.next)
        .map(x => ({ ...x, days: Math.round((new Date(x.s.next) - today) / 864e5) }))
        .filter(x => x.days <= 21)
        .sort((a, b) => a.days - b.days).slice(0, 12);
      return soon.length ? `<div class="hint" style="line-height:1.9">📅 <b>Очаквани заявки скоро</b> (по ритъма на клиента): ${soon.map(x => `<b>${escapeHtml(x.r.code || x.r.ourName)}</b> — ${erpPLNextBadge(x.s)} · ~${erpNum(x.s.qty)} бр.`).join(" &nbsp;·&nbsp; ")}</div>` : "";
    })()}
    <table class="report-table erp-table">
      <thead><tr><th>Код</th><th>Наш продукт</th><th class="num">Цена (EUR)</th><th class="num" style="background:#fff7ec">📈 Нова цена (EUR)</th><th>Периодичност</th><th>Очаквана заявка</th><th></th></tr></thead>
      <tbody>${list.map(r => { const stat = erpPLStatFor(r.pid, r.code); return `
        <tr data-pid="${escapeAttr(r.pid)}">
          <td data-label="Код"><b>${escapeHtml(r.code)}</b></td>
          <td data-label="Наш продукт">${escapeHtml(r.ourName)}${r.cname && r.cname !== r.ourName ? `<div class="erp-muted" style="font-size:11.5px">при клиента: ${escapeHtml(r.cname)}</div>` : ""}</td>
          <td class="num" data-label="Цена"><input type="number" class="pl-pr" step="any" min="0" value="${r.price !== "" ? escapeAttr(String(r.price)) : ""}" style="width:100px" /></td>
          <td class="num" data-label="Нова цена" style="background:#fffbeb"><input type="number" class="pl-npr" step="any" min="0" value="${r.nprice !== "" ? escapeAttr(String(r.nprice)) : ""}" placeholder="—" style="width:100px" title="Новата цена, в сила от датата горе. Празно = цената не се сменя." />${(r.price && r.nprice && erpToNum(r.nprice) > 0) ? `<div class="erp-muted" style="font-size:11px">${(erpToNum(r.nprice) / erpToNum(r.price) - 1) >= 0 ? "+" : ""}${Math.round((erpToNum(r.nprice) / erpToNum(r.price) - 1) * 1000) / 10}%</div>` : ""}</td>
          <td data-label="Периодичност">${stat && stat.per ? `~на <b>${stat.per}</b> дни · ~${erpNum(stat.qty)} бр. <span class="erp-muted">(${stat.n} заявки)</span>` : (stat ? `<span class="erp-muted">${stat.n === 1 ? "само 1 заявка" : stat.n + " заявки"} · ~${erpNum(stat.qty)} бр.</span>` : '<span class="erp-muted">няма заявки</span>')}</td>
          <td data-label="Очаквана">${stat && stat.next ? erpPLNextBadge(stat) : ""}</td>
          <td><button class="btn btn-small pl-rm" title="Махни от листата">×</button></td>
        </tr>`; }).join("") || `<tr><td colspan="7" class="report-empty">Няма продукти в листата. Добави с „+ Добави продукт" или импортирай Excel.</td></tr>`}
      </tbody>
    </table>
    <p class="hint">Всички цени са в EUR без ДДС. За наливане наведнъж: свали Excel, попълни и импортирай (съвпадение по Код). Новите цени се пазят с „💾 Запази листата“ и влизат в сила автоматично от избраната дата.</p>`;

  uiSearchEnter(host.querySelector("#pl-q"), val => { erpPLCollect(); PL_TERM = val; erpPLRenderGrid(); const q = document.getElementById("pl-q"); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } });
  host.querySelector("#pl-add").addEventListener("click", () => { erpPLCollect(); erpPLAddProduct(); });
  host.querySelectorAll(".pl-rm").forEach(b => b.addEventListener("click", () => {
    erpPLCollect();
    const pid = b.closest("tr").getAttribute("data-pid");
    delete PL_ENTRIES[pid];
    erpPLRenderGrid();
  }));
  host.querySelector("#pl-export").addEventListener("click", erpPLExport);
  host.querySelector("#pl-import").addEventListener("change", e => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) erpPLImport(f); });
  host.querySelector("#pl-save").addEventListener("click", async () => {
    erpPLCollect();
    const st = document.getElementById("pl-save-st"); if (st) st.textContent = "Записва…";
    const ok = await erpPLSave(PL_CLIENT.id, PL_CLIENT.company, PL_ENTRIES, PL_NEXT);
    if (st) { st.textContent = ok ? "✓ Записано" : ""; setTimeout(() => { if (st) st.textContent = ""; }, 1500); }
  });
  const fromEl = host.querySelector("#pl-nextfrom");
  if (fromEl) fromEl.addEventListener("change", () => { if (PL_NEXT) PL_NEXT.from = fromEl.value || "2027-01-01"; });
  // ⚡ Процентно увеличение върху всички редове БЕЗ ръчно въведена нова цена.
  const bulk = host.querySelector("#pl-bulk");
  if (bulk) bulk.addEventListener("click", () => {
    const v = prompt("С колко процента да увелича цените?\n(попълва „Нова цена“ = сегашната + %, само където още няма въведена нова цена)", "5");
    if (v == null) return;
    const pct = erpToNum(v);
    if (!pct) { alert("Въведи число — напр. 5 (за +5%)."); return; }
    erpPLCollect();
    let n = 0;
    Object.keys(PL_ENTRIES).forEach(pid => {
      const cur = erpToNum((PL_ENTRIES[pid] || {}).price) || 0;
      if (!(cur > 0) || PL_NEXT.entries[pid]) return;
      PL_NEXT.entries[pid] = Math.round(cur * (1 + pct / 100) * 100) / 100;
      n++;
    });
    erpPLRenderGrid();
    alert(`✓ Попълнени ${n} нови цени (+${pct}%). Прегледай ги, поправи където трябва и натисни „💾 Запази листата“.`);
  });
  const expNew = host.querySelector("#pl-export-new");
  if (expNew) expNew.addEventListener("click", erpPLExportNewPrices);
  // 🧭 Паспорт на клиента (формата от Клиенти/Доставчици) + 📜 минали заявки.
  const pass = host.querySelector("#pl-passport");
  if (pass) pass.addEventListener("click", () => {
    erpPLCollect();
    if (typeof cliForm === "function") cliForm(PL_CLIENT.company || "");
    else alert("Паспортът не е зареден — отвори го от таба Клиенти/Доставчици.");
  });
  const hist = host.querySelector("#pl-history");
  if (hist) hist.addEventListener("click", () => { erpPLCollect(); erpPLHistoryView(); });
}

/* ---------- 📜 Минали заявки на клиента (Данко, 17.12.2026) ----------
   Справка В ЕКРАНА на Ценови листи (без изскачащ прозорец): изпълнените
   заявки на избрания клиент, с „← Назад" към листата. Редакциите по
   листата не се губят — пазят се в паметта (erpPLCollect преди отваряне). */
async function erpPLHistoryView() {
  const host = document.getElementById("pl-body");
  if (!host || !PL_CLIENT) return;
  host.innerHTML = `<p class="erp-muted">Зареждане на заявките…</p>`;
  try { if ((typeof erpCOList === "undefined" || !erpCOList) && typeof erpLoadCustomerOrders === "function") await erpLoadCustomerOrders(); } catch (e) {}
  const cn = String(PL_CLIENT.company || "").trim().toLowerCase();
  const doneish = o => (typeof erpCODoneish === "function") ? erpCODoneish(o) : ((o.status || "") === "завършена");
  const done = (((typeof erpCOList !== "undefined" && erpCOList) || [])
    .filter(o => String(o.clientName || "").trim().toLowerCase() === cn && doneish(o)))
    .sort((a, b) => String(b.closedAt || b.date || "").localeCompare(String(a.closedAt || a.date || "")));
  const dmy = d => (typeof erpDMY === "function" && d) ? erpDMY(d) : (d || "—");
  host.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="pl-hist-back">← Назад към листата</button>
      <span class="erp-count">📜 ${done.length} изпълнени заявки на <b>${escapeHtml(PL_CLIENT.company || "")}</b></span>
    </div>
    <table class="report-table erp-table">
      <thead><tr><th>Наш №</th><th>Клиентски №</th><th>Получена</th><th>Приключена</th><th>Продукти</th><th></th></tr></thead>
      <tbody>${done.map(o => `
        <tr>
          <td data-label="Наш №"><b>${escapeHtml(o.ourNo || "—")}</b></td>
          <td data-label="Клиентски №">${escapeHtml(o.clientNo || "—")}</td>
          <td data-label="Получена">${dmy(o.date)}</td>
          <td data-label="Приключена">${dmy((o.closedAt || "").slice(0, 10) || o.date)}</td>
          <td data-label="Продукти">${(o.lines || []).filter(l => (erpToNum(l.qty) || 0) > 0).map(l => {
            const q = erpToNum(l.qty) || 0, dl = Math.min(Math.max(0, Number(l.delivered) || 0), q);
            return `<div><b>${escapeHtml(l.code || "")}</b> ${escapeHtml(l.name || "")} — ${dl < q ? `доставени ${erpNum(dl)} от ${erpNum(q)}` : erpNum(q)} бр.</div>`;
          }).join("") || `<span class="erp-muted">няма редове</span>`}</td>
          <td class="erp-row-actions"><button class="btn btn-small" data-open="${escapeAttr(o.id)}">Отвори →</button></td>
        </tr>`).join("") || `<tr><td colspan="6" class="report-empty">Този клиент още няма изпълнени заявки.</td></tr>`}
      </tbody>
    </table>
    <p class="hint">Тук са заявките, които са приключени или изцяло доставени. „Отвори →" показва самата заявка в таба Заявки от клиенти.</p>`;
  host.querySelector("#pl-hist-back").addEventListener("click", () => erpPLRenderGrid());
  host.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => { if (typeof erpOpenCO === "function") erpOpenCO(b.dataset.open); }));
}

/* Файлът за клиента: код, продукт (клиентското име, ако има), сегашна и
   НОВА цена + от коя дата важи. Праща се по имейл на клиента. */
function erpPLExportNewPrices() {
  if (typeof XLSX === "undefined") { alert("Excel библиотеката не е заредена."); return; }
  erpPLCollect();
  const ids = Object.keys(PL_NEXT.entries).filter(pid => erpToNum(PL_NEXT.entries[pid]) > 0);
  if (!ids.length) { alert("Няма въведени нови цени — попълни колоната „Нова цена“ или ползвай „⚡ + % върху всички“."); return; }
  const fromDmy = (typeof erpDMY === "function") ? erpDMY(PL_NEXT.from) : PL_NEXT.from;
  const rows = ids.map(pid => {
    const p = ERP.prodById[pid] || ERP.prodById[Number(pid)] || {};
    const e = PL_ENTRIES[pid] || {};
    return {
      "Код": p.code || "", "Продукт": e.cname || p.name || "",
      "Цена до момента (EUR)": erpToNum(e.price) || "",
      [`Нова цена от ${fromDmy} (EUR)`]: erpToNum(PL_NEXT.entries[pid]),
    };
  }).sort((a, b) => String(a["Продукт"]).localeCompare(String(b["Продукт"]), "bg"));
  const ws = XLSX.utils.json_to_sheet(rows);
  ws["!cols"] = [{ wch: 12 }, { wch: 42 }, { wch: 20 }, { wch: 24 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Нови цени");
  XLSX.writeFile(wb, `novi-ceni-${(PL_CLIENT.company || "klient").replace(/[^\wа-яА-Я -]/g, "").slice(0, 40)}-ot-${PL_NEXT.from}.xlsx`);
}

function erpPLAddProduct() {
  const { wrap, close } = erpDialog(`
    <h3>Добави продукт в листата</h3>
    <input type="search" id="pl-pp-q" placeholder="търси код или име…" autocomplete="off" />
    <div id="pl-pp-list" class="erp-lp-list"></div>
    <div class="erp-dialog-actions"><button class="btn" id="pl-pp-cancel">Затвори</button></div>`);
  const listEl = wrap.querySelector("#pl-pp-list");
  const render = q => {
    q = (q || "").toLowerCase().trim();
    let list = ERP.products.slice();
    if (q) list = list.filter(p => ((p.code || "") + " " + (p.name || "")).toLowerCase().includes(q));
    list.sort((a, b) => (a.name || "").localeCompare(b.name || "", "bg"));
    listEl.innerHTML = list.slice(0, 80).map(p =>
      `<button type="button" class="erp-lp-item" data-id="${p.id}"><b>${escapeHtml(p.code || "")}</b> ${escapeHtml(p.name || "")} ${PL_ENTRIES[p.id] || PL_ENTRIES[String(p.id)] ? '<span class="erp-muted">· вече в листата</span>' : ""}</button>`).join("")
      || `<p class="report-empty">Няма съвпадения.</p>`;
    listEl.querySelectorAll(".erp-lp-item").forEach(b => b.addEventListener("click", () => {
      const p = ERP.prodById[Number(b.dataset.id)];
      if (!PL_ENTRIES[p.id] && !PL_ENTRIES[String(p.id)]) PL_ENTRIES[p.id] = { cname: "", price: 0, currency: "EUR" };
      close(); erpPLRenderGrid();
    }));
  };
  render("");
  wrap.querySelector("#pl-pp-q").addEventListener("input", e => render(e.target.value));
  wrap.querySelector("#pl-pp-cancel").addEventListener("click", close);
}

/* ---------- Excel ---------- */
function erpPLExport() {
  if (typeof XLSX === "undefined") { alert("Excel библиотеката не е заредена."); return; }
  erpPLCollect();
  const HEAD = ["Код", "Наш продукт", "Име при клиента", "Цена", "Валута"];
  const rows = Object.keys(PL_ENTRIES).map(pid => {
    const p = ERP.prodById[pid] || ERP.prodById[Number(pid)] || {};
    const e = PL_ENTRIES[pid] || {};
    return { "Код": p.code || "", "Наш продукт": p.name || "", "Име при клиента": e.cname || "", "Цена": e.price || 0, "Валута": e.currency || "EUR" };
  }).sort((a, b) => (a["Наш продукт"] || "").localeCompare(b["Наш продукт"] || "", "bg"));
  const ws = XLSX.utils.json_to_sheet(rows, { header: HEAD });
  ws["!cols"] = [{ wch: 12 }, { wch: 36 }, { wch: 36 }, { wch: 10 }, { wch: 8 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Ценова листа");
  XLSX.writeFile(wb, `cenova-lista-${(PL_CLIENT.company || "клиент").replace(/[^\wа-яА-Я -]/g, "").slice(0, 40)}.xlsx`);
}

async function erpPLImport(file) {
  if (typeof XLSX === "undefined") { alert("Excel библиотеката не е заредена."); return; }
  let rows;
  try {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
  } catch (e) { alert("Не мога да прочета файла: " + (e.message || e)); return; }
  if (!rows.length) { alert("Файлът е празен."); return; }
  const keys = Object.keys(rows[0]);
  const find = subs => keys.find(k => subs.some(s => k.toLowerCase().includes(s)));
  const codeKey = find(["код"]);
  const cnameKey = find(["име при клиента", "клиентско", "име на клиента"]) || find(["име"]);
  const priceKey = find(["цена", "price"]);
  const curKey = find(["валута", "currency"]);
  if (!codeKey) { alert("Не намирам колона Код. Ползвай сваления шаблон."); return; }

  const byCode = {};
  ERP.products.forEach(p => { if (p.code) byCode[String(p.code).trim().toLowerCase()] = p; });
  let set = 0; const unknown = [];
  rows.forEach(r => {
    const code = String(r[codeKey] || "").trim().toLowerCase();
    if (!code) return;
    const p = byCode[code];
    if (!p) { unknown.push(r[codeKey]); return; }
    const cname = cnameKey ? String(r[cnameKey] || "").trim() : "";
    const price = priceKey ? erpToNum(r[priceKey]) || 0 : 0;
    const currency = curKey ? (String(r[curKey] || "").toUpperCase().includes("BGN") ? "BGN" : "EUR") : "EUR";
    if (!cname && !(price > 0)) return;
    PL_ENTRIES[p.id] = { cname, price, currency };
    set++;
  });
  if (!set) { alert("Няма разпознати редове (провери колоната Код)." + (unknown.length ? "\nНенамерени: " + unknown.slice(0, 15).join(", ") : "")); return; }
  const ok = await erpPLSave(PL_CLIENT.id, PL_CLIENT.company, PL_ENTRIES, PL_NEXT);
  erpPLRenderGrid();
  alert(`Готово! Записани ${set} реда в листата на ${PL_CLIENT.company}.` + (unknown.length ? `\nНенамерени по код: ${unknown.length}` : "") + (ok ? "" : "\n⚠ Запис в базата не мина."));
}
