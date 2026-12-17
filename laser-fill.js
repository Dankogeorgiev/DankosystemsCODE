/* Данко Системс — „ПЪЛНЕЖ" (Лазери/Преси).
   Лазерджиите отбелязват единичните бройки, с които допълват листовете
   (мостри, рязано за нас): код (ако го знаят), дебелина на материала,
   наименование, брой, дата, служител.
   ОТ 17.12.2026 (по Данко) записите са САМО ИНФОРМАТИВНИ — не влизат в
   склада и НЕ пускат производство по веригата. Действия по редовете има
   само админът (Данко): 📥 Заприходи — САМО детайл, чиято последна операция
   е на лазера/пресата (влиза в Склад Детайли + изписва ламарината);
   изтриване на ред/избрани; „🗑 Изтрий всички чакащи" със снимка
   laser_fill_backup + „↩ Върни". Детайл с още операции се отчита в
   Цеховете по заявката — НЕ оттук.
   Пази се в app_config id="laser_fill": { list:[...] }. Ползва erpDialog,
   ERP (продукти/рецепти), product_movements + stock_movements. */

let LFILL = null;

/* Зарежда списъка. Връща true при успех; при грешка LFILL = [] и false —
   опасните записващи операции проверяват резултата, за да не презапишат
   базата с празен списък. */
