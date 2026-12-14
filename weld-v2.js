/* Данко Системс — „🔥 ЗАВАРЪЧНО V2“: простият екран за заварчиците
   (Данко, 14.12.2026), по образеца на „🪚 РАЗКРОЙ ТРЪБИ V2“.
   Целият екран са ГОЛЕМИ правоъгълници — всеки = една задача за заваряване,
   групирани ПО КЛИЕНТ. В правоъгълника: изделието, операцията, оставащата
   бройка с едри цифри, № на поръчката, срокът и бутон „📄 ЧЕРТЕЖ“ (печата;
   с мишка показва голям преглед). Цъкаш правоъгълника → голям прозорец с
   едно число и един зелен бутон — отчетът минава по СЪЩАТА верига като
   Цехове (logProduction: поточният гейт, дневникът, складът, следващата
   операция). Изгледът е ПО ПОДРАЗБИРАНЕ за заваръчните цехове;
   „↩ Обикновен изглед“ връща старата таблица (пази се на устройството). */

let WELD_V2 = true;
try { WELD_V2 = localStorage.getItem("weld_v2") !== "0"; } catch (e) {}

function weldV2Active() {
  if (!WELD_V2) return false;
  if (typeof PROD_MODE !== "undefined" && PROD_MODE) return false;         // Планирането — не
  if (typeof TASKS_ARCHIVE !== "undefined" && TASKS_ARCHIVE) return false; // Архивът — старата таблица
  const ws = (typeof currentWorkshop === "function") ? currentWorkshop() : "";
  // Самият цех (Заваръчно, Заварка…) или обединеното семейство ЗАВАРЯВАНЕ.
  if (String(ws) === "__fam:зав") return true;
  const n = (typeof wsNorm === "function") ? wsNorm(ws) : String(ws || "").trim().toLowerCase();
  return /^зав/.test(n);
}

function wld2Client(t) {
  if (typeof lv2ClientOf === "function") { try { return lv2ClientOf(t) || "СЕРИЯ"; } catch (e) {} }
  return t.client || "СЕРИЯ";
}
function wld2Due(t) {
  if (t.due) return t.due;
  return (typeof taskEarliestDue === "function" && taskEarliestDue(t)) || "";
}

