/* Данко Системс — „🪚 РАЗКРОЙ ТРЪБИ V2“: простият екран за оператора
   (Бинков), който не работи с компютри. Целият екран са ГОЛЕМИ
   правоъгълници (4 колони), всеки = една задача за рязане, наредени по
   ВИД ТРЪБА. В правоъгълника: видът тръба, L за рязане, оставащата
   бройка, № на поръчката и клиентът. Цъкаш правоъгълника → голям диалог
   с едно число (предложено = всичко оставащо) и един зелен бутон —
   отчетът минава по СЪЩАТА верига като Цехове (logProduction: поточният
   гейт, дневникът, складът, следващата операция).
   Бутонът „🖨 Листове · Етикети · Чертежи“ отваря Запазените разкрои
   (app_config cut_saved — пълнят се от „Печат за Бинков“ в Подготовка за
   производство) и печата наново разкроя, палетните етикети и чертежите
   през готовите функции от erp-cutlist.js.
   Изгледът е ПО ПОДРАЗБИРАНЕ за цеха; „↩ Обикновен изглед“ връща старата
   таблица (пази се на устройството в localStorage). */

let TUBES_V2 = true;
try { TUBES_V2 = localStorage.getItem("tubes_v2") !== "0"; } catch (e) {}

// Филтрите на простия изглед (Данко, 19.12.2026): по вид тръба/материал и
// по заявка. Живеят само в паметта — при презареждане екранът пак е пълен.
let TV2_FMAT = "";
let TV2_FORD = "";

function tubesV2Active() {
  if (!TUBES_V2) return false;
  if (typeof PROD_MODE !== "undefined" && PROD_MODE) return false;         // Планирането — не
  if (typeof TASKS_ARCHIVE !== "undefined" && TASKS_ARCHIVE) return false; // Архивът — старата таблица
  const ws = (typeof currentWorkshop === "function") ? currentWorkshop() : "";
  return /разкрой\s*тръби/i.test(String(ws || ""));
}

/* Дължината за рязане — от името на детайла („Тръба … L=940“, и къси L=60). */
function tv2Len(t) {
  const m = String(t.product || "").match(/L\s*=?\s*(\d{2,5})(?!\d)/i);
  return m ? Number(m[1]) : 0;
}
/* Видът тръба = името БЕЗ частта с дължината (по нея се групира). */
function tv2Type(t) {
  const s = String(t.product || "")
    .replace(/[,·]?\s*L\s*=?\s*\d{2,5}\s*(мм|mm)?\.?/i, " ")
    .replace(/\s{2,}/g, " ").replace(/[\s,·\-–]+$/, "").trim();
  return s || String(t.product || "—");
}
/* Ключът за групиране търпи различните изписвания на един и същи вид:
   „30 х 20 х 0.9“ = „30х20х0,9“ (кирилско/латинско х, запетая/точка,
   интервали около х-а) — иначе един вид се пръска на няколко групи
   и плочките излизат една под друга (Данко, 14.12.2026). */
function tv2TypeKey(t) {
  return tv2Type(t).toLowerCase()
    .replace(/х/g, "x").replace(/ø|ф/g, "d")
    .replace(/,/g, ".")
    .replace(/\s*x\s*/g, "x")
    .replace(/\s+/g, " ").trim();
}

/* Наличност на материала за цяла ГРУПА (вид тръба) — за сивата лента
   (Данко, 14.12.2026): сумира оставащите бройки и разхода по рецептата
   (t.source.materials: mid + per) на задачите от групата и гледа склада
   (ERP.matById[mid].stock, зарежда се от erpRefreshMatStock). Връща null,
   докато складът не е зареден или задачите нямат материал (ръчни). */