async function lfillLoad() {
  try {
    const { data, error } = await sb.from("app_config").select("data").eq("id", "laser_fill").maybeSingle();
    if (error) throw error;
    LFILL = (data && data.data && data.data.list) || [];
    return true;
  }
  catch (e) { LFILL = []; return false; }
}
async function lfillSave() {
  const { error } = await sb.from("app_config").upsert({ id: "laser_fill", data: { list: LFILL || [] }, updated_at: new Date().toISOString() });
  if (error) { alert("Грешка при запис: " + error.message); return false; }
  return true;
}
function lfillNextId() { let m = 0; (LFILL || []).forEach(p => { if ((Number(p.id) || 0) > m) m = Number(p.id); }); return m + 1; }
function lfillToday() { return new Date().toISOString().slice(0, 10); }
function lfillFmt(s) { const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}.${m[2]}.${m[1]}` : (s || ""); }

/* ---------- Прозорецът ПЪЛНЕЖ ---------- */
async function openLaserFill() {
  await lfillLoad();
  const isAdmin = !(typeof amWorker === "function" && amWorker());
  // ЕРП се зарежда за ВСИЧКИ (не само офиса): по рецептата се вижда дали
  // детайлът има още операции, а продуктите трябват за 💡 подсказките на кода
  // и за списъка с клиенти. Псевдонимите (наученото от AI заявките) — също.
  if (typeof erpEnsureLoaded === "function") { try { await erpEnsureLoaded(); } catch (e) {} }
  if (typeof erpAILoadAliases === "function") { try { await erpAILoadAliases(); } catch (e) {} }
  // Прогряваме индекса на чертежите (фоново) — посочиш ли предложен код,
  // миниатюрата да излиза веднага.
  if (window.DrawPreview && DrawPreview.ensure) { try { DrawPreview.ensure(); } catch (e) {} }
  const meWorker = (typeof MY_WORKER !== "undefined" && MY_WORKER) || "";
  const NEW_ROWS = 10;
  // ПЪЛНЕЖ важи за Лазери и Преси. Служителите идват от настройката на цеха;
  // резерва: списъците по подразбиране.
  const FILL_WS = ["Лазери", "Преси"];
  const FILL_FALLBACK = {
    "Лазери": ["Костадин Алвантов", "Димитър", "Кръстьо"],
    "Преси": ["Захари Маджаров", "Васил Иванов", "Иво Бончев", "Петър Стоилов", "Симеон Танев"],
  };
  const wsList = ws => ((typeof WORKERS !== "undefined" && WORKERS && WORKERS[ws]) || []).length ? WORKERS[ws].slice() : (FILL_FALLBACK[ws] || []);
  // Моят цех (за работник): Преси или Лазери; админът вижда и двата.
  const wsMine = isAdmin ? "" :
    ((MY_ACCESS.workshop === "Преси" || (MY_ACCESS.workshops || []).includes("Преси")) ? "Преси" : "Лазери");
  const workerToWs = {};
  FILL_WS.forEach(ws => wsList(ws).forEach(n => { if (!workerToWs[n]) workerToWs[n] = ws; }));
  const workerSel = (cls, i, val) => `<select class="${cls}" data-i="${i}" style="width:160px">
    <option value="">— избери —</option>
    ${isAdmin
      ? FILL_WS.map(ws => `<optgroup label="${escapeAttr(ws)}">${wsList(ws).map(n => `<option ${n === val ? "selected" : ""}>${escapeHtml(n)}</option>`).join("")}</optgroup>`).join("")
      : wsList(wsMine).map(n => `<option ${n === val ? "selected" : ""}>${escapeHtml(n)}</option>`).join("")}
  </select>`;

  const isHandled = r => r.status === "заприходен" || r.status === "в цех";
  // Действията по редовете са САМО за Данко (по негово искане, 17.12.2026):
  // за всички останали записите са чисто информативни.
  const isDanko = ((typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.email) || "").toLowerCase() === "dankog@gmail.com";
  // Има ли снимка от „🗑 Изтрий всички чакащи“ — за бутона „↩ Върни“.
  let purgeBk = false;
  if (isDanko) {
    try { const r = await sb.from("app_config").select("data").eq("id", "laser_fill_backup").maybeSingle(); purgeBk = !!(r && r.data && r.data.data && (r.data.data.rows || []).length); }
    catch (e) {}
  }
  const pending = (LFILL || []).filter(r => !isHandled(r)).sort((a, b) => String(b.date || "").localeCompare(a.date || ""));
  const posted = (LFILL || []).filter(isHandled).sort((a, b) => String(b.postedAt || "").localeCompare(a.postedAt || "")).slice(0, 30);

  const pendRow = r => `<tr data-id="${r.id}">
    <td>${isDanko ? `<input type="checkbox" class="lf-sel" data-id="${r.id}" title="Избери реда — за обединяване на един и същ детайл или за масово изтриване" /> ` : ""}${lfillFmt(r.date)}</td>
    <td>${escapeHtml(r.workshop || "Лазери")}</td>
    <td>${isAdmin ? `<input type="text" class="lf-client" data-id="${r.id}" value="${escapeAttr(r.client || "")}" list="lf-clients" style="width:105px" placeholder="клиент…" title="За кого е рязано — стеснява подсказките за кода" />` : escapeHtml(r.client || "")}</td>
    <td>${isAdmin ? `<input type="text" class="lf-code" data-id="${r.id}" value="${escapeAttr(r.code || "")}" list="lf-codes" style="width:110px" placeholder="код…" /><button type="button" class="btn btn-small lf-ai" data-id="${r.id}" title="🔍 Намери код с AI — по описание и/или снимка на детайла">🤖</button><div class="lf-sugg-slot" data-id="${r.id}"></div>` : `<b>${escapeHtml(r.code || "—")}</b>`}</td>
    <td>${escapeHtml(r.thickness || "")}</td>
    <td>${escapeHtml(r.name || "")}${r.merged ? `<div class="erp-muted" style="font-size:11px" title="${escapeAttr(r.merged.map(x => lfillFmt(x.date) + " · " + x.qty + " бр. · " + (x.worker || "")).join("\n"))}">🔗 обединени ${r.merged.length} реда</div>` : ""}</td>
    <td class="num"><b>${erpNum(r.qty)}</b></td>
    <td>${escapeHtml(r.worker || "")}</td>
    <td class="erp-row-actions">
      ${isDanko ? (function () {
        const nx = lfillNextOps(r);
        if (nx && nx.remaining.length) {
          return `<span class="erp-muted" title="Детайлът има още ${nx.remaining.length} ${nx.remaining.length === 1 ? "операция" : "операции"} след рязането — отчита се в Цеховете по заявката/поръчката, НЕ от Пълнежа. Редът тук е само запис.">⛔ още ${nx.remaining.length} оп.</span>`;
        }
        return `<button class="btn btn-small btn-primary" data-post="${r.id}" title="Последна операция — заприходява като готов детайл в Склад Детайли и изписва ламарината по рецептата">📥 Заприходи</button>`;
      })() : '<span class="erp-muted" title="Записът е само информативен — не влиза в склада и не пуска производство">ℹ запис</span>'}
      ${isDanko ? `<button class="btn btn-small btn-danger" data-del="${r.id}">×</button>` : ""}
    </td></tr>`;

  const newRow = i => `<tr class="lf-new">
    <td><input type="date" class="lfn-date" data-i="${i}" value="${lfillToday()}" style="width:125px" /></td>
    <td><input type="text" class="lfn-client" data-i="${i}" list="lf-clients" style="width:105px" placeholder="за кого е" title="Клиентът, за когото е рязано — помага кодът да се намери сам" /></td>
    <td><input type="text" class="lfn-code" data-i="${i}" list="lf-codes" style="width:100px" placeholder="ако го знаеш" /><button type="button" class="btn btn-small lf-ai" data-i="${i}" title="🔍 Намери код с AI — по описание и/или снимка на детайла">🤖</button></td>
    <td><input type="text" class="lfn-thick" data-i="${i}" style="width:70px" placeholder="напр. 3" /></td>
    <td><input type="text" class="lfn-name" data-i="${i}" style="min-width:150px;width:100%" placeholder="наименование / мостра / за нас" /><div class="lf-sugg-slot" data-i="${i}"></div></td>
    <td><input type="number" class="lfn-qty" data-i="${i}" min="0" step="1" style="width:65px" placeholder="бр." /></td>
    <td>${workerSel("lfn-worker", i, meWorker)}</td>
    <td></td></tr>`;

  const { wrap, close } = erpDialog(`
    <h3>🔥 ПЪЛНЕЖ — единични бройки от листовете (мостри / рязано за нас)</h3>
    <p class="hint" style="margin:0 0 8px">${isAdmin
      ? "Редовете тук са САМО ИНФОРМАТИВНИ — записът не влиза в склада и НЕ пуска производство. Детайл с още операции се отчита в Цеховете по заявката/поръчката. Кодът и клиентът могат да се слагат/поправят (пази се и помага на подсказките). Действия по редовете (📥 заприходяване — само детайл, който ПРИКЛЮЧВА на лазера/пресата; изтриване) има само админът."
      : "Попълни каквото знаеш — кодът може да остане празен, офисът ще го сложи. Записът е САМО ЗА ИНФОРМАЦИЯ — бройките не влизат в склада оттук; детайлите по заявки се отчитат в Цеховете."}</p>
    <div class="lf-scroll">
    <h4 class="erp-group-head">⏳ Записани редове (${pending.length})${isDanko && pending.length > 1 ? ` <button class="btn btn-small" id="lf-merge" title="Маркирай с отметките редовете, които са ЕДИН И СЪЩ детайл (напр. рязан в различни дни) — стават един ред със сборната бройка">🔗 Обедини избраните</button>` : ""}${isDanko && pending.length ? ` <button class="btn btn-small btn-danger" id="lf-del-sel" title="Маркирай с отметките редовете и ги изтрий НАВЕДНЪЖ — изчезват от списъка, БЕЗ да влизат в Склад детайли и без да се изписва материал">🗑 Изтрий избраните</button> <button class="btn btn-small btn-danger" id="lf-del-all" title="Изтрива ВСИЧКИ чакащи редове наведнъж. Преди изтриването се пази снимка — връща се с „↩ Върни изтритите“">🗑 Изтрий ВСИЧКИ чакащи</button>` : ""}${purgeBk ? ` <button class="btn btn-small" id="lf-undo-del" title="Връща редовете от последното „Изтрий ВСИЧКИ чакащи“ по снимката">↩ Върни изтритите</button>` : ""}</h4>
    ${pending.length ? `<table class="report-table erp-table"><thead><tr><th>Дата</th><th>Цех</th><th>Клиент</th><th>Код</th><th>Дебелина</th><th>Наименование</th><th class="num">Брой</th><th>Служител</th><th></th></tr></thead>
      <tbody id="lf-pending">${pending.map(pendRow).join("")}</tbody></table>`
      : `<p class="hint">Няма записани редове. ${isAdmin ? "Когато лазерджиите запишат пълнеж, редовете излизат тук — информативно." : "Попълни долу и натисни Запази."}</p>`}
    <h4 class="erp-group-head">➕ Нови редове</h4>
    <table class="report-table erp-table"><thead><tr><th>Дата</th><th>Клиент</th><th>Код</th><th>Дебелина м-л</th><th>Наименование</th><th class="num">Брой</th><th>Служител</th><th></th></tr></thead>
      <tbody id="lf-new"></tbody></table>
    <button class="btn btn-small" id="lf-more">+ Още редове</button>
    ${isAdmin && posted.length ? `<h4 class="erp-group-head">✓ Обработени (последните ${posted.length})</h4>
      <table class="report-table erp-table"><tbody>${posted.map(r => `<tr><td>${lfillFmt(r.date)}</td><td>${escapeHtml(r.workshop || "Лазери")}</td><td><b>${escapeHtml(r.code || "")}</b></td><td>${escapeHtml(r.name || "")}</td><td class="num">${erpNum(r.qty)} бр.</td><td>${escapeHtml(r.worker || "")}</td><td class="erp-muted">${r.status === "в цех" ? "🏭 в цеха" : "📥 в склада"} · ${lfillFmt(r.postedAt)}</td></tr>`).join("")}</tbody></table>` : ""}
    </div>
    <datalist id="lf-codes">${(typeof ERP !== "undefined" && ERP.products ? ERP.products : []).slice(0, 4000).map(p => `<option value="${escapeAttr(p.code || "")}">${escapeAttr(p.name || "")}</option>`).join("")}</datalist>
    <datalist id="lf-clients">${[...new Set((typeof ERP !== "undefined" && ERP.products ? ERP.products : []).map(p => String(p.owner_client || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "bg")).map(c => `<option value="${escapeAttr(c)}"></option>`).join("")}</datalist>
    <div class="erp-dialog-actions"><button class="btn" id="lf-close">Затвори</button><button class="btn btn-primary" id="lf-save">💾 Запази новите редове</button></div>`);
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-full");

  const newBody = wrap.querySelector("#lf-new");
  let rowCount = 0;
  const addRows = n => { let h = ""; for (let i = 0; i < n; i++) h += newRow(rowCount++); newBody.insertAdjacentHTML("beforeend", h); };
  addRows(NEW_ROWS);
  wrap.querySelector("#lf-more").addEventListener("click", () => addRows(5));
  wrap.querySelector("#lf-close").addEventListener("click", close);

  // 💡 ПОДСКАЗКИ ЗА КОДА (по Данко, 14.12.2026): лазерджиите не знаят кодовете.
  // По наименованието (+ клиента, ако е попълнен) търсим в продуктите и в
  // НАУЧЕНОТО от „Разчети заявка AI“ и от предишни заприходявания на ПЪЛНЕЖ
  // (псевдонимите) — излизат до 5 предложения, цъкаш и кодът се попълва.
  // Всичко е местно (без мрежа) — мигновено и на цеховия таблет.
  const canSugg = typeof ERP !== "undefined" && ERP.products && ERP.prodById && typeof erpAIMatchLine === "function";
  const suggFor = a => {
    if (!canSugg) return [];
    const out = [], seen = new Set();
    const push = (id, learned) => {
      if (!id || seen.has(id)) return;
      const p = ERP.prodById[id]; if (!p) return;
      seen.add(id); out.push({ id, code: p.code, name: p.name, learned });
    };
    if (typeof erpAIAliasFind === "function" && (a.client || "").trim()) {
      push(erpAIAliasFind(null, a.client, a.name), true);     // научено по име
      if (a.code) push(erpAIAliasFind(null, a.client, a.code), true);
    }
    const m = erpAIMatchLine({ client_code: a.code || "", client_name: a.name || "" }, { clientId: null, clientName: a.client || "" });
    if (m.productId) push(m.productId, true);
    (m.suggestions || []).forEach(s => { if (!seen.has(s.id)) { seen.add(s.id); out.push(s); } });
    return out.slice(0, 5);
  };
  // dp-code: посочиш ли предложението с мишката (или го докоснеш на таблет),
  // глобалното превю (draw-preview) показва ЧЕРТЕЖА на този код в прозорче.
  const suggHtml = list => list.length
    ? list.map(s => `<button type="button" class="lf-sugg-btn dp-code" data-code="${escapeAttr(s.code || "")}" title="${escapeAttr((s.name || "") + " — цъкни и кодът се попълва; посочи за чертежа")}">${s.learned ? "⭐" : "💡"} <b>${escapeHtml(s.code || "?")}</b> <span class="lf-sugg-nm">${escapeHtml(String(s.name || "").slice(0, 34))}</span></button>`).join("")
    : "";

  // Нови редове: предложенията излизат под наименованието, докато пишеш.
  let lfSuggTimer = null;
  newBody.addEventListener("input", e => {
    const cls = e.target.classList;
    if (!cls.contains("lfn-name") && !cls.contains("lfn-client") && !cls.contains("lfn-code")) return;
    const tr = e.target.closest("tr"); if (!tr) return;
    clearTimeout(lfSuggTimer);
    lfSuggTimer = setTimeout(() => {
      const g = c => { const el = tr.querySelector("." + c); return el ? el.value.trim() : ""; };
      const slot = tr.querySelector(".lf-sugg-slot"); if (!slot) return;
      const name = g("lfn-name"), client = g("lfn-client"), code = g("lfn-code");
      slot.innerHTML = (name.length >= 3 || code.length >= 2) ? suggHtml(suggFor({ name, client, code })) : "";
    }, 250);
  });
  newBody.addEventListener("click", e => {
    // 🔍 „Намери код с AI“ за нов ред — с каквото е попълнено дотук.
    const ai = e.target.closest(".lf-ai");
    if (ai && typeof openFindCode === "function") {
      const tr = ai.closest("tr");
      const g = c => { const el = tr && tr.querySelector("." + c); return el ? el.value.trim() : ""; };
      openFindCode({ client: g("lfn-client"), name: g("lfn-name"), thick: g("lfn-thick") }, code => {
        const inp = tr && tr.querySelector(".lfn-code"); if (inp) inp.value = code;
      });
      return;
    }
    const b = e.target.closest(".lf-sugg-btn"); if (!b) return;
    const tr = b.closest("tr"); const inp = tr && tr.querySelector(".lfn-code");
    if (inp) inp.value = b.dataset.code;
    b.closest(".lf-sugg-slot").querySelectorAll(".lf-sugg-btn").forEach(x => x.classList.toggle("picked", x === b));
  });

  // Запис на новите редове (взимат се само попълнените).
  wrap.querySelector("#lf-save").addEventListener("click", async () => {
    const rows = [];
    newBody.querySelectorAll("tr").forEach(tr => {
      const g = cls => { const el = tr.querySelector("." + cls); return el ? el.value.trim() : ""; };
      const qty = Number(g("lfn-qty")) || 0;
      const name = g("lfn-name"), code = g("lfn-code");
      if (!qty || (!name && !code)) return;   // празен ред
      const worker = g("lfn-worker") || meWorker;
      rows.push({ id: 0, date: g("lfn-date") || lfillToday(), code, client: g("lfn-client"), thickness: g("lfn-thick"), name, qty, worker, workshop: wsMine || workerToWs[worker] || "Лазери", status: "чакащ" });
    });
    if (!rows.length) { alert("Попълни поне един ред (наименование/код + брой)."); return; }
    await lfillLoad();
    rows.forEach(r => { r.id = lfillNextId(); LFILL.push(r); });
    if (await lfillSave()) { close(); try { await lfillAlarmRefresh(true); } catch (e) {} alert(`✅ Записани ${rows.length} реда.`); }
  });

  if (!isAdmin) return;
  // 🔗 Обединяване на еднакви детайли (по Данко, 12.10.2026): маркираш редовете
  // на СЪЩИЯ детайл → стават ЕДИН ред със сборната бройка (пази се кой/кога е
  // рязал в r.merged) → заприходяваш го с един клик, вместо ред по ред.
  const mergeBtn = wrap.querySelector("#lf-merge");
  if (mergeBtn) mergeBtn.addEventListener("click", async () => {
    const ids = [...wrap.querySelectorAll(".lf-sel:checked")].map(x => Number(x.dataset.id));
    if (ids.length < 2) { alert("Маркирай с отметките вляво поне 2 реда, които са ЕДИН И СЪЩ детайл."); return; }
    await lfillLoad();
    const rowsSel = (LFILL || []).filter(r => ids.includes(Number(r.id)) && !isHandled(r));
    if (rowsSel.length < 2) { alert("Избраните редове вече не са чакащи — затвори и отвори прозореца наново."); return; }
    const wsSet = [...new Set(rowsSel.map(r => r.workshop || "Лазери"))];
    if (wsSet.length > 1) { alert("Избраните са от РАЗЛИЧНИ цехове (" + wsSet.join(", ") + ") — обединявай само редове от един цех."); return; }
    const codes = [...new Set(rowsSel.map(r => (r.code || "").trim()).filter(Boolean))];
    if (codes.length > 1) { alert("Избраните имат РАЗЛИЧНИ кодове: " + codes.join(", ") + ".\nОбединяват се само редове на един и същ детайл."); return; }
    const names = [...new Set(rowsSel.map(r => (r.name || "").trim().toLowerCase()).filter(Boolean))];
    const total = rowsSel.reduce((s, r) => s + (Number(r.qty) || 0), 0);
    if (!confirm(`🔗 Обединявам ${rowsSel.length} реда в ЕДИН:\n`
      + rowsSel.map(r => `• ${lfillFmt(r.date)} · ${r.name || r.code || "—"} · ${erpNum(r.qty)} бр. (${r.worker || "?"})`).join("\n")
      + `\n\nОбщо: ${erpNum(total)} бр.`
      + (names.length > 1 ? `\n⚠ Имената се РАЗЛИЧАВАТ — увери се, че наистина е същият детайл!` : "")
      + `\nПосле го заприходяваш с един бутон.`)) return;
    const base = rowsSel.slice().sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))[0];
    const merged = {
      id: lfillNextId(), date: base.date, code: codes[0] || "",
      thickness: base.thickness || rowsSel.map(r => r.thickness).find(Boolean) || "",
      name: base.name || rowsSel.map(r => r.name).find(Boolean) || "", qty: total,
      worker: [...new Set(rowsSel.map(r => (r.worker || "").trim()).filter(Boolean))].join(", "),
      workshop: wsSet[0], status: "чакащ",
      merged: rowsSel.map(r => ({ id: r.id, date: r.date, qty: r.qty, worker: r.worker || "" })),
    };
    LFILL = (LFILL || []).filter(r => !ids.includes(Number(r.id)));
    LFILL.push(merged);
    if (await lfillSave()) { try { await lfillAlarmRefresh(true); } catch (e) {} close(); openLaserFill(); }
  });
  // 🗑 Масово изтриване на избраните (САМО Данко): редовете изчезват от
  // списъка, БЕЗ движения по складовете — нищо не се заприходява/изписва.
  const delSelBtn = wrap.querySelector("#lf-del-sel");
  if (delSelBtn) delSelBtn.addEventListener("click", async () => {
    const ids = [...wrap.querySelectorAll(".lf-sel:checked")].map(x => Number(x.dataset.id));
    if (!ids.length) { alert("Маркирай с отметките вляво редовете, които да изтрия."); return; }
    await lfillLoad();
    const rowsSel = (LFILL || []).filter(r => ids.includes(Number(r.id)) && !isHandled(r));
    if (!rowsSel.length) { alert("Избраните редове вече не са чакащи — затвори и отвори прозореца наново."); return; }
    const total = rowsSel.reduce((s, r) => s + (Number(r.qty) || 0), 0);
    if (!confirm(`🗑 ИЗТРИВАМ ${rowsSel.length} ${rowsSel.length === 1 ? "ред" : "реда"} (общо ${erpNum(total)} бр.):\n`
      + rowsSel.map(r => `• ${lfillFmt(r.date)} · ${r.name || r.code || "—"} · ${erpNum(r.qty)} бр. (${r.worker || "?"})`).join("\n")
      + `\n\nНЕ влизат в Склад детайли и материал НЕ се изписва.\nИзтриването не може да се върне. Да продължа ли?`)) return;
    const delIds = rowsSel.map(r => Number(r.id));
    LFILL = (LFILL || []).filter(r => !delIds.includes(Number(r.id)));
    if (await lfillSave()) { try { await lfillAlarmRefresh(true); } catch (e) {} close(); openLaserFill(); }
  });
  // 🗑 Изтриване на ВСИЧКИ чакащи (САМО Данко) — МАСОВ ЗАПИС: снимка
  // laser_fill_backup ПРЕДИ изтриването + „↩ Върни изтритите“.
  const delAllBtn = wrap.querySelector("#lf-del-all");
  if (delAllBtn) delAllBtn.addEventListener("click", async () => {
    if (await lfillPurgePending()) { close(); openLaserFill(); }
  });
  const undoDelBtn = wrap.querySelector("#lf-undo-del");
  if (undoDelBtn) undoDelBtn.addEventListener("click", async () => {
    if (await lfillPurgeUndo()) { close(); openLaserFill(); }
  });
  // Админ: код + заприходяване + изтриване.
  wrap.querySelectorAll(".lf-code").forEach(inp => inp.addEventListener("change", async () => {
    const r = (LFILL || []).find(x => x.id === Number(inp.dataset.id)); if (!r) return;
    r.code = inp.value.trim(); await lfillSave();
  }));
  // Клиентът на чакащ ред (помага на подсказките; пази се).
  wrap.querySelectorAll(".lf-client").forEach(inp => inp.addEventListener("change", async () => {
    const r = (LFILL || []).find(x => x.id === Number(inp.dataset.id)); if (!r) return;
    r.client = inp.value.trim(); await lfillSave(); pendSlotFill(r.id);
  }));
  // 💡 Подсказки под „Код“ на чакащите БЕЗ код — още при отварянето.
  function pendSlotFill(id) {
    const r = (LFILL || []).find(x => Number(x.id) === Number(id)); if (!r) return;
    const slot = wrap.querySelector(`.lf-sugg-slot[data-id="${id}"]`); if (!slot) return;
    const inp = wrap.querySelector(`.lf-code[data-id="${id}"]`);
    const typed = inp ? inp.value.trim() : (r.code || "");
    slot.innerHTML = typed ? "" : suggHtml(suggFor({ name: r.name, client: r.client, code: "" }));
  }
  const pendBody = wrap.querySelector("#lf-pending");
  if (pendBody) {
    pending.forEach(r => pendSlotFill(r.id));
    pendBody.addEventListener("click", e => {
      // 🔍 „Намери код с AI“ за чакащ ред — клиент/име/дебелина са готови.
      const ai = e.target.closest(".lf-ai");
      if (ai && typeof openFindCode === "function") {
        const r = (LFILL || []).find(x => Number(x.id) === Number(ai.dataset.id));
        if (!r) return;
        openFindCode({ client: r.client || "", name: r.name || "", thick: r.thickness || "" }, code => {
          const inp = wrap.querySelector(`.lf-code[data-id="${r.id}"]`);
          if (inp) { inp.value = code; inp.dispatchEvent(new Event("change")); }
          const slot = wrap.querySelector(`.lf-sugg-slot[data-id="${r.id}"]`);
          if (slot) slot.innerHTML = `<span class="erp-muted" style="font-size:11px">✓ сложен код <b>${escapeHtml(code)}</b></span>`;
        });
        return;
      }
      const b = e.target.closest(".lf-sugg-btn"); if (!b) return;
      const tr = b.closest("tr"); const inp = tr && tr.querySelector(".lf-code");
      if (inp) { inp.value = b.dataset.code; inp.dispatchEvent(new Event("change")); }
      const slot = b.closest(".lf-sugg-slot");
      if (slot) slot.innerHTML = `<span class="erp-muted" style="font-size:11px">✓ сложен код <b>${escapeHtml(b.dataset.code)}</b></span>`;
    });
  }
  wrap.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", async () => {
    const r = (LFILL || []).find(x => x.id === Number(b.dataset.del)); if (!r) return;
    if (!confirm(`Да изтрия ли реда „${r.name || r.code}" (${r.qty} бр.)?`)) return;
    LFILL = LFILL.filter(x => x.id !== r.id);
    if (await lfillSave()) { try { await lfillAlarmRefresh(true); } catch (e) {} close(); openLaserFill(); }
  }));
  wrap.querySelectorAll("[data-post]").forEach(b => b.addEventListener("click", async () => {
    const r = (LFILL || []).find(x => x.id === Number(b.dataset.post)); if (!r) return;
    await lfillPost(r, () => { close(); openLaserFill(); });
  }));
}