function weldV2Render() {
  const tm = document.getElementById("tasks-modal");
  const box = document.getElementById("weld-v2");
  if (!box) return;
  if (tm) {
    tm.classList.add("weld2-mode");
    tm.classList.remove("tubes2-mode", "ws-pick-mode", "lv2-mode", "abk2-mode");
  }
  const tb = document.getElementById("tubes-v2");
  if (tb) tb.hidden = true;
  box.hidden = false;

  const ws = (typeof currentWorkshop === "function" && currentWorkshop()) || "Заваръчно";
  const flowMap = (typeof erpSeriesProduced === "function") ? erpSeriesProduced(TASKS) : {};
  const rows = (TASKS || [])
    .filter(t => !(t.source && t.source.kind === "extra"))
    .filter(t => taskIsOpen(t) && wsInScope(t.workshop, ws))
    .sort((a, b) => wld2Client(a).localeCompare(wld2Client(b), "bg")
      || String(wld2Due(a) || "9999").localeCompare(String(wld2Due(b) || "9999"))
      || String(a.code || "").localeCompare(String(b.code || ""), "bg", { numeric: true }));

  const me = (typeof MY_WORKER !== "undefined" && MY_WORKER) ? ` · 👷 ${escapeHtml(MY_WORKER)}` : "";
  const hov = typeof matchMedia === "function" && matchMedia("(hover: hover)").matches;
  const today = (typeof todayStr === "function") ? todayStr() : "";
  const tileHtml = t => {
    const q = Number(t.qty) || 0, pr = Number(t.produced) || 0, left = Math.max(0, q - pr);
    const ready = (typeof taskIsReady !== "function") || taskIsReady(t, flowMap);
    const nos = (typeof taskOrderNos === "function" ? taskOrderNos(t) : []).filter(Boolean);
    const due = wld2Due(t);
    const late = due && today && due < today;
    const f0 = Array.isArray(t.files) ? t.files.find(x => x && x.url) : null;
    const dpCls = hov ? (f0 ? " dp-file" : " dp-code") : "";
    const dpAttrs = !hov ? "" : f0
      ? ` data-url="${escapeAttr(f0.url)}" data-name="${escapeAttr(f0.name || "чертеж")}" data-type="${escapeAttr(f0.type || "")}" data-code="${escapeAttr(t.code || "")}"`
      : ` data-code="${escapeAttr(t.code || "")}"`;
    return `<div class="tv2-tile${ready ? "" : " tv2-wait"}" data-tid="${escapeAttr(String(t.id))}">
      <div class="tv2-type">${escapeHtml(t.product || "—")}</div>
      <div class="tv2-op">⚙ ${escapeHtml(t.operation || "Заваряване")}</div>
      <div class="tv2-qty">${erpNum(left)} <small>бр.</small></div>
      ${pr > 0 ? `<div class="tv2-done-note">готови ${erpNum(pr)} от ${erpNum(q)}</div>` : ""}
      ${ready ? "" : `<div class="tv2-waitlbl">⏳ чака друг цех</div>`}
      <div class="tv2-meta">${nos.map(n => "№" + escapeHtml(String(n))).join(", ") || "—"}${due ? ` · <span${late ? ` style="color:#b91c1c;font-weight:800"` : ""}>срок ${escapeHtml((typeof erpDMY === "function" && erpDMY(due)) || due)}</span>` : ""}</div>
      <div class="tv2-code">${escapeHtml(t.code || "")}</div>
      <div class="tv2-acts">
        <button type="button" class="btn tv2-drw${dpCls}" data-tid="${escapeAttr(String(t.id))}"${dpAttrs} title="Принтира чертежа на детайла${hov ? " · посочи с мишката за преглед" : ""}">📄 ЧЕРТЕЖ</button>
      </div>
      <div class="tv2-go">✅ ОТЧЕТИ ЗАВАРЕНОТО</div>
    </div>`;
  };

  // Групите — по клиент.
  const groups = [];
  rows.forEach(t => {
    const cl = wld2Client(t);
    if (!groups.length || groups[groups.length - 1].client !== cl) groups.push({ client: cl, list: [] });
    groups[groups.length - 1].list.push(t);
  });
  const tiles = groups.map(g =>
    `<div class="tv2-group"><span>▶ ${escapeHtml(g.client)}</span><span class="erp-muted" style="font-size:13px">${g.list.length} ${g.list.length === 1 ? "задача" : "задачи"}</span></div>`
    + g.list.map(tileHtml).join("")
  ).join("");

  const sel = document.getElementById("task-workshop");
  const canBack = sel && sel.options.length > 1;
  box.innerHTML = `
    <div class="tv2-bar">
      ${canBack ? `<button type="button" class="btn btn-small" id="wld2-back" title="Обратно към екрана с всички цехове">← Цехове</button>` : ""}
      <span class="tv2-title">🔥 ЗАВАРЪЧНО <span class="tv2-cnt">${rows.length} ${rows.length === 1 ? "задача" : "задачи"}${me}</span></span>
      <span class="spacer"></span>
      <button type="button" class="btn btn-small" id="wld2-v1" title="Старата таблица с филтрите (изборът се помни на този компютър)">↩ Обикновен изглед</button>
    </div>
    ${rows.length ? `<div class="tv2-grid">${tiles}</div>`
      : `<p class="tv2-empty">🎉 Няма задачи за заваряване — всичко е отчетено.</p>`}`;

  box.querySelectorAll(".tv2-tile").forEach(el => el.addEventListener("click", e => {
    if (e.target.closest(".tv2-drw")) return;   // бутонът си има своя работа
    const t = (TASKS || []).find(x => String(x.id) === el.dataset.tid);
    if (t) weldV2Report(t);
  }));
  box.querySelectorAll(".tv2-drw").forEach(b => b.addEventListener("click", () => {
    const t = (TASKS || []).find(x => String(x.id) === b.dataset.tid);
    if (t && typeof tubesV2Drawing === "function") tubesV2Drawing(t, b);   // същата машина за печат
  }));
  const back = box.querySelector("#wld2-back");
  if (back) back.addEventListener("click", () => { WS_PICKED = false; renderTasks(); });
  const v1 = box.querySelector("#wld2-v1");
  if (v1) v1.addEventListener("click", () => {
    WELD_V2 = false;
    try { localStorage.setItem("weld_v2", "0"); } catch (e) {}
    if (typeof applyTasksAccess === "function") applyTasksAccess();   // показва бутона „🔥 Прост Заваръчно“
    renderTasks();
  });
}