function tv2GroupMat(list) {
  if (typeof ERP === "undefined" || !ERP.matById) return null;
  const agg = {};   // mid -> { need }
  let remAll = 0;
  list.forEach(t => {
    const rem = Math.max(0, (Number(t.qty) || 0) - (Number(t.produced) || 0));
    const mats = (t.source && t.source.flow && Array.isArray(t.source.materials)) ? t.source.materials : [];
    if (!rem || !mats.length) return;
    let counted = false;
    mats.forEach(m => {
      const per = Number(m.per) || 0;
      if (!(per > 0)) return;
      (agg[m.mid] || (agg[m.mid] = { need: 0 })).need += per * rem;
      counted = true;
    });
    if (counted) remAll += rem;
  });
  const mids = Object.keys(agg);
  if (!mids.length || !remAll) return null;
  // Водещият материал: самата тръба/профилът; ако не се познае по името —
  // този с най-голям разход.
  let mid = mids.find(k => /тръб|проф|квадрат/i.test(String((ERP.matById[k] || {}).name || "")));
  if (!mid) { mid = mids[0]; mids.forEach(k => { if (agg[k].need > agg[mid].need) mid = k; }); }
  const mat = ERP.matById[mid];
  if (!mat || mat.stock === undefined || mat.stock === null) return null;
  const need = agg[mid].need, have = Math.max(0, Number(mat.stock) || 0);
  const approx = need > 0 ? Math.floor(have * remAll / need) : 0;
  return {
    mid: Number(mid), name: mat.name || "", code: mat.code || "", unit: mat.unit || "",
    need, have, rem: remAll, approx: Math.min(approx, 999999), enough: have >= need - 1e-9,
  };
}

/* ⇄ Смяна на материала за ГРУПАТА (Данко, 14.12.2026): рецептата пише
   напр. 30х30х1.5, но режем и от 30х30х1.4. Смяната пипа САМО пуснатите
   задачи от групата (копието в t.source.materials) — отчитането занапред
   ИЗПИСВА НОВИЯ материал от склада. Рецептата НЕ се пипа (бъдещите
   пускания пак са по нея; постоянна смяна — от „Липсващи материали“).
   Паметта на замените (mat_swap_memory) е същата като там. */
async function tubesV2MatSwap(g) {
  if (typeof erpEnsureLoaded === "function") { try { await erpEnsureLoaded(); } catch (e) {} }
  if (typeof ERP === "undefined" || !ERP.matById) { alert("Складът на материалите още не е зареден — опитай пак след момент."); return; }
  const m = tv2GroupMat(g.list);
  if (!m || !m.mid) { alert("Задачите от тази група не носят материал по рецепта — няма какво да се сменя."); return; }
  const mid = Number(m.mid);
  const oldM = ERP.matById[mid] || {};
  const affected = g.list.filter(t => t.source && Array.isArray(t.source.materials) && t.source.materials.some(mm => Number(mm.mid) === mid));
  const mem = (typeof erpMatSwapMemory === "function") ? await erpMatSwapMemory() : {};
  const optTxt = x => `${x.code || ""} · ${x.name || ""}`;
  const sugg = Object.entries(mem[String(mid)] || {})
    .map(([nmid, n]) => ({ m: ERP.matById[Number(nmid)], nmid: Number(nmid), n: Number(n) || 0 }))
    .filter(x => x.m && Number(x.nmid) !== mid)
    .sort((a, b) => b.n - a.n).slice(0, 3);
  const mats = (ERP.materials || Object.values(ERP.matById || {}))
    .slice().sort((a, b) => String(a.code || "").localeCompare(String(b.code || ""), "bg", { numeric: true }));
  const { wrap, close } = erpDialog(`
    <h3>⇄ Смяна на материал — ${escapeHtml(g.type)}</h3>
    <p style="margin:0 0 8px">Сега задачите теглят: <b>${escapeHtml(oldM.code || "")} ${escapeHtml(oldM.name || "")}</b>
      <span class="erp-muted">(наличност: ${erpNum(oldM.stock || 0)} ${escapeHtml(oldM.unit || "")})</span></p>
    ${sugg.length ? `<p style="margin:0 0 4px">Обичайна замяна (помни се от предишните):</p>
      <p style="margin:0 0 8px">${sugg.map(s2 => `<button type="button" class="btn btn-small tv2-ms-sugg" data-v="${escapeAttr(optTxt(s2.m))}">⇄ ${escapeHtml(optTxt(s2.m))} <span class="erp-muted">· ${s2.n}×</span></button>`).join(" ")}</p>` : ""}
    <label>Нов материал
      <input type="text" id="tv2-ms-new" list="tv2-ms-mats" placeholder="код или име от Склад материали…" value="${sugg.length ? escapeAttr(optTxt(sugg[0].m)) : ""}" autocomplete="off" />
      <datalist id="tv2-ms-mats">${mats.map(x => `<option value="${escapeAttr(optTxt(x))}">${escapeHtml("налично: " + erpNum(x.stock || 0) + " " + (x.unit || ""))}</option>`).join("")}</datalist>
    </label>
    <p class="hint" style="margin:6px 0 0">Сменят се <b>${affected.length}</b> ${affected.length === 1 ? "задача" : "задачи"} от тази група — отчитането занапред ще ИЗПИСВА новия материал от склада. Рецептата НЕ се пипа (бъдещите пускания пак са по нея). Връща се със същия бутон — смяна обратно.</p>
    <div id="tv2-ms-st" class="erp-muted" style="margin-top:6px"></div>
    <div class="erp-dialog-actions"><button type="button" class="btn" id="tv2-ms-cancel">Отказ</button><button type="button" class="btn btn-primary" id="tv2-ms-go">⇄ Замени</button></div>`);
  wrap.querySelector("#tv2-ms-cancel").addEventListener("click", close);
  wrap.querySelectorAll(".tv2-ms-sugg").forEach(b => b.addEventListener("click", () => { wrap.querySelector("#tv2-ms-new").value = b.dataset.v; }));
  wrap.querySelector("#tv2-ms-go").addEventListener("click", async () => {
    const st = wrap.querySelector("#tv2-ms-st");
    const val = (wrap.querySelector("#tv2-ms-new").value || "").trim();
    const code = val.split("·")[0].trim();
    const newM = mats.find(x => optTxt(x) === val) || mats.find(x => String(x.code || "").trim() === code && code);
    if (!newM) { st.textContent = "⚠ Избери материал от списъка (код · име)."; return; }
    if (Number(newM.id) === mid) { st.textContent = "⚠ Това е същият материал."; return; }
    if (!confirm(`⇄ Сменям материала на ${affected.length} ${affected.length === 1 ? "задача" : "задачи"} „${g.type}“:\n`
      + `${oldM.code || ""} ${oldM.name || ""} → ${newM.code || ""} ${newM.name || ""}\n\n`
      + affected.map(t => ` • ${t.code || ""} ${t.product || ""} — остават ${Math.max(0, (Number(t.qty) || 0) - (Number(t.produced) || 0))} бр.`).join("\n")
      + `\n\nОтчитането занапред изписва ${newM.name || "новия материал"} от склада. Продължавам?`)) return;
    const go = wrap.querySelector("#tv2-ms-go");
    go.disabled = true; st.textContent = "Записвам…";
    for (const t of affected) {
      t.source.materials.forEach(mm => { if (Number(mm.mid) === mid) mm.mid = Number(newM.id); });
      try { await tSaveTask(t); } catch (e) {}
    }
    if (typeof erpMatSwapRemember === "function") { try { await erpMatSwapRemember(mid, Number(newM.id)); } catch (e) {} }
    st.textContent = "✓ Готово.";
    setTimeout(() => { close(); renderTasks(); }, 400);
  });
}