/* ---------- Заприходяване (админ): готов детайл + изписване на ламарината ---------- */
// Материални нужди на 1 брой продукт по рецептата (рекурсивно, само материалите).
function lfillMaterialNeeds(pid) {
  const out = {};   // material_id -> количество за 1 брой
  const rec = (id, mult, anc) => {
    (ERP.linesByProduct[id] || []).forEach(l => {
      const q = mult * (Number(l.quantity) || 1);
      if (l.material_id) out[l.material_id] = (out[l.material_id] || 0) + q;
      else if (l.child_product_id && !anc.has(l.child_product_id)) rec(l.child_product_id, q, new Set([...anc, l.child_product_id]));
    });
  };
  rec(pid, 1, new Set([pid]));
  return out;
}
/* Какви операции има детайлът и коя е свършена на лазера/пресата.
   Връща { p, own, doneIdx, remaining } или null (ако ЕРП още не е зареден
   или кодът не се разпознава). */
function lfillNextOps(r) {
  if (typeof ERP === "undefined" || !ERP.products || typeof erpFlowSteps !== "function") return null;
  const code = String((r && r.code) || "").trim();
  if (!code) return null;
  const p = (ERP.products || []).find(x => String(x.code || "").trim() === code);
  if (!p) return null;
  let steps = [];
  try { steps = (erpFlowSteps({ erpProductId: p.id, erpQty: Number(r.qty) || 1 }, { toStockTop: true, noNetTop: true }) || {}).steps || []; }
  catch (e) { return null; }
  // Само операциите на САМИЯ детайл (вложените части си имат свои).
  const own = steps.filter(st => String(st.pid) === String(p.id)).sort((a, b) => (Number(a.step) || 0) - (Number(b.step) || 0));
  if (!own.length) return { p, own, doneIdx: -1, remaining: [] };
  let doneIdx = own.findIndex(st => String(st.workshop || "") === String(r.workshop || "Лазери"));
  if (doneIdx < 0) doneIdx = 0;   // пълнежът е първата операция
  return { p, own, doneIdx, remaining: own.slice(doneIdx + 1) };
}

