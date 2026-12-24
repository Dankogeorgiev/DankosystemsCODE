/* Данко Системс — ЕРП екрани „Продукти" (себестойност) и „Чака рецепта".
   Таблица от v_product_cost; клик върху продукт → рецепта-дърво (erp-recipes.js). */

let erpProdSearch = "";
let erpProdFilter = "all"; // all | top | article | semi

// „Краен продукт" (кодът, който реално вкарваме във фактурата) = продукт, който
// НЕ се влага като детайл/възел в ничия друга рецепта — т.е. коренът на сглобката.
// Това е структурният, надежден сигнал (за разлика от is_semifinished, който е
// импортна догадка). ERP.childIds се сглобява веднъж в erpLoadAll.
function erpIsTopProduct(p) {
  return !!(p && !(ERP.childIds && ERP.childIds.has(Number(p.id))));
}

let erpProdClient = "";   // филтър по клиент-собственик („" = всички, „__none" = без собственик)

// Различните клиенти-собственици (за падащия филтър).
function erpProdOwners() {
  return [...new Set((ERP.products || []).map(p => (p.owner_client || "").trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "bg"));
}

// Кой клиент е поръчвал/купувал даден продукт (от историята на заявките и
// продажбите) → ERP._prodHist[productId] = [имена на клиенти]. Ползва се за
// авто-попълване на собственика и за маркера „споделен / поръчван и от".
async function erpLoadProdHist() {
  const map = {};
  const add = (pid, cn) => { pid = Number(pid); cn = (cn || "").trim(); if (!pid || !cn) return; (map[pid] = map[pid] || new Set()).add(cn); };
  try { if (typeof erpLoadCustomerOrders === "function") await erpLoadCustomerOrders(); } catch (e) {}
  ((typeof erpCOList !== "undefined" && erpCOList) || []).forEach(o => (o.lines || []).forEach(l => add(l.productId, o.clientName)));
  try { if (typeof erpLoadSales === "function") await erpLoadSales(); } catch (e) {}
  ((typeof erpSales !== "undefined" && erpSales) || []).forEach(s => (s.lines || []).forEach(l => { if ((l.itemKind || "product") === "product") add(l.refId, s.clientName); }));
  ERP._prodHist = {}; Object.keys(map).forEach(k => { ERP._prodHist[k] = [...map[k]]; });
  return ERP._prodHist;
}

// Клетка „Клиент" за списъка: показва собственика; ако няма — предложение от
// историята (един клиент) или „споделен" (няколко). Собственикът е само етикет —
// НЕ ограничава кой може да поръча продукта.
function erpOwnerCell(p) {
  const owner = (p.owner_client || "").trim();
  const hist = (ERP._prodHist && ERP._prodHist[p.id]) || [];
  if (owner) {
    const others = hist.filter(c => c !== owner);
    const extra = others.length ? ` <span class="erp-owner-extra" title="Поръчван и от: ${escapeAttr(others.join(", "))}">+${others.length}</span>` : "";
    return `<b>${escapeHtml(owner)}</b>${extra}`;
  }
  if (hist.length === 1) return `<span class="erp-owner-sugg" title="Предложение от историята — потвърди с ✎">${escapeHtml(hist[0])} <span class="erp-muted">(?)</span></span>`;
  if (hist.length > 1) return `<span class="erp-owner-shared" title="Поръчван от: ${escapeAttr(hist.join(", "))}">споделен (${hist.length})</span>`;
  return `<span class="erp-muted">—</span>`;
}

// Авто-попълване на собственика от историята: продукт, поръчван от ТОЧНО един
// клиент → собственик = той (само ако още няма собственик). Поръчван от няколко →
// остава „споделен" (не гадаем). Продуктите се пипат само там, където е сигурно.
async function erpFillProductClients() {
  if (ERP.hasOwnerClient === false) { alert(`Полето „клиент-собственик" още не е налично в базата.\nПусни веднъж в Supabase (SQL Editor):\n\nalter table products add column if not exists owner_client text;`); return; }
  await erpLoadProdHist();
  const toSet = [];
  (ERP.products || []).forEach(p => {
    if ((p.owner_client || "").trim()) return;
    const hist = ERP._prodHist[p.id] || [];
    if (hist.length === 1) toSet.push({ id: p.id, client: hist[0] });
  });
  const shared = (ERP.products || []).filter(p => !(p.owner_client || "").trim() && (ERP._prodHist[p.id] || []).length > 1).length;
  if (!toSet.length) { alert(`Няма какво да попълня автоматично.${shared ? "\n" + shared + " продукта са поръчвани от няколко клиента — остават споделени (задай собственик ръчно)." : ""}`); erpRenderProducts(); return; }
  if (!confirm(`Ще задам клиент-собственик на ${toSet.length} продукта (поръчвани от точно ЕДИН клиент).\n${shared} продукта са поръчвани от няколко клиента — остават без собственик („споделени").\nВече зададените собственици не се пипат.\n\nПродължавам?`)) { erpRenderProducts(); return; }
  let ok = 0;
  for (const it of toSet) {
    const { error } = await sb.from("products").update({ owner_client: it.client }).eq("id", it.id);
    if (!error) { ok++; const p = ERP.prodById[it.id]; if (p) p.owner_client = it.client; }
  }
  alert(`Готово. Попълнени ${ok} от ${toSet.length}.` + (shared ? `\n${shared} „споделени" (няколко клиента) — задай ги ръчно при нужда.` : ""));
  erpRenderProducts();
}

/* ---------- „Къде се влага?" — обратна справка по рецептите ----------
   За възел/детайл показва: (1) в кои продукти се влага ДИРЕКТНО (с бройка за
   1 родител) и (2) до кои КРАЙНИ продукти стига по веригата (с общата бройка
   за 1 краен, сумирана по всички пътища). Пример: „заготовка потапящ" + различни
   крака → различни крайни механизми. */
function erpWhereUsedData(pid) {
  pid = Number(pid);
  const byChild = {};
  (ERP.lines || []).forEach(l => {
    if (l.child_product_id) (byChild[l.child_product_id] = byChild[l.child_product_id] || []).push({ pid: Number(l.product_id), per: Number(l.quantity) || 1 });
  });
  const direct = (byChild[pid] || []).slice();
  const tops = {};   // краен продукт -> общо бройки от pid за 1 бр. краен
  (function up(id, mult, seen) {
    const parents = byChild[id] || [];
    if (!parents.length) { if (id !== pid) tops[id] = (tops[id] || 0) + mult; return; }
    parents.forEach(pe => {
      if (seen.has(pe.pid)) return;   // защита от цикли
      up(pe.pid, mult * pe.per, new Set([...seen, pe.pid]));
    });
  })(pid, 1, new Set([pid]));
  return { direct, tops };
}

function erpWhereUsedDialog(prefPid) {
  const { wrap, close } = erpDialog(`
    <h3>🔎 Къде се влага?</h3>
    <label>Възел / детайл<input type="search" id="wu-q" placeholder="търси по код или име…" autocomplete="off" /></label>
    <div id="wu-list"></div>
    <div id="wu-res"></div>
    <div class="erp-dialog-actions"><button class="btn" id="wu-close">Затвори</button></div>`);
  wrap.querySelector("#wu-close").addEventListener("click", close);
  const listEl = wrap.querySelector("#wu-list"), resEl = wrap.querySelector("#wu-res"), qEl = wrap.querySelector("#wu-q");

  const prodLine = (p, extra) => `<b>${escapeHtml(p.code || "")}</b> ${escapeHtml(p.name || "")}${extra || ""}`;
  const showResult = pid => {
    const p = ERP.prodById[pid] || {};
    const { direct, tops } = erpWhereUsedData(pid);
    const row = (id, txt) => `<div class="erp-clickable wu-row" data-goto="${id}" style="padding:5px 8px;border-bottom:1px dashed var(--line,#e2e8f0)">${txt}</div>`;
    const topIds = Object.keys(tops).sort((a, b) => (tops[b] - tops[a]) || ((ERP.prodById[a] || {}).name || "").localeCompare((ERP.prodById[b] || {}).name || "", "bg"));
    resEl.innerHTML = `
      <p style="margin:10px 0 6px">🔩 ${prodLine(p)} <span class="erp-muted">— влага се в:</span></p>
      <h4 class="erp-group-head" style="margin:6px 0 2px">Директно (${direct.length})</h4>
      ${direct.length ? direct.map(d => { const pp = ERP.prodById[d.pid] || {}; return row(d.pid, prodLine(pp, ` <span class="erp-muted">× ${erpNum(d.per)} бр. за 1</span>`)); }).join("") : `<p class="erp-muted" style="margin:2px 0 6px">Никъде — не участва в ничия рецепта.</p>`}
      <h4 class="erp-group-head" style="margin:10px 0 2px">🧾 Крайни продукти (${topIds.length})</h4>
      ${topIds.length ? topIds.map(id => { const pp = ERP.prodById[id] || {}; return row(id, prodLine(pp, ` <span class="erp-muted">× ${erpNum(tops[id])} бр. в 1 краен</span>`)); }).join("") : `<p class="erp-muted" style="margin:2px 0">Не стига до краен продукт.</p>`}
      <p class="hint" style="margin-top:8px">Клик върху ред отваря рецептата на продукта.</p>`;
    resEl.querySelectorAll("[data-goto]").forEach(r => r.addEventListener("click", () => { close(); erpRenderRecipe(Number(r.dataset.goto)); }));
  };

  const fillList = () => {
    const q = (qEl.value || "").trim().toLowerCase();
    if (!q) { listEl.innerHTML = `<p class="erp-muted">Пиши код или име (напр. „заготовка потапящ").</p>`; return; }
    // Търсим само сред влаганите някъде (възли/детайли) — за тях справката има смисъл.
    const cand = (ERP.products || [])
      .filter(p => ERP.childIds && ERP.childIds.has(Number(p.id)))
      .filter(p => ((p.code || "") + " " + (p.name || "")).toLowerCase().includes(q))
      .slice(0, 30);
    listEl.innerHTML = cand.length
      ? cand.map(p => `<div class="erp-clickable wu-row" data-pick="${p.id}" style="padding:4px 8px;border-bottom:1px dashed var(--line,#e2e8f0)">${prodLine(p)}</div>`).join("")
      : `<p class="erp-muted">Нищо намерено (търси сред влаганите възли/детайли).</p>`;
    listEl.querySelectorAll("[data-pick]").forEach(r => r.addEventListener("click", () => { listEl.innerHTML = ""; qEl.value = ((ERP.prodById[r.dataset.pick] || {}).code || "") + " " + ((ERP.prodById[r.dataset.pick] || {}).name || ""); showResult(Number(r.dataset.pick)); }));
  };
  qEl.addEventListener("input", fillList);
  if (prefPid) { const p = ERP.prodById[prefPid] || {}; qEl.value = (p.code || "") + " " + (p.name || ""); showResult(Number(prefPid)); }
  else { fillList(); qEl.focus(); }
}

// Филтрираните редове според търсенето и филтрите (сортирани по име).
/* ---------- ⏱ Средно време за производство (от Отчети) ----------
   Чете вечния дневник (production_log) и смята за всеки КОД: средно време
   на бройка ПО ОПЕРАЦИИ (сума сек ÷ сума бройки) и общо на бройка (сумата
   по операциите). Пази се в app_config prod_times — както средните цени.
   Това е основата на бъдещия План за производство. */
function erpTimeFmt(sec) {
  if (!(sec > 0)) return "";
  if (sec < 60) return Math.round(sec) + " сек";
  if (sec < 3600) return (Math.round(sec / 6) / 10) + " мин";
  return (Math.round(sec / 360) / 10) + " ч";
}
async function erpProdTimesCompute() {
  const SKIP = new Set(["григор байков", "тестов", "тест"]);   // както в Отчети
  const { data, error } = await erpSelectAll("production_log", "id,data");
  if (error) { alert("Не мога да прочета дневника на отчетите: " + (error.message || error)); return null; }
  const by = {};
  (data || []).forEach(r => {
    const l = r.data || {};
    if (SKIP.has(String(l.worker || "").trim().toLowerCase())) return;
    const code = String(l.code || "").trim(); if (!code) return;
    const qty = Number(l.qty) || 0;
    // Както в Отчети: време за поръчката ИЛИ време/бр × бройки, + настройка.
    const sec = ((l.tOrder && l.tOrder.sec) || ((l.tPiece && l.tPiece.sec) || 0) * qty) + ((l.tSetup && l.tSetup.sec) || 0);
    if (!(sec > 0) || !(qty > 0)) return;
    const op = String(l.operation || "—");
    const c = by[code] = by[code] || { ops: {}, n: 0 };
    const o = c.ops[op] = c.ops[op] || { sec: 0, qty: 0 };
    o.sec += sec; o.qty += qty; c.n++;
  });
  const byCode = {};
  Object.keys(by).forEach(code => {
    const c = by[code]; let per = 0; const ops = {};
    Object.keys(c.ops).forEach(op => { const o = c.ops[op]; const p = o.sec / o.qty; ops[op] = { per: Math.round(p * 10) / 10, qty: o.qty }; per += p; });
    byCode[code] = { per: Math.round(per * 10) / 10, ops, n: c.n };
  });
  const payload = { byCode, at: new Date().toISOString() };
  try { await sb.from("app_config").upsert({ id: "prod_times", data: payload, updated_at: new Date().toISOString() }); } catch (e) {}
  ERP.prodTimes = payload;
  return payload;
}
function erpProdTimeCell(p) {
  const t = ERP.prodTimes && ERP.prodTimes.byCode && ERP.prodTimes.byCode[String(p.code || "").trim()];
  if (!t || !(t.per > 0)) return '<span class="erp-muted">—</span>';
  const tip = Object.keys(t.ops).map(op => `${op}: ${erpTimeFmt(t.ops[op].per)}/бр (по ${t.ops[op].qty} отчетени бр.)`).join("\n") + `\nОбщо отчети: ${t.n}`;
  return `<span title="${escapeAttr(tip)}">⏱ ${erpTimeFmt(t.per)}/бр</span>`;
}

let erpProdShowQuick = false;   // ⚡ клиентските (бързи) изделия — скрити по подразбиране
function erpProdRows() {
  const q = erpProdSearch.trim().toLowerCase();
  let rows = ERP.products.slice();
  if (!erpProdShowQuick && typeof erpQuickIs === "function" && typeof QUICK !== "undefined" && QUICK)
    rows = rows.filter(p => !erpQuickIs(p.id));
  if (erpProdFilter === "top") rows = rows.filter(erpIsTopProduct);
  if (erpProdFilter === "article") rows = rows.filter(p => !p.is_semifinished);
  if (erpProdFilter === "semi") rows = rows.filter(p => p.is_semifinished);
  if (erpProdClient === "__none") rows = rows.filter(p => !(p.owner_client || "").trim());
  else if (erpProdClient) rows = rows.filter(p => (p.owner_client || "").trim() === erpProdClient);
  if (q) rows = rows.filter(p =>
    (p.code || "").toLowerCase().includes(q) ||
    (p.name || "").toLowerCase().includes(q) ||
    (p.group_name || "").toLowerCase().includes(q) ||
    (p.owner_client || "").toLowerCase().includes(q));
  rows.sort((a, b) => (a.name || "").localeCompare(b.name || "", "bg"));
  return rows;
}

// Пълни само редовете (до 300) — търсенето не пре-рисува целия екран и не губи
// фокуса. При хиляди продукти пълното рисуване правеше таба много бавен.
function erpProdFillRows() {
  const tbody = document.getElementById("erp-prod-tbody");
  if (!tbody) return;
  const rows = erpProdRows();
  const shown = rows.slice(0, 300);
  tbody.innerHTML = shown.map(p => `
          <tr class="erp-clickable ${erpIsTopProduct(p) ? "erp-top-product" : ""} ${p.needs_recipe ? "erp-needs" : ""}" data-prod="${p.id}">
            <td data-label="Код">${erpIsTopProduct(p) ? '<span class="erp-top-flag" title="Краен продукт — този код влиза във фактурата">🧾</span> ' : ''}${escapeHtml(p.code || "—")}</td>
            <td data-label="Име">${escapeHtml(p.name || "")}</td>
            <td data-label="Клиент" class="erp-owner-cell">${erpOwnerCell(p)}</td>
            <td data-label="Тип">${p.is_semifinished ? '<span class="erp-tag erp-tag-semi">полуфабрикат</span>' : '<span class="erp-tag erp-tag-art">артикул</span>'}</td>
            <td data-label="Група">${escapeHtml(p.group_name || "")}</td>
            <td class="num" data-label="⏱ Време/бр.">${erpProdTimeCell(p)}</td>
            <td class="num cost-cell" data-label="Себестойност">${erpManualCostOf(p.id) !== null ? erpEur(p.cost_eur) + ' <span class="erp-tag erp-tag-manual" title="Зададена реална цена (екран Рецепта → ✎ Задай реална цена) — замества изчислената от рецептата">✋</span>' : (p.needs_recipe ? '<span class="erp-warn">чака рецепта</span>' : erpEur(p.cost_eur))}</td>
            <td class="erp-row-actions" data-label=""><button class="btn btn-small" data-editp="${p.id}" title="Редактирай име/група/тип/клиент">✎</button><button class="btn btn-small" data-stree="${p.id}" title="Наличности по структурата (възли, материали, липси)">📦</button>${ERP.childIds && ERP.childIds.has(Number(p.id)) ? `<button class="btn btn-small" data-wu="${p.id}" title="Къде се влага този възел/детайл (директно и в кои крайни продукти)">↥ влага се в</button>` : ""}${(ERP.linesByProduct && (ERP.linesByProduct[p.id] || []).length) ? `<button class="btn btn-small" data-dlrec="${p.id}" title="Свали рецептата като Excel файл (дървото с количества и цени)">⤓ рецепта</button>` : ""}<button class="btn btn-small" data-open="${p.id}">Рецепта →</button></td>
          </tr>`).join("") ||
    `<tr><td colspan="8" class="report-empty">Няма продукти по този филтър.</td></tr>`;
  const cnt = document.getElementById("erp-prod-count");
  if (cnt) cnt.textContent = rows.length > 300 ? `показани 300 от ${rows.length} — потърси, за да стесниш` : `${rows.length} продукта`;
}

function erpRenderProducts() {
  const v = erpView();
  // Историята на клиентите (за собственик/споделен) — зарежда се веднъж лениво.
  if (ERP._prodHist === undefined) { ERP._prodHist = null; erpLoadProdHist().then(() => { if (ERP.tab === "products") erpProdFillRows(); }).catch(() => {}); }
  // Клиент-собственик (втори обход на products) — също лениво, БЕЗ да бави
  // отварянето: таблицата се показва веднага и се допълва после.
  if (typeof erpEnsureOwnerClients === "function" && (ERP.hasOwnerClient === null || ERP.hasOwnerClient === undefined)) {
    erpEnsureOwnerClients().then(() => { if (ERP.tab === "products") erpProdFillRows(); }).catch(() => {});
  }

  v.innerHTML = `
    <div class="erp-toolbar">
      <input type="search" id="erp-prod-search" placeholder="Търси код, име, група… (Enter)" value="${escapeAttr(erpProdSearch)}" />
      <select id="erp-prod-filter">
        <option value="all" ${erpProdFilter === "all" ? "selected" : ""}>Всички</option>
        <option value="top" ${erpProdFilter === "top" ? "selected" : ""}>🧾 Само крайни (за фактура)</option>
        <option value="article" ${erpProdFilter === "article" ? "selected" : ""}>Само артикули</option>
        <option value="semi" ${erpProdFilter === "semi" ? "selected" : ""}>Само полуфабрикати</option>
      </select>
      <select id="erp-prod-client" title="Филтър по клиент-собственик">
        <option value="" ${erpProdClient === "" ? "selected" : ""}>Всички клиенти</option>
        <option value="__none" ${erpProdClient === "__none" ? "selected" : ""}>— без собственик —</option>
        ${erpProdOwners().map(c => `<option value="${escapeAttr(c)}" ${erpProdClient === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
      </select>
      <label class="erp-inline" title="Бързите изделия по клиентски код (от Нестандартни поръчки) са скрити, за да не пълнят каталога"><input type="checkbox" id="erp-prod-showquick" ${erpProdShowQuick ? "checked" : ""} /> ⚡ клиентски</label>
      <button class="btn btn-small" id="erp-prod-fillclients" title="Задай клиент-собственик автоматично от историята на заявките/продажбите (само където е поръчван от точно един клиент)">👥 Попълни клиентите</button>
      <button class="btn btn-small" id="erp-prod-whereused" title="Обратна справка: избери възел/детайл и виж в кои продукти се влага (директно и до кои крайни стига)">🔎 Къде се влага?</button>
      <button class="btn btn-small" id="erp-prod-times" title="Преизчислява средното време за производство на бройка от РЕАЛНИТЕ отчети (вечния дневник) — по операции и общо за кода">⏱ Обнови времената</button>
      <button class="btn btn-small" id="erp-prod-findai" title="Опиши детайла (клиент, дебелина, вид, име) или го снимай — AI намира кода по описанието и по чертежите. На избрания код таблицата се филтрира.">🔍 Намери код с AI</button>
      <button class="btn btn-small" id="erp-prod-waitdraw" hidden title="Нови изделия, създадени през Claude или внесени от шаблон — кои още нямат качен чертеж">📐 Чакат чертеж</button>
      <button class="btn btn-small" id="erp-prod-import" title="Много нови артикули и рецепти наведнъж от попълнен Excel шаблон: преглед на черновата и „Създай всички“">📥 Импорт от шаблон</button>
      <button class="btn btn-small" id="erp-prod-tpl" title="Празен Excel шаблон за нови артикули и рецепти — с днешните материали и операции в падащите списъци">⬇ Свали шаблон</button>
      <span class="spacer"></span>
      <span class="erp-count" id="erp-prod-count"></span>
      <button class="btn btn-primary" id="erp-prod-add">🛠 Създай технология</button>
    </div>
    <p class="erp-prod-legend"><span class="erp-legend-top">🧾 Оцветените са крайни продукти</span> — кодът, който реално вкарваме във фактурата (главното от сглобката). Неоцветените се влагат като детайл/възел в друга рецепта.</p>
    ${ERP.hasOwnerClient === false ? `<p class="erp-warn" style="margin:4px 0">⚠ Колоната „клиент-собственик" липсва в базата. Пусни веднъж в Supabase: <code>alter table products add column if not exists owner_client text;</code></p>` : ""}
    <table class="report-table erp-table">
      <thead>
        <tr><th>Код</th><th>Име</th><th>Клиент</th><th>Тип</th><th>Група</th><th class="num" title="Средно време за производство на 1 брой — от реалните отчети, по операции">⏱ Време/бр.</th><th class="num cost-cell">Себестойност</th><th></th></tr>
      </thead>
      <tbody id="erp-prod-tbody"></tbody>
    </table>`;

  if (typeof quickLoad === "function" && !QUICK) quickLoad().then(() => erpProdFillRows()).catch(() => {});
  const sqEl = document.getElementById("erp-prod-showquick");
  if (sqEl) sqEl.addEventListener("change", e => { erpProdShowQuick = e.target.checked; erpProdFillRows(); });
  uiSearchEnter(document.getElementById("erp-prod-search"), val => { erpProdSearch = val; erpProdFillRows(); });
  document.getElementById("erp-prod-filter").addEventListener("change", e => {
    erpProdFilter = e.target.value; erpProdFillRows();
  });
  const clientSel = document.getElementById("erp-prod-client");
  if (clientSel) clientSel.addEventListener("change", e => { erpProdClient = e.target.value; erpProdFillRows(); });
  const fillBtn = document.getElementById("erp-prod-fillclients");
  if (fillBtn) fillBtn.addEventListener("click", erpFillProductClients);
  const wuBtn = document.getElementById("erp-prod-whereused");
  if (wuBtn) wuBtn.addEventListener("click", () => erpWhereUsedDialog());
  // 🔍 Намери код с AI (Данко, 14.12.2026) — същото екранче като в ПЪЛНЕЖ;
  // на телефон/таблет пуска направо камерата. Избор → търсачката се филтрира.
  const faBtn = document.getElementById("erp-prod-findai");
  if (faBtn) faBtn.addEventListener("click", () => {
    if (typeof openFindCode !== "function") return;
    openFindCode({
      camera: typeof fcTouchCam === "function" && fcTouchCam(),
      client: (erpProdClient && erpProdClient !== "__none") ? erpProdClient : "",
    }, code => {
      erpProdSearch = String(code || "");
      const se = document.getElementById("erp-prod-search");
      if (se) se.value = erpProdSearch;
      erpProdFillRows();
    });
  });
  const ptBtn = document.getElementById("erp-prod-times");
  if (ptBtn) ptBtn.addEventListener("click", async () => {
    ptBtn.disabled = true; ptBtn.textContent = "⏱ Смята…";
    const r = await erpProdTimesCompute();
    ptBtn.disabled = false; ptBtn.textContent = "⏱ Обнови времената";
    if (r) { erpProdFillRows(); alert(`✓ Средни времена изчислени за ${Object.keys(r.byCode).length} кода (от реалните отчети).`); }
  });
  // Записаните времена се дозареждат лениво (без да бавят екрана).
  if (ERP.prodTimes === undefined) {
    ERP.prodTimes = null;
    sb.from("app_config").select("data").eq("id", "prod_times").maybeSingle()
      .then(({ data }) => { ERP.prodTimes = (data && data.data) || null; if (ERP.tab === "products") erpProdFillRows(); })
      .catch(() => {});
  }
  document.getElementById("erp-prod-add").addEventListener("click", erpNewProduct);
  // 📥 Импорт от шаблон / ⬇ Свали шаблон (erp-recipe-tools.js) — същите функции като в чата.
  const impBtn = document.getElementById("erp-prod-import"), tplBtn = document.getElementById("erp-prod-tpl");
  if (impBtn) impBtn.addEventListener("click", () => { if (typeof erpTplImportView === "function") erpTplImportView(erpView(), () => erpRenderProducts()); });
  if (tplBtn) tplBtn.addEventListener("click", () => { if (typeof erpTplDownload === "function") erpTplDownload(tplBtn); });
  // 📐 Чакат чертеж — бутонът се показва само ако има изделия, създадени по образец.
  const wdBtn = document.getElementById("erp-prod-waitdraw");
  if (wdBtn) {
    wdBtn.addEventListener("click", () => erpWaitDrawView(erpView(), () => erpRenderProducts()));
    erpWaitDrawLoad().then(list => {
      if (!list.length || !wdBtn.isConnected) return;
      const must = list.filter(x => x.mustHave && !x.hasDrawing).length;
      wdBtn.hidden = false;
      wdBtn.textContent = must ? `📐 Чакат чертеж (${must})` : "📐 Чакат чертеж";
      wdBtn.classList.toggle("btn-accent", must > 0);
    }).catch(() => {});
  }

  // Един слушател за цялата таблица (вместо по 4 на ред — хиляди при много продукти).
  const tbody = document.getElementById("erp-prod-tbody");
  tbody.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (b && b.dataset.editp) { e.stopPropagation(); erpEditProduct(Number(b.dataset.editp)); return; }
    if (b && b.dataset.stree) { e.stopPropagation(); if (typeof erpStockTree === "function") erpStockTree(Number(b.dataset.stree)); return; }
    if (b && b.dataset.wu) { e.stopPropagation(); erpWhereUsedDialog(Number(b.dataset.wu)); return; }
    if (b && b.dataset.dlrec) {
      e.stopPropagation();
      if (typeof erpRecipeDownload === "function") erpRecipeDownload(Number(b.dataset.dlrec));
      else alert("Модулът Рецепти не е зареден. Презареди страницата.");
      return;
    }
    if (b && b.dataset.open) { e.stopPropagation(); erpRenderRecipe(Number(b.dataset.open)); return; }
    const tr = e.target.closest("tr[data-prod]");
    if (tr) erpRenderRecipe(Number(tr.dataset.prod));
  });
  erpProdFillRows();
}

/* ---------- 📐 Чакат чертеж ----------
   Изделията, създадени през Claude „по образец“ (ново изделие = копие на
   съществуващо със сменени детайли), идват БЕЗ чертежи. Регистърът им е в
   app_config mcp_product_clones; тук се вижда кои още нямат качен чертеж.
   Справката е В ЕКРАНА на раздела (с „← Назад“), не в изскачащ прозорец. */
async function erpWaitDrawLoad() {
  const { data, error } = await sb.from("app_config").select("data").eq("id", "mcp_product_clones").maybeSingle();
  if (error) throw error;
  const list = (data && data.data && Array.isArray(data.data.list)) ? data.data.list : [];
  const items = [];
  list.forEach(r => (r.items || []).forEach(it => {
    if (it && it.id) items.push({ id: Number(it.id), code: it.code || "", name: it.name || "", from: it.fromCode || (it.file ? "чертеж: " + it.file : (r.sourceCode ? "" : "ново")), root: r.sourceCode ? (r.rootCode || "") : "", rootId: Number(r.rootId) || 0, at: r.at || "", mustHave: !!it.needsDrawing, role: it.role || "" });
  }));
  const ids = [...new Set(items.map(x => x.id))];
  const byId = {};
  for (let i = 0; i < ids.length; i += 200) {
    const { data: rows, error: e2 } = await sb.from("products").select("id,code,name,drawings").in("id", ids.slice(i, i + 200));
    if (e2) throw e2;
    (rows || []).forEach(p => { byId[p.id] = p; });
  }
  // Изтритите междувременно изделия отпадат; името/кодът са актуалните от базата.
  return items.filter(x => byId[x.id]).map(x => {
    const p = byId[x.id];
    return { ...x, code: p.code || x.code, name: p.name || x.name, hasDrawing: Array.isArray(p.drawings) && p.drawings.length > 0 };
  });
}

async function erpWaitDrawView(v, onBack) {
  if (!v) return;
  v.innerHTML = `<p class="erp-loading">Чета новите изделия…</p>`;
  let list = [];
  try { list = await erpWaitDrawLoad(); }
  catch (e) {
    v.innerHTML = `<div class="erp-toolbar"><button class="btn btn-small" id="wd-back">← Назад</button></div><p class="erp-warn">Справката не се зареди: ${escapeHtml((e && e.message) || String(e))}</p>`;
    v.querySelector("#wd-back").addEventListener("click", () => { if (typeof onBack === "function") onBack(); });
    return;
  }
  const fmt = ts => { const d = ts ? new Date(ts) : null; return d && !isNaN(d) ? d.toLocaleDateString("bg-BG", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—"; };
  const waiting = list.filter(x => !x.hasDrawing);
  const must = waiting.filter(x => x.mustHave).sort((a, b) => String(b.at).localeCompare(String(a.at)) || String(a.code).localeCompare(String(b.code)));
  const opt = waiting.filter(x => !x.mustHave).sort((a, b) => String(b.at).localeCompare(String(a.at)) || String(a.code).localeCompare(String(b.code)));
  const done = list.length - waiting.length;
  const table = rows => `
    <table class="report-table erp-table">
      <thead><tr><th>Код</th><th>Име</th><th>По образец на / чертеж</th><th>От изделие</th><th>Създадено</th><th></th></tr></thead>
      <tbody>${rows.map(x => `
        <tr>
          <td data-label="Код"><b>${escapeHtml(x.code || "—")}</b></td>
          <td data-label="Име">${escapeHtml(x.name)}</td>
          <td data-label="По образец на / чертеж">${escapeHtml(x.from || "—")}</td>
          <td data-label="От изделие">${escapeHtml(x.root || "—")}</td>
          <td data-label="Създадено">${fmt(x.at)}</td>
          <td class="erp-row-actions" data-label=""><button class="btn btn-small btn-primary" data-wdopen="${x.id}">Отвори и качи чертеж</button></td>
        </tr>`).join("")}</tbody>
    </table>`;
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="wd-back">← Назад</button>
      <span class="erp-count"><b>📐 Чакат чертеж</b></span>
      <span class="spacer"></span>
      <span class="erp-count">${must.length} задължителни · ${opt.length} по избор · ${done} с качен чертеж</span>
    </div>
    <p class="hint">Тук са новите изделия, които Claude е създал — по образец на съществуващо (напр. „V2“ с нови планки) или от нулата — и внесените с „📥 Импорт от шаблон“. Те идват без чертежи — докато детайлът няма чертеж, цехът няма по какво да го реже. Отвори изделието и качи чертежа от екрана на рецептата („📎 Чертежи“); след това то изчезва от списъка.</p>
    <h3 style="margin:14px 0 6px">Нови и сменени детайли — трябва чертеж</h3>
    ${must.length ? table(must) : `<p class="report-empty">✓ Всички нови и сменени детайли имат качен чертеж.</p>`}
    ${opt.length ? `<h3 style="margin:18px 0 6px">Възли и крайни изделия — сборен чертеж, ако има нов</h3>
    <p class="hint">Тези са копия на възли от образеца; чертежът на стария вариант не се пренася. Качи новия сборен чертеж, ако е различен.</p>${table(opt)}` : ""}`;
  v.querySelector("#wd-back").addEventListener("click", () => { if (typeof onBack === "function") onBack(); });
  v.addEventListener("click", async function wdClick(e) {
    const b = e.target.closest("button[data-wdopen]");
    if (!b) return;
    v.removeEventListener("click", wdClick);
    const id = Number(b.dataset.wdopen);
    // Изделието е създадено извън този прозорец — ако още не е заредено, презареждаме данните.
    if (!ERP.prodById[id]) { b.disabled = true; b.textContent = "Зареждам…"; try { await erpLoadAll(); } catch (err) {} }
    if (!ERP.prodById[id]) { alert("Изделието не се намери. Презареди страницата и опитай пак."); erpWaitDrawView(v, onBack); return; }
    erpRenderRecipe(id);
  });
}

// Редакция на продукт/детайл/възел: име, група, мярка, тип (кодът не се променя,
// за да не се къса връзката с рецептите/задачите).
async function erpEditProduct(id) {
  const p = ERP.prodById[id];
  if (!p) return;
  let clients = [];
  try { if (typeof erpLoadClients === "function") clients = await erpLoadClients(); } catch (e) {}
  const hist = (ERP._prodHist && ERP._prodHist[id]) || [];
  const histHint = hist.length ? `<span class="erp-muted" style="font-size:12px">Поръчван от: ${escapeHtml(hist.join(", "))}</span>` : "";
  const { wrap, close } = erpDialog(`
    <h3>Редакция на продукт <span class="erp-muted">${escapeHtml(p.code || "")}</span></h3>
    <label>Име<input type="text" id="ep-name" value="${escapeAttr(p.name || "")}" /></label>
    <label>Клиент / собственик <span class="erp-muted">(по избор — само етикет, не ограничава поръчките)</span>
      <input type="text" id="ep-client" list="ep-clients" value="${escapeAttr(p.owner_client || "")}" placeholder="за кой клиент е този продукт" />
      <datalist id="ep-clients">${clients.map(c => `<option value="${escapeAttr(c.company || "")}"></option>`).join("")}</datalist>
      ${histHint}</label>
    <label>Група<input type="text" id="ep-group" value="${escapeAttr(p.group_name || "")}" /></label>
    <label>Мярка<input type="text" id="ep-unit" value="${escapeAttr(p.unit || "бр.")}" /></label>
    <label>Тип
      <select id="ep-type">
        <option value="art" ${!p.is_semifinished ? "selected" : ""}>Артикул (готово изделие)</option>
        <option value="semi" ${p.is_semifinished ? "selected" : ""}>Полуфабрикат / възел / детайл</option>
      </select></label>
    <div class="erp-dialog-actions"><button class="btn" id="ep-cancel">Отказ</button><button class="btn btn-primary" id="ep-save">Запази</button></div>
    <p class="save-status" id="ep-status"></p>`);
  wrap.querySelector("#ep-cancel").addEventListener("click", close);
  wrap.querySelector("#ep-save").addEventListener("click", async () => {
    const name = wrap.querySelector("#ep-name").value.trim();
    const status = wrap.querySelector("#ep-status");
    if (!name) { status.textContent = "Въведи име."; return; }
    const payload = {
      name,
      group_name: wrap.querySelector("#ep-group").value.trim() || null,
      unit: wrap.querySelector("#ep-unit").value.trim() || "бр.",
      is_semifinished: wrap.querySelector("#ep-type").value === "semi",
      owner_client: wrap.querySelector("#ep-client").value.trim() || null,
    };
    status.textContent = "Записва…";
    const { error } = await sb.from("products").update(payload).eq("id", id);
    if (error) {
      status.textContent = "⚠ " + error.message + (/owner_client/.test(error.message || "") ? " · Пусни: alter table products add column if not exists owner_client text;" : "");
      return;
    }
    close();
    await erpReload();
  });
}

/* ---------- „Чака рецепта" ---------- */
function erpRenderNeeds() {
  const v = erpView();
  const rows = ERP.products.filter(p => p.needs_recipe)
    .sort((a, b) => (a.group_name || "").localeCompare(b.group_name || "", "bg") || (a.name || "").localeCompare(b.name || "", "bg"));

  // Групиране по група за по-лесен чеклист.
  const byGroup = {};
  rows.forEach(p => { (byGroup[p.group_name || "—"] = byGroup[p.group_name || "—"] || []).push(p); });

  v.innerHTML = `
    <div class="erp-toolbar">
      <span class="erp-count">${rows.length} заготовки чакат рецепта</span>
    </div>
    ${rows.length ? Object.entries(byGroup).map(([g, list]) => `
      <h4 class="erp-group-head">${escapeHtml(g)} <span class="erp-muted">(${list.length})</span></h4>
      <table class="report-table erp-table">
        <thead><tr><th>Код</th><th>Име</th><th></th></tr></thead>
        <tbody>${list.map(p => `
          <tr class="erp-clickable" data-prod="${p.id}">
            <td data-label="Код">${escapeHtml(p.code || "—")}</td>
            <td data-label="Име">${escapeHtml(p.name || "")}</td>
            <td class="erp-row-actions" data-label=""><button class="btn btn-small" data-open="${p.id}">Отвори →</button></td>
          </tr>`).join("")}</tbody>
      </table>`).join("")
    : `<p class="report-empty">Няма заготовки, които чакат рецепта. 🎉</p>`}`;

  v.querySelectorAll("[data-open]").forEach(b =>
    b.addEventListener("click", e => { e.stopPropagation(); erpRenderRecipe(Number(b.dataset.open)); }));
  v.querySelectorAll("tr[data-prod]").forEach(tr =>
    tr.addEventListener("click", () => erpRenderRecipe(Number(tr.dataset.prod))));
}