function tubesV2Render() {
  const tm = document.getElementById("tasks-modal");
  const box = document.getElementById("tubes-v2");
  if (!box) return;
  if (tm) {
    tm.classList.add("tubes2-mode");
    tm.classList.remove("ws-pick-mode", "lv2-mode", "abk2-mode", "weld2-mode");
  }
  const wv = document.getElementById("weld-v2");
  if (wv) wv.hidden = true;
  box.hidden = false;

  const ws = (typeof currentWorkshop === "function" && currentWorkshop()) || "РАЗКРОЙ ТРЪБИ";
  const flowMap = (typeof erpSeriesProduced === "function") ? erpSeriesProduced(TASKS) : {};
  const allRows = (TASKS || [])
    .filter(t => !(t.source && t.source.kind === "extra"))
    .filter(t => taskIsOpen(t) && wsInScope(t.workshop, ws))
    .sort((a, b) => tv2TypeKey(a).localeCompare(tv2TypeKey(b), "bg")
      || tv2Len(a) - tv2Len(b)
      || String(a.code || "").localeCompare(String(b.code || ""), "bg"));

  // Възможностите за филтрите — от ВСИЧКИ задачи (не от вече филтрираните).
  const fTypes = [];
  allRows.forEach(t => { const k = tv2TypeKey(t); if (!fTypes.some(x => x.key === k)) fTypes.push({ key: k, label: tv2Type(t) }); });
  const fOrders = [...new Set(allRows.flatMap(t => (typeof taskOrderNos === "function" ? taskOrderNos(t) : []).filter(Boolean).map(String)))]
    .sort((a, b) => a.localeCompare(b, "bg", { numeric: true }));
  if (TV2_FMAT && !fTypes.some(x => x.key === TV2_FMAT)) TV2_FMAT = "";
  if (TV2_FORD && !fOrders.includes(TV2_FORD)) TV2_FORD = "";
  const rows = allRows
    .filter(t => !TV2_FMAT || tv2TypeKey(t) === TV2_FMAT)
    .filter(t => !TV2_FORD || (typeof taskOrderNos === "function" ? taskOrderNos(t) : []).map(String).includes(TV2_FORD));

  const me = (typeof MY_WORKER !== "undefined" && MY_WORKER) ? ` · 👷 ${escapeHtml(MY_WORKER)}` : "";
  // Преглед на чертежа при посочване с МИШКА (draw-preview.js): на компютър
  // бутонът „ЧЕРТЕЖ“ показва голям прозорец при hover, кликът си печата.
  // На таблет/телефон (без hover) бутонът е обикновен — само печата.
  const hov = typeof matchMedia === "function" && matchMedia("(hover: hover)").matches;
  const tileHtml = t => {
    const q = Number(t.qty) || 0, pr = Number(t.produced) || 0, left = Math.max(0, q - pr);
    const ready = (typeof taskIsReady !== "function") || taskIsReady(t, flowMap);
    const len = tv2Len(t);
    const nos = (typeof taskOrderNos === "function" ? taskOrderNos(t) : []).filter(Boolean);
    // Операция, която НЕ е рязане (напр. „Набиване гайка" на телескопичната
    // тръба 101651), се изписва едро на плочката — иначе изглежда като още
    // една тръба за рязане (Данко, 19.12.2026).
    const opName = String(t.operation || "").trim();
    const opBadge = opName && !/ряз/i.test(opName) ? `<div class="tv2-opname">🔧 ${escapeHtml(opName.toUpperCase())}</div>` : "";
    return `<div class="tv2-tile${ready ? "" : " tv2-wait"}" data-tid="${escapeAttr(String(t.id))}">
      <div class="tv2-type">${escapeHtml(tv2Type(t))}</div>
      ${opBadge}
      <div class="tv2-len">${len ? `L = ${erpNum(len)} <small>мм</small>` : "&nbsp;"}</div>
      <div class="tv2-qty">${erpNum(left)} <small>бр.</small></div>
      ${pr > 0 ? `<div class="tv2-done-note">готови ${erpNum(pr)} от ${erpNum(q)}</div>` : ""}
      ${ready ? "" : `<div class="tv2-waitlbl">⏳ чака друг цех</div>`}
      <div class="tv2-meta">${nos.map(n => "№" + escapeHtml(String(n))).join(", ") || "—"}${t.client ? " · " + escapeHtml(t.client) : ""}</div>
      <div class="tv2-code">${escapeHtml(t.code || "")}</div>
      <div class="tv2-acts">
        <button type="button" class="btn tv2-lbl${t.lblPrintedAt ? " tv2-printed" : ""}" data-tid="${escapeAttr(String(t.id))}" title="${t.lblPrintedAt ? `Етикетът е принтиран на ${escapeAttr(typeof erpDMY === "function" ? (erpDMY(t.lblPrintedAt) || t.lblPrintedAt) : t.lblPrintedAt)}${t.lblPrintedBy ? " от " + escapeAttr(t.lblPrintedBy) : ""} — може пак` : "Принтира палетния етикет на тази задача"}">🏷 ЕТИКЕТ${t.lblPrintedAt ? ` <span class="tv2-ok">✓</span>` : ""}</button>
        ${(() => {
          const f0 = Array.isArray(t.files) ? t.files.find(x => x && x.url) : null;
          const dpCls = hov ? (f0 ? " dp-file" : " dp-code") : "";
          const dpAttrs = !hov ? "" : f0
            ? ` data-url="${escapeAttr(f0.url)}" data-name="${escapeAttr(f0.name || "чертеж")}" data-type="${escapeAttr(f0.type || "")}" data-code="${escapeAttr(t.code || "")}"`
            : ` data-code="${escapeAttr(t.code || "")}"`;
          return `<button type="button" class="btn tv2-drw${dpCls}" data-tid="${escapeAttr(String(t.id))}"${dpAttrs} title="Принтира чертежа на детайла${hov ? " · посочи с мишката за преглед" : ""}">📄 ЧЕРТЕЖ</button>`;
        })()}
      </div>
      <div class="tv2-go">✅ ОТЧЕТИ НАРЯЗАНОТО</div>
    </div>`;
  };

  // Групите (вид тръба) с лентата им + наличността на материала.
  const groups = [];
  rows.forEach(t => {
    const key = tv2TypeKey(t);
    if (!groups.length || groups[groups.length - 1].key !== key) groups.push({ key, type: tv2Type(t), list: [] });
    groups[groups.length - 1].list.push(t);
  });
  const adm = !(typeof amWorker === "function" && amWorker());
  const tiles = groups.map((g, gi) => {
    const m = tv2GroupMat(g.list);
    let matHtml = "";
    if (m) {
      const tip = `${m.code ? m.code + " " : ""}${m.name}: налично ${erpNum(m.have)} ${m.unit}, трябват ~${erpNum(Math.ceil(m.need))} ${m.unit} за оставащите ${erpNum(m.rem)} бр.`;
      matHtml = m.enough
        ? `<span class="tv2-mat tv2-mat-ok" title="${escapeAttr(tip)}">✅ има материал (${erpNum(m.have)} ${escapeHtml(m.unit || "")})</span>`
        : m.approx > 0
          ? `<span class="tv2-mat tv2-mat-low" title="${escapeAttr(tip)}">⚠ материалът стига за приблизително ${erpNum(m.approx)} от ${erpNum(m.rem)} бр. (налично ${erpNum(m.have)} ${escapeHtml(m.unit || "")})</span>`
          : `<span class="tv2-mat tv2-mat-no" title="${escapeAttr(tip)}">⛔ няма материал в склада</span>`;
    }
    // ⇄ Смяна на материала — винаги, независимо дали наличността стига
    // (Данко, 14.12.2026); само за админ/офис, не за цеховия акаунт.
    const swapBtn = (m && adm)
      ? `<button type="button" class="btn btn-small tv2-mat-swap" data-gi="${gi}" title="Режем от друг материал (напр. 1.5 → 1.4): смяната важи за задачите от групата и отчитането изписва новия материал от склада">⇄ Смени материала</button>`
      : "";
    return `<div class="tv2-group"><span>▶ ${escapeHtml(g.type)}</span>${matHtml}${swapBtn}</div>` + g.list.map(tileHtml).join("");
  }).join("");

  const sel = document.getElementById("task-workshop");
  const canBack = sel && sel.options.length > 1;
  box.innerHTML = `
    <div class="tv2-bar">
      ${canBack ? `<button type="button" class="btn btn-small" id="tv2-back" title="Обратно към екрана с всички цехове">← Цехове</button>` : ""}
      <span class="tv2-title">🪚 РАЗКРОЙ НА ТРЪБИ <span class="tv2-cnt">${rows.length} ${rows.length === 1 ? "задача" : "задачи"}${me}</span></span>
      <span class="spacer"></span>
      <button type="button" class="btn btn-primary tv2-big" id="tv2-sheets">🖨 Листове · Етикети · Чертежи</button>
      <button type="button" class="btn btn-small" id="tv2-v1" title="Старата таблица с филтрите (изборът се помни на този компютър)">↩ Обикновен изглед</button>
    </div>
    <div class="tv2-filters">
      <label>Вид материал
        <select id="tv2-fmat"><option value="">— всички —</option>${fTypes.map(x => `<option value="${escapeAttr(x.key)}" ${x.key === TV2_FMAT ? "selected" : ""}>${escapeHtml(x.label)}</option>`).join("")}</select>
      </label>
      <label>Заявка
        <select id="tv2-ford"><option value="">— всички —</option>${fOrders.map(n => `<option ${n === TV2_FORD ? "selected" : ""}>${escapeHtml(n)}</option>`).join("")}</select>
      </label>
      ${(TV2_FMAT || TV2_FORD) ? `<button type="button" class="btn tv2-fclear" id="tv2-fclear">✕ Покажи всичко</button><span class="tv2-fcnt">показани ${rows.length} от ${allRows.length} задачи</span>` : ""}
    </div>
    ${rows.length ? `<div class="tv2-grid">${tiles}</div>`
      : `<p class="tv2-empty">${(TV2_FMAT || TV2_FORD) ? "Няма задачи по тези филтри — натисни „✕ Покажи всичко”." : "🎉 Няма задачи за рязане — всичко е отчетено."}</p>`}`;

  box.querySelectorAll(".tv2-tile").forEach(el => el.addEventListener("click", e => {
    if (e.target.closest(".tv2-lbl,.tv2-drw")) return;   // бутоните си имат своя работа
    const t = (TASKS || []).find(x => String(x.id) === el.dataset.tid);
    if (t) tubesV2Report(t);
  }));
  box.querySelectorAll(".tv2-mat-swap").forEach(b => b.addEventListener("click", e => {
    e.stopPropagation();
    const g = groups[Number(b.dataset.gi)];
    if (g) tubesV2MatSwap(g);
  }));
  const tFor = b => (TASKS || []).find(x => String(x.id) === b.dataset.tid);
  box.querySelectorAll(".tv2-lbl").forEach(b => b.addEventListener("click", () => { const t = tFor(b); if (t) tubesV2Label(t, b); }));
  box.querySelectorAll(".tv2-drw").forEach(b => b.addEventListener("click", () => { const t = tFor(b); if (t) tubesV2Drawing(t, b); }));
  const fMat = box.querySelector("#tv2-fmat");
  if (fMat) fMat.addEventListener("change", () => { TV2_FMAT = fMat.value; tubesV2Render(); });
  const fOrd = box.querySelector("#tv2-ford");
  if (fOrd) fOrd.addEventListener("change", () => { TV2_FORD = fOrd.value; tubesV2Render(); });
  const fClr = box.querySelector("#tv2-fclear");
  if (fClr) fClr.addEventListener("click", () => { TV2_FMAT = ""; TV2_FORD = ""; tubesV2Render(); });
  const back = box.querySelector("#tv2-back");
  if (back) back.addEventListener("click", () => { WS_PICKED = false; renderTasks(); });
  const sb2 = box.querySelector("#tv2-sheets");
  if (sb2) sb2.addEventListener("click", tubesV2Sheets);
  const v1 = box.querySelector("#tv2-v1");
  if (v1) v1.addEventListener("click", () => {
    TUBES_V2 = false;
    try { localStorage.setItem("tubes_v2", "0"); } catch (e) {}
    if (typeof applyTasksAccess === "function") applyTasksAccess();   // показва бутона „🪚 Прост изглед“
    renderTasks();
  });
}