// Изписване на материала по рецептата (ламарината за нарязаното).
async function lfillConsumeMaterial(p, qty, r) {
  const needs = lfillMaterialNeeds(p.id);
  const rows = Object.keys(needs).map(mid => ({
    material_id: Number(mid), kind: "изписване", quantity: -(needs[mid] * qty),
    ref: "пълнеж:" + r.id, note: "ПЪЛНЕЖ → " + (p.code || ""),
  }));
  if (!rows.length) return { ok: true, count: 0 };
  const c = await sb.from("stock_movements").insert(rows);
  if (c.error) return { ok: false, error: c.error.message, count: 0 };
  return { ok: true, count: rows.length };
}
function lfillNeedsText(p, qty) {
  const needs = lfillMaterialNeeds(p.id);
  return Object.keys(needs).map(mid => {
    const m = ERP.matById[mid] || {};
    return `• ${m.code || ""} ${m.name || "материал " + mid}: ${erpNum(needs[mid] * qty)} ${m.unit || ""}`;
  }).join("\n");
}

/* 🧠 Самообучение: при заприходяване запомняме „клиент + написаното име →
   този продукт“ (псевдонимите на „Разчети заявка AI“). Следващият пълнеж
   със същото описание за същия клиент получава кода като ⭐ предложение.
   Тихо е — провал тук не пречи на заприходяването. */