/* Големият диалог за отчитане: едно число + един зелен бутон. */
function weldV2Report(t) {
  const q = Number(t.qty) || 0, pr = Number(t.produced) || 0, left = Math.max(0, q - pr);
  const nos = (typeof taskOrderNos === "function" ? taskOrderNos(t) : []).filter(Boolean);
  const { wrap, close } = erpDialog(`
    <h3>✅ Отчитане на заваряване</h3>
    <div class="tv2-rep">
      <div class="tv2-rep-type">${escapeHtml(t.product || "—")}</div>
      <div class="tv2-rep-len" style="font-size:16px">⚙ ${escapeHtml(t.operation || "Заваряване")}</div>
      <div class="tv2-rep-left">остават <b>${erpNum(left)}</b> бр.${pr ? ` <span class="erp-muted">(готови ${erpNum(pr)} от ${erpNum(q)})</span>` : ""}</div>
      <div class="tv2-rep-meta">${nos.map(n => "№" + escapeHtml(String(n))).join(", ")}${t.client ? " · " + escapeHtml(t.client) : ""}${t.code ? ` · <span class="t-code">${escapeHtml(t.code)}</span>` : ""}</div>
    </div>
    <label class="tv2-rep-lbl" for="wld2-qty">Колко броя са заварени?</label>
    <input type="number" id="wld2-qty" value="${left || ""}" min="1" step="1" inputmode="numeric" autocomplete="off" class="tv2-rep-inp" style="font-size:32px;font-weight:900;width:100%" />
    <div class="erp-dialog-actions">
      <button type="button" class="btn btn-primary tv2-big" id="wld2-save">✅ ЗАПИШИ</button>
      <span class="spacer"></span>
      <button type="button" class="btn" id="wld2-cancel">Отказ</button>
    </div>`);
  wrap.querySelector("#wld2-cancel").addEventListener("click", close);
  const inp = wrap.querySelector("#wld2-qty");
  setTimeout(() => { try { inp.focus(); inp.select(); } catch (e) {} }, 50);
  wrap.querySelector("#wld2-save").addEventListener("click", async () => {
    const qty = Number(inp.value);
    if (!(qty > 0)) { alert("Напиши колко броя са заварени."); return; }
    const b = wrap.querySelector("#wld2-save");
    b.disabled = true; b.textContent = "записвам…";
    const before = Number(t.produced) || 0;
    // Заварчикът отчита като себе си (стандартният път); офисът — от името
    // на отговорника на задачата, ако има такъв.
    const opts = (typeof amWorker === "function" && amWorker())
      ? undefined
      : (t.assignee ? { worker: t.assignee } : undefined);
    try { await logProduction(t, qty, { origin: "Заваръчно — прост изглед" }, opts); }
    catch (e) { alert("Грешка при отчитане: " + (e.message || e)); }
    if ((Number(t.produced) || 0) > before) { close(); }   // успех (екранът вече е пре-рисуван)
    else { b.disabled = false; b.textContent = "✅ ЗАПИШИ"; }
  });
}