/* 🏷 ЕТИКЕТ направо от плочката: първо търси реда на този код в Запазените
   разкрои (там са точната тръба, дължината и бройките по заявка) — печата
   СЪЩИЯ палетен етикет като офиса. Ако го няма там, етикетът се строи от
   самата задача. */
async function tubesV2Label(t, btn) {
  if (typeof cutPrintLabels !== "function") { alert("Модулът за етикетите не е зареден — презареди страницата."); return; }
  if (btn) { btn.disabled = true; btn.textContent = "…"; }
  let row = null;
  try {
    if (typeof cutSavedLoad === "function") {
      CUT_SAVED = null;
      const list = await cutSavedLoad();
      // Редът се търси по кода НА ДЕТАЙЛА *И* по заявката на задачата —
      // иначе първият стар лист със същия детайл печаташе чужди бройки
      // (заявка 387/400 бр. вадеше етикет 388/300 бр. — Данко, 19.12.2026).
      const myNos = (typeof taskOrderNos === "function" ? taskOrderNos(t) : []).filter(Boolean).map(x => String(x).trim());
      outer: for (const s of (list || [])) {
        for (const r of (s.rows || [])) {
          const srcs = (r.srcs || []).filter(x => String(x.nodeCode || x.prodCode || "").trim() === String(t.code || "").trim() && String(t.code || "").trim()
            && (!myNos.length || myNos.includes(String(x.no || "").trim())));
          if (srcs.length) { row = { name: r.name, lenMm: r.lenMm, cuts: srcs.reduce((a, x) => a + (Number(x.cuts) || 0), 0), srcs, label: true }; break outer; }
        }
      }
    }
  } catch (e) {}
  if (!row) {
    const q = Number(t.qty) || 0, left = Math.max(0, q - (Number(t.produced) || 0));
    row = {
      name: tv2Type(t), lenMm: tv2Len(t), cuts: left || q, label: true,
      srcs: [{ client: t.client || "", no: (typeof taskOrderNos === "function" && taskOrderNos(t)[0]) || "", prodCode: t.code || "", prod: t.product || "", prodQty: q, cuts: left || q }],
    };
  }
  if (btn) { btn.disabled = false; }
  cutPrintLabels([row]);
  // ✓ Отбелязваме НА ЗАДАЧАТА, че етикетът е пуснат за печат — бутонът
  // позеленява на всички устройства (и след презареждане).
  t.lblPrintedAt = new Date().toISOString().slice(0, 10);
  t.lblPrintedBy = (typeof MY_WORKER !== "undefined" && MY_WORKER) || (typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.email) || "";
  if (btn) { btn.classList.add("tv2-printed"); btn.innerHTML = `🏷 ЕТИКЕТ <span class="tv2-ok">✓</span>`; }
  if (typeof tSaveTask === "function") { try { await tSaveTask(t); } catch (e) { /* печатът е минал — отметката ще се сложи при следващ печат */ } }
}

