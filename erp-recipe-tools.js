/* Данко Системс — ЕРП: „📥 Импорт от шаблон“ / „⬇ Свали шаблон“ (Продукти) и
   „🕓 История“ на рецептата (Рецепта) — v1251.

   И трите викат СЪЩИТЕ функции, които ползва Claude в чата (Edge функцията mcp,
   вход /functions/v1/mcp/screen) — няма второ копие на сметките тук. Екранът
   само показва черновата и праща „Създай всички“ / „Върни тази версия“.
   Справките са В ЕКРАНА на раздела, с „← Назад“ (без изскачащи прозорци). */

async function erpMcpScreen(tool, args) {
  const cfg = window.DANKO_CONFIG || {};
  let token = "";
  try { const { data } = await sb.auth.getSession(); if (data && data.session && data.session.access_token) token = data.session.access_token; } catch (e) {}
  if (!token) return { error: { code: "unauthorized", message: "Влез в Системата наново и опитай пак." } };
  let res;
  try {
    res = await fetch(String(cfg.SUPABASE_URL || "").replace(/\/$/, "") + "/functions/v1/mcp/screen", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: cfg.SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
      body: JSON.stringify({ tool, args: args || {} }),
    });
  } catch (e) { return { error: { code: "network", message: "Няма връзка със сървъра — провери интернета и опитай пак." } }; }
  let body = null;
  try { body = await res.json(); } catch (e) {}
  // Старата версия на функцията не познава този вход и връща „Unauthorized“ като текст.
  if (res.status === 404 || (body && typeof body.error === "string")) {
    return { error: { code: "old_function", message: "Функцията „mcp“ в Supabase е стара версия — трябва да се качи наново (версия 1.15.0 или по-нова). Виж „Какво ново“." } };
  }
  if (!body || (!res.ok && !(body.error && typeof body.error === "object"))) {
    return { error: { code: "failed", message: "Сървърът не изпълни заявката (HTTP " + res.status + ") — опитай пак след малко." } };
  }
  return body;
}
const rtErr = r => escapeHtml((r && r.error && r.error.message) || "Неочаквана грешка.");
const rtQty = n => erpNum(n);