function lfillLearnName(r, p) {
  if (typeof erpAILearnAliases !== "function") return;
  const client = String((r && r.client) || "").trim();
  const name = String((r && r.name) || "").trim();
  if (!client || !name || !p || !p.id) return;
  try { erpAILearnAliases(null, client, [{ code: name, productId: p.id, clientName: client }]).catch(() => {}); }
  catch (e) { /* подсказките са бонус — не спират работата */ }
}

async function lfillPost(r, done) {
  if (typeof erpEnsureLoaded === "function") { try { await erpEnsureLoaded(); } catch (e) {} }
  const code = String(r.code || "").trim();
  if (!code) { alert("Първо въведи КОД на детайла (в колоната Код) — по него се заприходява."); return; }
  const p = (ERP.products || []).find(x => String(x.code || "").trim() === code);
  if (!p) { alert(`Няма продукт с код ${code} в ЕРП. Провери кода (или създай продукта).`); return; }
  const qty = Number(r.qty) || 0;
  if (!(qty > 0)) { alert("Невалиден брой."); return; }

  const nx = lfillNextOps(r);
  // Детайл с ОЩЕ операции НЕ се пуска от Пълнежа (Данко, 17.12.2026) —
  // отчита се в Цеховете по заявката/поръчката; записът тук е само информация.
  if (nx && nx.remaining.length) {
    alert(`⛔ „${p.code}“ има още ${nx.remaining.length} ${nx.remaining.length === 1 ? "операция" : "операции"} след рязането:\n`
      + nx.remaining.map(st => `• ${st.operation || "?"} → ${st.workshop || "?"}`).join("\n")
      + `\n\nОт Пълнежа НЕ се пуска производство — детайлът се отчита в Цеховете по заявката/поръчката.\nРедът тук е само запис; може само да се изтрие.`);
    return;
  }

  // Последна (или единствена) операция → готовият детайл влиза в склада.
  const needTxt = lfillNeedsText(p, qty);
  if (!confirm(`Заприходявам „${p.code} ${p.name}" — ${qty} бр. в Склад Детайли (пълнеж от ${lfillFmt(r.date)}, ${r.worker || ""}).`
    + (nx && nx.own.length ? `\n\n(Няма следващи операции — това е готов детайл.)` : "")
    + (needTxt ? `\n\nОт склад Материали ще се изпише:\n${needTxt}` : "\n\n(Продуктът няма материали в рецептата — складът за материали не се пипа.)"))) return;

  const ref = "пълнеж:" + r.id;
  // 1) Готовият детайл влиза в Склад Детайли.
  const ins = await sb.from("product_movements").insert({ product_id: Number(p.id), kind: "заприходяване", quantity: qty, ref, note: `ПЪЛНЕЖ ${lfillFmt(r.date)} · ${r.worker || ""} · ${r.name || ""}`.trim() });
  if (ins.error) { alert("Грешка при заприходяване: " + ins.error.message + "\n(Пусни erp-detail-stock.sql, ако таблицата липсва.)"); return; }
  // 2) Ламарината (и другите материали по рецептата) се изписват от склад Материали.
  const mat = await lfillConsumeMaterial(p, qty, r);
  if (!mat.ok) alert("Детайлът е заприходен, но изписването на материала се провали: " + mat.error);

  r.status = "заприходен"; r.code = code; r.productId = p.id; r.postedAt = lfillToday();
  r.postedBy = (typeof MY_ACCESS !== "undefined" && MY_ACCESS.email) || "";
  await lfillSave();
  lfillLearnName(r, p);   // 🧠 запомня „клиент + име → този код" за следващите подсказки
  try { await lfillAlarmRefresh(true); } catch (e) {}
  try { if (typeof erpLoadAll === "function") await erpLoadAll(); } catch (e) {}
  alert(`✅ Готово: ${qty} бр. „${p.code}" са в Склад Детайли${mat.count ? " и материалът е изписан" : ""}.`);
  if (done) done();
}