/* 📄 ЧЕРТЕЖ направо от плочката: файлът на задачата (📎), а ако няма —
   чертежът на продукта от Склад детайли (по кода). Печата през същата
   машина като „Чертежи“ в Подготовка за производство. */
async function tubesV2Drawing(t, btn) {
  if (typeof cutPrintFile !== "function") { alert("Модулът за печата не е зареден — презареди страницата."); return; }
  if (btn) { btn.disabled = true; btn.textContent = "…"; }
  let f = null;
  const fl = Array.isArray(t.files) ? t.files.filter(x => x && x.url) : [];
  if (fl.length) f = fl[0];
  if (!f) {
    try {
      const code = String(t.code || "").trim();
      if (code) {
        const { data } = await sb.from("products").select("id,drawings").eq("code", code).not("drawings", "is", null).limit(1);
        const list = (data && data[0] && Array.isArray(data[0].drawings)) ? data[0].drawings.filter(d => d && d.url) : [];
        if (list.length) f = list[0];
      }
    } catch (e) {}
  }
  if (btn) { btn.disabled = false; btn.textContent = "📄 ЧЕРТЕЖ"; }
  // Прибираме прозорчето с прегледа, за да не стои върху печата.
  try { const pop = document.getElementById("dp-pop"); if (pop) { pop.hidden = true; pop.innerHTML = ""; } } catch (e) {}
  if (!f) { alert("Детайлът няма качен чертеж — нито на задачата (📎), нито в Склад детайли."); return; }
  await cutPrintFile({ url: f.url, fname: f.name || "чертеж", type: f.type || "" });
}