/* ---------- ⬇ Свали шаблон ---------- */
async function erpTplDownload(btn) {
  const old = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "⬇ Приготвям…"; }
  const r = await erpMcpScreen("product_template", { inline: true });
  if (btn) { btn.disabled = false; btn.textContent = old; }
  if (!r || r.error || !r.contentBase64) { alert("Шаблонът не се свали: " + ((r && r.error && r.error.message) || "неочаквана грешка")); return; }
  const bin = atob(r.contentBase64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url; a.download = r.fileName || "Шаблон_нови_артикули_и_рецепти.xlsx";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/* ---------- 📥 Импорт от шаблон ---------- */
function erpTplImportView(v, onBack) {
  if (!v) return;
  const back = () => { if (typeof onBack === "function") onBack(); };
  let draft = null;     // текущата чернова (за „Откажи“)
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="ti-back">← Назад</button>
      <span class="erp-count"><b>📥 Импорт от шаблон — нови артикули и рецепти</b></span>
      <span class="spacer"></span>
      <button class="btn btn-small" id="ti-tpl" title="Празен шаблон с днешните материали и операции в падащите списъци">⬇ Свали шаблон</button>
      <button class="btn btn-small btn-primary" id="ti-pick">📂 Избери попълнения файл…</button>
      <input type="file" id="ti-file" accept=".xlsx" hidden />
    </div>
    <p class="hint">1) Свали шаблона. 2) Попълни в Excel лист „Артикули“ (по един ред за детайл / възел / изделие) и лист „Състав“ (кое в кое влиза). 3) Избери файла тук — Системата показва чернова с теглата, операциите и себестойността. <b>Нищо не се записва, докато не натиснеш „Създай всички“.</b> Редовете с грешка не влизат — оправят се във файла и той се качва пак (вече създадените се прескачат сами).</p>
    <div id="ti-out"></div>`;
  const out = v.querySelector("#ti-out"), fileEl = v.querySelector("#ti-file");
  const discard = () => { if (draft) { const id = draft; draft = null; erpMcpScreen("discard_draft", { createDraftId: id }).catch(() => {}); } };
  v.querySelector("#ti-back").addEventListener("click", () => { discard(); back(); });
  v.querySelector("#ti-tpl").addEventListener("click", e => erpTplDownload(e.currentTarget));
  v.querySelector("#ti-pick").addEventListener("click", () => fileEl.click());
  fileEl.addEventListener("change", async () => {
    const f = fileEl.files && fileEl.files[0];
    fileEl.value = "";
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) { out.innerHTML = `<p class="erp-warn">Файлът трябва да е .xlsx (запази го от Excel като „Excel работна книга“).</p>`; return; }
    if (f.size > 5 * 1024 * 1024) { out.innerHTML = `<p class="erp-warn">Файлът е над 5 MB.</p>`; return; }
    discard();
    out.innerHTML = `<p class="erp-loading">Чета „${escapeHtml(f.name)}“ и смятам теглата и себестойността…</p>`;
    let b64 = "";
    try {
      b64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).replace(/^data:[^,]*,/, "")); fr.onerror = () => rej(fr.error); fr.readAsDataURL(f); });
    } catch (e) { out.innerHTML = `<p class="erp-warn">Файлът не се прочете.</p>`; return; }
    const r = await erpMcpScreen("product_import_file", { fileName: f.name, contentBase64: b64 });
    if (!out.isConnected) { if (r && r.createDraftId) erpMcpScreen("discard_draft", { createDraftId: r.createDraftId }).catch(() => {}); return; }
    if (!r || r.error) { out.innerHTML = `<p class="erp-warn">⚠ ${rtErr(r)}</p>${rtRowErrors(r && r.rowErrors)}${rtExisting(r && r.existing)}`; return; }
    draft = r.createDraftId;
    renderDraft(r, f.name);
  });

  function renderDraft(r, fileName) {
    const items = r.items || [], errs = r.rowErrors || [];
    const rows = items.map(it => {
      const ops = (it.operations || []).map(o => `${escapeHtml(o.name)}${o.qty !== 1 ? " × " + rtQty(o.qty) : ""}${o.manualPrice != null ? " <span class=\"erp-muted\">(ръчна цена " + erpEur(o.manualPrice) + ")</span>" : ""}`).join("<br>");
      const kids = (it.children || []).map(c => `${rtQty(c.qty)} × ${escapeHtml(c.new ? c.name : ((c.code ? c.code + " " : "") + (c.name || "")))}${c.new ? "" : " <span class=\"erp-muted\">(съществуващо)</span>"}`)
        .concat((it.purchased || []).map(c => `${rtQty(c.qty)} ${escapeHtml(c.unit || "")} ${escapeHtml(((c.code ? c.code + " " : "") + (c.name || "")).trim())} <span class="erp-muted">(покупно)</span>`)).join("<br>");
      return `
        <tr>
          <td data-label="Код (предв.)"><b>${escapeHtml(it.previewCode || "—")}</b></td>
          <td data-label="Име"><div>${escapeHtml(it.name)}${it.client ? `<br><span class="erp-muted">${escapeHtml(it.client)}${it.clientCode ? " · " + escapeHtml(it.clientCode) : ""}</span>` : ""}</div></td>
          <td data-label="Вид">${escapeHtml(it.kind || "")}</td>
          <td data-label="Материал"><div>${it.material ? escapeHtml((it.material.code ? it.material.code + " " : "") + it.material.name) : "—"}${it.weightCalc ? `<br><span class="erp-muted">${escapeHtml(it.weightCalc)}</span>` : ""}</div></td>
          <td data-label="Операции"><div>${ops || "—"}</div></td>
          <td data-label="Вложени"><div>${kids || "—"}</div></td>
          <td class="num cost-cell" data-label="Себестойност"><div>${erpEur(it.cost)}${it.unitPrice != null ? `<br><span class="erp-muted">цена ${erpEur(it.unitPrice)}</span>` : ""}</div></td>
          <td data-label="Чертеж"><div>${it.needsDrawing ? "⏳ чака чертеж" + (it.drawingExpected ? `<br><span class="erp-muted">${escapeHtml(it.drawingExpected)}</span>` : "") : (it.drawing ? "✓ " + escapeHtml(it.drawing) : "—")}</div></td>
        </tr>`;
    }).join("");
    out.innerHTML = `
      <h3 style="margin:14px 0 6px">Чернова от „${escapeHtml(fileName)}“: ${items.length} нови${(r.existing || []).length ? " · " + r.existing.length + " вече съществуват" : ""}${errs.length ? ` · <span style="color:#b91c1c">${errs.length} с грешка</span>` : ""}</h3>
      ${rtRowErrors(errs)}
      ${rtSkipped(r.source)}
      ${(r.warnings || []).length ? `<div class="erp-warn" style="margin:8px 0"><b>Обърни внимание:</b><ul style="margin:4px 0 0 18px">${r.warnings.map(w => `<li>${escapeHtml(w)}</li>`).join("")}</ul></div>` : ""}
      <table class="report-table erp-table">
        <thead><tr><th>Код (предв.)</th><th>Име</th><th>Вид</th><th>Материал и тегло</th><th>Операции</th><th>Вложени</th><th class="num cost-cell">Себестойност</th><th>Чертеж</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${rtExisting(r.existing)}
      <p class="hint">Кодовете са предварителни — окончателните се взимат при записа (следващите свободни). Себестойността е сметната както в Системата.</p>
      <div class="erp-toolbar" style="margin-top:10px">
        <button class="btn btn-primary" id="ti-go">✓ Създай всички (${items.length})</button>
        <button class="btn" id="ti-cancel">Откажи</button>
        <span class="erp-muted" id="ti-msg"></span>
      </div>`;
    out.querySelector("#ti-cancel").addEventListener("click", () => { discard(); out.innerHTML = `<p class="report-empty">Черновата е отказана — нищо не е записано.</p>`; });
    const go = out.querySelector("#ti-go");
    go.addEventListener("click", async () => {
      if (errs.length && !confirm(`${errs.length} реда са с грешка и НЯМА да се създадат. Да създам ли останалите ${items.length}?`)) return;
      go.disabled = true; go.textContent = "Записвам…";
      const c = await erpMcpScreen("product_create_confirm", { createDraftId: r.createDraftId, confirmToken: r.confirmToken });
      if (!c || c.error) {
        go.disabled = false; go.textContent = `✓ Създай всички (${items.length})`;
        const m = out.querySelector("#ti-msg"); if (m) m.innerHTML = `<span style="color:#b91c1c">⚠ ${rtErr(c)}</span>`;
        return;
      }
      draft = null;
      try { await erpLoadAll(); } catch (e) {}
      if (!out.isConnected) return;
      const wait = (c.needsDrawing || []).length;
      out.innerHTML = `
        <div class="erp-ok" style="margin:12px 0;padding:12px;border:1px solid #86efac;background:#f0fdf4;border-radius:8px">
          <b>✓ Създадени са ${c.created.length} изделия.</b>${wait ? ` ${wait} детайла чакат чертеж — виж „📐 Чакат чертеж“ в Продукти.` : ""}
          <ul style="margin:6px 0 0 18px">${c.created.map(x => `<li><b>${escapeHtml(x.code)}</b> ${escapeHtml(x.name)} <span class="erp-muted">(${escapeHtml(x.kind || "")})</span></li>`).join("")}</ul>
        </div>
        ${errs.length ? `<p class="hint">Редовете с грешка не са създадени — оправи ги във файла и го качи пак; вече създадените ще се прескочат.</p>${rtRowErrors(errs)}` : ""}
        <button class="btn btn-primary" id="ti-done">← Към продуктите</button>`;
      out.querySelector("#ti-done").addEventListener("click", back);
    });
  }
}
function rtRowErrors(errs) {
  if (!errs || !errs.length) return "";
  return `<div class="erp-warn" style="margin:8px 0;border-color:#fca5a5;background:#fef2f2"><b>Редове с грешка — НЕ влизат (${errs.length}):</b><ul style="margin:4px 0 0 18px">${errs.map(e =>
    `<li>${e.row && !e.sheet ? `<b>Артикули, ред ${e.row}:</b> ` : ""}${escapeHtml(e.message || "")}${(e.candidates || []).length ? `<br><span class="erp-muted">Най-близки: ${e.candidates.slice(0, 5).map(c => escapeHtml((c.code ? c.code + " " : "") + c.name)).join(" · ")}</span>` : ""}</li>`).join("")}</ul></div>`;
}
function rtExisting(list) {
  if (!list || !list.length) return "";
  return `<p class="hint"><b>Вече съществуват (не се създават отново):</b> ${list.map(e => `${escapeHtml(e.code || "—")} ${escapeHtml(e.name || "")}${e.otherClient ? ` <b style="color:#b91c1c">(на друг клиент: ${escapeHtml(e.client || "")})</b>` : ""}`).join(" · ")}</p>`;
}
function rtSkipped(src) {
  const ex = (src && src.examplesRows) || {};
  const parts = Object.keys(ex).filter(k => (ex[k] || []).length).map(k => `${escapeHtml(k)} — ред ${ex[k].map(Number).join(", ")}`);
  return parts.length ? `<p class="hint"><b>Пропуснати като ПРИМЕР (името започва с „ПРИМЕР“):</b> ${parts.join("; ")}. Ако някой от тях е истински — смени му името и качи файла пак.</p>` : "";
}

/* ---------- 🕓 История на рецептата ----------
   Версиите се пазят преди всяка промяна през Claude и преди всяко „Върни“
   (таблица recipe_versions). Списъкът се чете направо от базата; връщането
   минава през същата функция, която ползва чатът — със запазване на версия. */
async function erpRecipeHistoryView(productId) {
  const v = erpView(), p = ERP.prodById[productId];
  if (!v || !p) return;
  const back = () => erpRenderRecipe(productId);
  const head = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="rh-back">← Назад към рецептата</button>
      <span class="erp-count"><b>🕓 История на рецептата — ${escapeHtml(p.code || "")} ${escapeHtml(p.name || "")}</b></span>
    </div>`;
  v.innerHTML = head + `<p class="erp-loading" id="rh-loading">Чета версиите…</p>`;
  v.querySelector("#rh-back").addEventListener("click", back);
  const loading = v.querySelector("#rh-loading"), tab0 = ERP.tab;
  let rows = [];
  try {
    const { data, error } = await sb.from("recipe_versions").select("*").eq("product_id", productId).order("version", { ascending: false });
    if (error) throw error;
    rows = data || [];
  } catch (e) {
    const msg = String((e && e.message) || e);
    v.innerHTML = head + `<p class="erp-warn">${/recipe_versions|does not exist|schema cache|PGRST205|42P01/i.test(msg)
      ? "Историята още не е включена в базата — пуска се еднократно файлът <code>mcp-recipes-setup.sql</code> в Supabase (виж „Какво ново“)."
      : "Историята не се зареди: " + escapeHtml(msg)}</p>`;
    v.querySelector("#rh-back").addEventListener("click", back);
    return;
  }
  if (!loading.isConnected) return;               // междувременно е отворено друго в този екран
  const when = ts => { const d = ts ? new Date(ts) : null; return d && !isNaN(d) ? d.toLocaleString("bg-BG", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"; };
  const lineName = l => {
    if (l.material_id) { const m = ERP.matById[l.material_id]; return { kind: "материал", name: m ? `${m.code || ""} ${m.name || ""}`.trim() : "(изтрит материал)", unit: l.unit || (m && m.unit) || "" }; }
    if (l.operation_id) { const o = ERP.opById[l.operation_id]; return { kind: "операция", name: o ? `${o.code || ""} ${o.name || ""}`.trim() : "(изтрита операция)", unit: "" }; }
    const c = ERP.prodById[l.child_product_id]; return { kind: "вложено", name: c ? `${c.code || ""} ${c.name || ""}`.trim() : "(изтрито изделие)", unit: l.unit || "" };
  };
  const linesTable = lines => `
    <table class="report-table erp-table" style="margin:6px 0 10px">
      <thead><tr><th>Вид</th><th>Какво</th><th class="num">Количество</th><th class="num">Ръчна цена</th></tr></thead>
      <tbody>${(lines || []).slice().sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0) || Number(a.id) - Number(b.id)).map(l => { const n = lineName(l); return `
        <tr><td data-label="Вид">${n.kind}</td><td data-label="Какво">${escapeHtml(n.name)}</td><td class="num" data-label="Количество">${rtQty(l.quantity)} ${escapeHtml(n.unit)}</td><td class="num" data-label="Ръчна цена">${l.lineCost != null ? erpEur(l.lineCost) : "—"}</td></tr>`; }).join("")}</tbody>
    </table>`;
  v.innerHTML = head + `
    <p class="hint">Тук стои рецептата, каквато е била <b>преди</b> всяка промяна, направена от Claude в чата или с „Върни тази версия“ — кой, кога, какво и защо. Версия N = рецептата преди промяна N. Промените, правени на ръка в екрана „Рецепта“, не оставят версия. Връщането важи за следващите пускания — вече пуснатите задачи в цеховете не се пипат.</p>
    ${rows.length ? `
    <table class="report-table erp-table">
      <thead><tr><th>Версия</th><th>Кога</th><th>Кой</th><th>Какво е променено</th><th>Защо</th><th class="num">Редове</th><th></th></tr></thead>
      <tbody>${rows.map(r => `
        <tr data-ver="${Number(r.version)}">
          <td data-label="Версия"><div><b>${Number(r.version)}</b>${r.restored_from ? `<br><span class="erp-muted">връщане на в. ${Number(r.restored_from)}</span>` : ""}</div></td>
          <td data-label="Кога">${when(r.created_at)}</td>
          <td data-label="Кой"><div>${escapeHtml(r.changed_by || "—")}<br><span class="erp-muted">${r.source === "screen" ? "от Системата" : "от чата"}</span></div></td>
          <td data-label="Какво е променено">${escapeHtml(r.summary || "—")}</td>
          <td data-label="Защо">${escapeHtml(r.reason || "—")}</td>
          <td class="num" data-label="Редове">${Array.isArray(r.lines) ? r.lines.length : 0}</td>
          <td class="erp-row-actions" data-label=""><button class="btn btn-small" data-rhsee="${Number(r.version)}">Виж</button> <button class="btn btn-small btn-primary" data-rhback="${Number(r.version)}">↩ Върни тази версия</button></td>
        </tr>
        <tr class="rh-detail" data-detail="${Number(r.version)}" hidden><td colspan="7" data-label=""><div style="width:100%">${linesTable(r.lines)}</div></td></tr>`).join("")}</tbody>
    </table>` : `<p class="report-empty">Няма пазени версии — тази рецепта не е променяна през Claude.</p>`}
    <div id="rh-preview"></div>`;
  const prev = v.querySelector("#rh-preview");
  let draft = null;
  const discard = () => { if (draft) { const id = draft; draft = null; erpMcpScreen("discard_draft", { changeDraftId: id }).catch(() => {}); } };
  v.querySelector("#rh-back").addEventListener("click", () => { discard(); back(); });
  const tableEl = v.querySelector("table.report-table");
  if (tableEl) tableEl.addEventListener("click", async e => {
    const see = e.target.closest("button[data-rhsee]");
    if (see) { const d = tableEl.querySelector(`tr[data-detail="${see.dataset.rhsee}"]`); if (d) { d.hidden = !d.hidden; see.textContent = d.hidden ? "Виж" : "Скрий"; } return; }
    const rb = e.target.closest("button[data-rhback]");
    if (!rb) return;
    const ver = Number(rb.dataset.rhback);
    discard();
    prev.innerHTML = `<p class="erp-loading">Сравнявам версия ${ver} с рецептата сега…</p>`;
    prev.scrollIntoView({ behavior: "smooth", block: "nearest" });
    const r = await erpMcpScreen("recipe_restore_draft", { productId, version: ver });
    if (!prev.isConnected) { if (r && r.changeDraftId) erpMcpScreen("discard_draft", { changeDraftId: r.changeDraftId }).catch(() => {}); return; }
    if (!r || r.error) { prev.innerHTML = `<p class="erp-warn">⚠ ${rtErr(r)}</p>`; return; }
    draft = r.changeDraftId;
    const tbl = (list, title) => `
      <div style="flex:1 1 320px;min-width:0"><h4 style="margin:6px 0">${title}</h4>
      <table class="report-table erp-table"><thead><tr><th>Какво</th><th class="num">Количество</th><th class="num">Сума</th><th></th></tr></thead>
      <tbody>${list.map(l => `<tr${l.mark ? ' style="background:' + (l.mark === "маха се" ? "#fef2f2" : l.mark === "нов" ? "#f0fdf4" : "#fffbeb") + '"' : ""}>
        <td data-label="Какво"><div>${escapeHtml(((l.code ? l.code + " " : "") + (l.name || "")).trim())}<br><span class="erp-muted">${escapeHtml(l.kind || "")}${l.manualPrice ? " · ръчна цена" : ""}</span></div></td>
        <td class="num" data-label="Количество">${rtQty(l.qty)} ${escapeHtml(l.unit || "")}</td>
        <td class="num" data-label="Сума">${l.cost != null ? erpEur(l.cost) : "—"}</td>
        <td data-label="">${l.mark ? `<b>${escapeHtml(l.mark)}</b>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
    const used = (r.usedIn || []).filter(u => u.costDiff), cost = r.cost || {};
    prev.innerHTML = `
      <h3 style="margin:18px 0 6px">Връщане на версия ${ver} — преглед</h3>
      <div style="display:flex;gap:16px;flex-wrap:wrap">${tbl(r.before || [], "Рецептата сега")}${tbl(r.after || [], "След връщането")}</div>
      <p style="margin:10px 0"><b>Себестойност:</b> ${erpEur(cost.before)} → <b>${erpEur(cost.after)}</b> (${cost.diff > 0 ? "+" : ""}${erpEur(cost.diff)})${cost.manualCost ? " — изделието е с ръчна себестойност, тя остава" : ""}</p>
      ${used.length ? `<p class="hint"><b>Променя се и себестойността на:</b> ${used.map(u => `${escapeHtml(u.code)} ${escapeHtml(u.name)} (${u.costDiff > 0 ? "+" : ""}${erpEur(u.costDiff)})`).join(" · ")}</p>` : ""}
      ${(r.warnings || []).length ? `<div class="erp-warn" style="margin:8px 0"><ul style="margin:0 0 0 18px">${r.warnings.map(w => `<li>${escapeHtml(w)}</li>`).join("")}</ul></div>` : ""}
      <div class="erp-toolbar" style="margin-top:10px">
        <button class="btn btn-primary" id="rh-go">↩ Върни тази версия</button>
        <button class="btn" id="rh-cancel">Откажи</button>
        <span class="erp-muted" id="rh-msg">Преди връщането сегашната рецепта се пази като нова версия.</span>
      </div>`;
    prev.scrollIntoView({ behavior: "smooth", block: "start" });
    prev.querySelector("#rh-cancel").addEventListener("click", () => { discard(); prev.innerHTML = ""; });
    const go = prev.querySelector("#rh-go");
    go.addEventListener("click", async () => {
      go.disabled = true; go.textContent = "Записвам…";
      const c = await erpMcpScreen("recipe_change_confirm", { changeDraftId: r.changeDraftId, confirmToken: r.confirmToken });
      if (!c || c.error) { go.disabled = false; go.textContent = "↩ Върни тази версия"; const m = prev.querySelector("#rh-msg"); if (m) m.innerHTML = `<span style="color:#b91c1c">⚠ ${rtErr(c)}</span>`; return; }
      draft = null;
      try { await erpLoadAll(); } catch (err) {}
      if (!prev.isConnected) return;
      // erpRenderRecipe рисува в АКТИВНИЯ таб — ако междувременно е отворен друг, не рисуваме върху него
      if (ERP.tab !== tab0) {
        prev.innerHTML = `<p class="erp-ok" style="margin:12px 0"><b>✓ Версията е върната.</b> <button class="btn btn-small btn-primary" id="rh-open">Отвори рецептата</button></p>`;
        prev.querySelector("#rh-open").addEventListener("click", () => erpRenderRecipe(productId));
        return;
      }
      erpRenderRecipe(productId);
    });
  });
}