/* ---------- 🗑 ИЗТРИВАНЕ НА ВСИЧКИ ЧАКАЩИ (Данко, 17.12.2026) ----------
   Еднократно разчистване на натрупаните стари записи + занапред.
   МАСОВ ЗАПИС = СНИМКА + „ВЪРНИ“: преди изтриването чакащите редове се
   пазят в app_config id="laser_fill_backup" { saved, rows }, а
   „↩ Върни изтритите“ (lfillPurgeUndo) ги връща в списъка.
   Нищо НЕ се пипа по складовете — редовете са само информация. */
async function lfillPurgePending() {
  const pendingOf = () => (LFILL || []).filter(r => !(r.status === "заприходен" || r.status === "в цех"));
  if (!(await lfillLoad())) { alert("Списъкът на Пълнежа не се зареди — нищо не е изтрито. Провери връзката и опитай пак."); return false; }
  let rows = pendingOf();
  if (!rows.length) { alert("Няма чакащи редове за изтриване."); return false; }
  const total0 = rows.reduce((s, r) => s + (Number(r.qty) || 0), 0);
  const listTxt = rows.slice(0, 15).map(r => `• ${lfillFmt(r.date)} · ${r.code || r.name || "—"} · ${erpNum(r.qty)} бр. (${r.worker || "?"})`).join("\n")
    + (rows.length > 15 ? `\n… и още ${rows.length - 15} реда` : "");
  if (!confirm(`🗑 ИЗТРИВАМ ВСИЧКИ ${rows.length} чакащи реда (общо ${erpNum(total0)} бр.):\n${listTxt}\n\nНищо НЕ влиза в Склад детайли и материал НЕ се изписва.\nПреди изтриването се пази снимка — връща се с „↩ Върни изтритите“.\nДа продължа ли?`)) return false;
  // ПРЯСНО четене СЛЕД потвърждението — докато диалогът е стоял отворен,
  // цехът може да е записал нови редове (иначе бихме ги загубили без снимка).
  if (!(await lfillLoad())) { alert("Списъкът на Пълнежа не се зареди — нищо не е изтрито. Провери връзката и опитай пак."); return false; }
  rows = pendingOf();
  if (!rows.length) { alert("Няма вече чакащи редове — списъкът е бил опреснен междувременно."); return false; }
  const total = rows.reduce((s, r) => s + (Number(r.qty) || 0), 0);
  // 1) СНИМКАТА — преди каквото и да е писане.
  const saved = new Date().toISOString();
  const bk = await sb.from("app_config").upsert({ id: "laser_fill_backup", data: { saved, rows }, updated_at: saved });
  if (bk.error) { alert("Снимката за връщане не се записа: " + bk.error.message + "\nНИЩО не е изтрито."); return false; }
  // 2) Остават само обработените (заприходени / исторически „в цех“).
  LFILL = (LFILL || []).filter(r => r.status === "заприходен" || r.status === "в цех");
  if (!(await lfillSave())) return false;
  try { await lfillAlarmRefresh(true); } catch (e) {}
  alert(`✅ Изтрити ${rows.length} реда (${erpNum(total)} бр.).\nАко нещо не е наред — „↩ Върни изтритите“.`);
  return true;
}