/* Големият диалог за отчитане: едно число + един зелен бутон. */
function tubesV2Report(t) {
  const q = Number(t.qty) || 0, pr = Number(t.produced) || 0, left = Math.max(0, q - pr);
  const len = tv2Len(t);
  const nos = (typeof taskOrderNos === "function" ? taskOrderNos(t) : []).filter(Boolean);
  const { wrap, close } = erpDialog(`
    <h3>✅ Отчитане на рязане</h3>
    <div class="tv2-rep">
      <div class="tv2-rep-type">${escapeHtml(tv2Type(t))}</div>
      ${len ? `<div class="tv2-rep-len">L = ${erpNum(len)} мм</div>` : ""}
      <div class="tv2-rep-left">остават <b>${erpNum(left)}</b> бр.${pr ? ` <span class="erp-muted">(готови ${erpNum(pr)} от ${erpNum(q)})</span>` : ""}</div>
      <div class="tv2-rep-meta">${nos.map(n => "№" + escapeHtml(String(n))).join(", ")}${t.client ? " · " + escapeHtml(t.client) : ""}${t.code ? ` · <span class="t-code">${escapeHtml(t.code)}</span>` : ""}</div>
    </div>
    <label class="tv2-rep-lbl" for="tv2-qty">Колко броя са нарязани?</label>
    <input type="number" id="tv2-qty" value="${left || ""}" min="1" step="1" inputmode="numeric" autocomplete="off" />
    <div class="erp-dialog-actions">
      <button type="button" class="btn btn-primary tv2-big" id="tv2-save">✅ ЗАПИШИ</button>
      <span class="spacer"></span>
      <button type="button" class="btn" id="tv2-cancel">Отказ</button>
    </div>`);
  wrap.querySelector("#tv2-cancel").addEventListener("click", close);
  const inp = wrap.querySelector("#tv2-qty");
  setTimeout(() => { try { inp.focus(); inp.select(); } catch (e) {} }, 50);
  wrap.querySelector("#tv2-save").addEventListener("click", async () => {
    const qty = Number(inp.value);
    if (!(qty > 0)) { alert("Напиши колко броя са нарязани."); return; }
    const b = wrap.querySelector("#tv2-save");
    b.disabled = true; b.textContent = "записвам…";
    const before = Number(t.produced) || 0;
    // Служител отчита като себе си (стандартният път); офисът — от името
    // на отговорника (или Бинков), както в „Подготовка за производство“.
    const opts = (typeof amWorker === "function" && amWorker()) ? undefined : { worker: t.assignee || "Бинков" };
    try { await logProduction(t, qty, { origin: "Разкрой тръби — прост изглед" }, opts); }
    catch (e) { alert("Грешка при отчитане: " + (e.message || e)); }
    if ((Number(t.produced) || 0) > before) { close(); }   // успех (екранът вече е пре-рисуван)
    else { b.disabled = false; b.textContent = "✅ ЗАПИШИ"; }
  });
}

