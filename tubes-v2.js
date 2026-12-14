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

function tubesV2Active() {
  if (!TUBES_V2) return false;
  if (typeof PROD_MODE !== "undefined" && PROD_MODE) return false;         // Планирането — не
  if (typeof TASKS_ARCHIVE !== "undefined" && TASKS_ARCHIVE) return false; // Архивът — старата таблица
  const ws = (typeof currentWorkshop === "function") ? currentWorkshop() : "";
  return /разкрой\s*тръби/i.test(String(ws || ""));
}

/* Дължината за рязане — от името на детайла („Тръба … L=940“). */
function tv2Len(t) {
  const m = String(t.product || "").match(/L\s*=?\s*(\d{3,5})(?!\d)/i);
  return m ? Number(m[1]) : 0;
}
/* Видът тръба = името БЕЗ частта с дължината (по нея се групира). */
function tv2Type(t) {
  const s = String(t.product || "")
    .replace(/[,·]?\s*L\s*=?\s*\d{3,5}\s*(мм|mm)?\.?/i, " ")
    .replace(/\s{2,}/g, " ").trim();
  return s || String(t.product || "—");
}
function tv2TypeKey(t) {
  return tv2Type(t).toLowerCase().replace(/х/g, "x").replace(/ø|ф/g, "d").replace(/\s+/g, " ").trim();
}

function tubesV2Render() {
  const tm = document.getElementById("tasks-modal");
  const box = document.getElementById("tubes-v2");
  if (!box) return;
  if (tm) {
    tm.classList.add("tubes2-mode");
    tm.classList.remove("ws-pick-mode", "lv2-mode", "abk2-mode");
  }
  box.hidden = false;

  const ws = (typeof currentWorkshop === "function" && currentWorkshop()) || "РАЗКРОЙ ТРЪБИ";
  const flowMap = (typeof erpSeriesProduced === "function") ? erpSeriesProduced(TASKS) : {};
  const rows = (TASKS || [])
    .filter(t => !(t.source && t.source.kind === "extra"))
    .filter(t => taskIsOpen(t) && wsInScope(t.workshop, ws))
    .sort((a, b) => tv2TypeKey(a).localeCompare(tv2TypeKey(b), "bg")
      || tv2Len(a) - tv2Len(b)
      || String(a.code || "").localeCompare(String(b.code || ""), "bg"));

  const me = (typeof MY_WORKER !== "undefined" && MY_WORKER) ? ` · 👷 ${escapeHtml(MY_WORKER)}` : "";
  let lastKey = null;
  const tiles = rows.map(t => {
    const q = Number(t.qty) || 0, pr = Number(t.produced) || 0, left = Math.max(0, q - pr);
    const ready = (typeof taskIsReady !== "function") || taskIsReady(t, flowMap);
    const len = tv2Len(t);
    const nos = (typeof taskOrderNos === "function" ? taskOrderNos(t) : []).filter(Boolean);
    const key = tv2TypeKey(t);
    const grp = key !== lastKey ? `<div class="tv2-group">▶ ${escapeHtml(tv2Type(t))}</div>` : "";
    lastKey = key;
    return `${grp}<div class="tv2-tile${ready ? "" : " tv2-wait"}" data-tid="${escapeAttr(String(t.id))}">
      <div class="tv2-type">${escapeHtml(tv2Type(t))}</div>
      <div class="tv2-len">${len ? `L = ${erpNum(len)} <small>мм</small>` : "&nbsp;"}</div>
      <div class="tv2-qty">${erpNum(left)} <small>бр.</small></div>
      ${pr > 0 ? `<div class="tv2-done-note">готови ${erpNum(pr)} от ${erpNum(q)}</div>` : ""}
      ${ready ? "" : `<div class="tv2-waitlbl">⏳ чака друг цех</div>`}
      <div class="tv2-meta">${nos.map(n => "№" + escapeHtml(String(n))).join(", ") || "—"}${t.client ? " · " + escapeHtml(t.client) : ""}</div>
      <div class="tv2-code">${escapeHtml(t.code || "")}</div>
      <div class="tv2-go">✅ ОТЧЕТИ НАРЯЗАНОТО</div>
    </div>`;
  }).join("");

  box.innerHTML = `
    <div class="tv2-bar">
      <span class="tv2-title">🪚 РАЗКРОЙ НА ТРЪБИ <span class="tv2-cnt">${rows.length} ${rows.length === 1 ? "задача" : "задачи"}${me}</span></span>
      <span class="spacer"></span>
      <button type="button" class="btn btn-primary tv2-big" id="tv2-sheets">🖨 Листове · Етикети · Чертежи</button>
      <button type="button" class="btn btn-small" id="tv2-v1" title="Старата таблица с филтрите (изборът се помни на този компютър)">↩ Обикновен изглед</button>
    </div>
    ${rows.length ? `<div class="tv2-grid">${tiles}</div>`
      : `<p class="tv2-empty">🎉 Няма задачи за рязане — всичко е отчетено.</p>`}`;

  box.querySelectorAll(".tv2-tile").forEach(el => el.addEventListener("click", () => {
    const t = (TASKS || []).find(x => String(x.id) === el.dataset.tid);
    if (t) tubesV2Report(t);
  }));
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