/* „↩ Върни изтритите“ — връща редовете от последната снимка. Ид-та, които
   междувременно са заети от нови редове, получават нови (чакащ ред никъде
   не е сочен по id — безопасно е). */
async function lfillPurgeUndo() {
  const r = await sb.from("app_config").select("data").eq("id", "laser_fill_backup").maybeSingle();
  const b = r && r.data && r.data.data;
  if (!b || !b.rows || !b.rows.length) { alert("Няма запазено изтриване за връщане."); return false; }
  if (!confirm(`↩ Връщам ${b.rows.length} изтрити реда (снимка от ${lfillFmt((b.saved || "").slice(0, 10))})?`)) return false;
  // Без успешно зареден списък НЕ пишем — иначе бихме презаписали базата
  // само с върнатите редове и бихме загубили обработените.
  if (!(await lfillLoad())) { alert("Списъкът на Пълнежа не се зареди — нищо не е върнато. Провери връзката и опитай пак."); return false; }
  let n = 0;
  b.rows.forEach(row => {
    const have = (LFILL || []).some(x => Number(x.id) === Number(row.id));
    LFILL.push(have ? { ...row, id: lfillNextId() } : row);
    n++;
  });
  if (!(await lfillSave())) return false;
  try { await sb.from("app_config").upsert({ id: "laser_fill_backup", data: { saved: b.saved, undone: new Date().toISOString(), rows: [] }, updated_at: new Date().toISOString() }); } catch (e) {}
  try { await lfillAlarmRefresh(true); } catch (e) {}
  alert(`↩ Върнати ${n} реда.`);
  return true;
}