/* Запазените разкрои — печат на листа, палетните етикети и чертежите,
   през готовите функции от erp-cutlist.js (същите данни като при офиса). */
async function tubesV2Sheets() {
  if (typeof cutSavedLoad !== "function") { alert("Модулът за разкроите не е зареден — презареди страницата."); return; }
  CUT_SAVED = null;                      // винаги свежо: листът може да идва от компютъра на офиса
  let list = [];
  try { list = await cutSavedLoad(); } catch (e) { list = []; }
  const shown = (list || []).slice(0, 10);
  const { wrap, close } = erpDialog(`
    <h3>🖨 Листове за рязане</h3>
    <p class="hint">Листовете се запазват от офиса при „Печат за Бинков“. Оттук се печатат наново: 🖨 списъкът за рязане, 🏷 палетните етикети и 📄 чертежите.</p>
    <table class="report-table erp-table">
      <thead><tr><th>Кога</th><th>Заявки (лист)</th><th class="num">Разрези</th><th></th></tr></thead>
      <tbody>${shown.map(s => `<tr>
        <td>${escapeHtml((typeof erpDMY === "function" && erpDMY(String(s.at || "").slice(0, 10))) || "")} <span class="erp-muted">${escapeHtml(String(s.at || "").slice(11, 16))}</span></td>
        <td>${escapeHtml(s.hdr || "—")}</td>
        <td class="num">${erpNum((s.rows || []).reduce((x, r) => x + (Number(r.cuts) || 0), 0))}</td>
        <td class="erp-row-actions" style="white-space:nowrap">
          <button type="button" class="btn tv2-sheet-btn tv2-sprint" data-sid="${escapeAttr(String(s.id))}">🖨 Разкрой</button>
          <button type="button" class="btn tv2-sheet-btn tv2-slbl" data-sid="${escapeAttr(String(s.id))}">🏷 Етикети</button>
          <button type="button" class="btn tv2-sheet-btn tv2-sdraw" data-sid="${escapeAttr(String(s.id))}">📄 Чертежи</button>
        </td>
      </tr>`).join("") || `<tr><td colspan="4" class="report-empty">Още няма запазени листове — офисът ги пуска с „🖨 Печат за Бинков“ в Подготовка за производство.</td></tr>`}</tbody>
    </table>
    <div class="erp-dialog-actions">
      <span class="spacer"></span>
      <button type="button" class="btn" id="tv2-sh-close">Затвори</button>
    </div>`);
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-wide");
  wrap.querySelector("#tv2-sh-close").addEventListener("click", close);
  const find = sid => (CUT_SAVED || []).find(x => String(x.id) === String(sid));
  wrap.querySelectorAll(".tv2-sprint").forEach(b => b.addEventListener("click", () => {
    const s = find(b.dataset.sid); if (s && typeof cutMergedPrint === "function") cutMergedPrint([s]);
  }));
  wrap.querySelectorAll(".tv2-slbl").forEach(b => b.addEventListener("click", () => {
    const s = find(b.dataset.sid); if (s && typeof cutPrintLabels === "function") cutPrintLabels(s.rows || []);
  }));
  wrap.querySelectorAll(".tv2-sdraw").forEach(b => b.addEventListener("click", () => {
    const s = find(b.dataset.sid); if (s && typeof cutSavedDrawings === "function") cutSavedDrawings(s);
  }));
}