/* ---------- Броячът на бутона „🔥 ПЪЛНЕЖ“ ----------
   От 17.12.2026 записите са само информативни (не влизат в склада), затова
   алармата „натрупано за заприходяване“ е МАХНАТА — остава тихият брояч
   на записаните редове върху бутона. */
let LFILL_ALARM_AT = 0;              // кога последно четохме (за да не удряме базата на всеки рендер)

function lfillPendingRows() { return (LFILL || []).filter(r => r.status !== "заприходен" && r.status !== "в цех"); }

/* Опреснява брояча на бутона. force = чете базата наново. */
async function lfillAlarmRefresh(force) {
  const now = Date.now();
  if (force || !LFILL || (now - LFILL_ALARM_AT) > 60000) {
    try { await lfillLoad(); LFILL_ALARM_AT = now; } catch (e) { return; }
  }
  const n = lfillPendingRows().length;

  const b = document.getElementById("btn-laser-fill");
  if (b) {
    let bd = b.querySelector(".lf-badge");
    if (n > 0) {
      if (!bd) { bd = document.createElement("span"); bd.className = "msg-badge lf-badge"; b.appendChild(bd); }
      bd.textContent = String(n);
      bd.hidden = false;
      b.title = `${n} записани реда в ПЪЛНЕЖ (информативно)`;
    } else if (bd) { bd.hidden = true; }
    b.classList.remove("lf-alarm");
  }

  // Голямата червена лента е МАХНАТА (Данко, 14.12.2026): алармата е само
  // мигащият бутон „🔥 ПЪЛНЕЖ“ с брояча — на мястото на Excel (за печат).
  const host = document.getElementById("lfill-alarm");
  if (host) { host.hidden = true; host.innerHTML = ""; }
}

/* ---------- Бутонът ---------- */
function laserFillInit() {
  const b = document.getElementById("btn-laser-fill");
  if (b) b.addEventListener("click", openLaserFill);
}
document.addEventListener("DOMContentLoaded", laserFillInit);
