/* Данко Системс — ЕРП екран „Материали (склад)".
   Таблица от v_material_stock (+ група), сигнал под минимум, списък „Липсва",
   движения (входящ/изписване/корекция) с история. Част от модул erp.js. */

let erpMatSearch = "";
let erpMatOnlyBelow = false;
let erpMatGroup = "";       // 📂 филтър: само една група („«без»" = без група)
// 📂 Групиран изглед (Данко, 18.12.2026, за Таня): секции по групи, сгъваеми.
let erpMatGrouped = true;
try { erpMatGrouped = (localStorage.getItem("erp_mat_grouped") || "1") === "1"; } catch (e) {}
let erpMatOpenGroups = new Set();   // кои групи са разгънати (в сесията)

// Мярката вече е в килограми? (кг, kg, килограм…)
function erpUnitIsKg(unit) {
  const u = String(unit || "").trim().toLowerCase().replace(/[.\s]+$/, "");   // маха „кг." → „кг"
  return u === "кг" || u === "kg" || u === "килограм" || u === "килограми" || u === "kilogram";
}
// Тегло на 1 мярка в кг: за материал в кг → 1; иначе от ръчно въведеното (app_config).
function erpMatKgPerUnit(m) {
  if (erpUnitIsKg(m.unit)) return 1;
  const w = Number((ERP.matKg || {})[m.id]);
  return w > 0 ? w : null;
}
// Наличност в килограми (или null, ако тегло на мярката не е зададено).
function erpMatStockKg(m) {
  const f = erpMatKgPerUnit(m);
  return f == null ? null : (Number(m.stock) || 0) * f;
}
async function erpSaveMatKg() {
  const { error } = await sb.from("app_config").upsert({ id: "material_kg", data: { perUnit: ERP.matKg || {} }, updated_at: new Date().toISOString() });
  if (error) alert("Грешка при запис на тегло: " + error.message);
  return !error;
}

function erpRenderMaterials() {
  const v = erpView();
  // „В производство“ / „Свободно“: мапът се зарежда тихо (кеш 60 сек) и
  // екранът се пре-рисува веднъж, щом дойде.
  const inProd = (typeof ERP !== "undefined" && ERP.inProdByMat) || null;
  if (typeof erpMatInProdMap === "function" && !ERP._inProdLoading
      && !(ERP._inProdAt && Date.now() - ERP._inProdAt < 60000)) {
    ERP._inProdLoading = true;
    erpMatInProdMap().then(() => { ERP._inProdLoading = false; if (ERP.tab === "materials") erpRenderMaterials(); })
      .catch(() => { ERP._inProdLoading = false; });
  }
  const q = erpMatSearch.trim().toLowerCase();
  let rows = ERP.materials.slice();
  if (q) rows = rows.filter(m =>
    (m.code || "").toLowerCase().includes(q) ||
    (m.name || "").toLowerCase().includes(q) ||
    (m.group_name || "").toLowerCase().includes(q));
  if (erpMatOnlyBelow) rows = rows.filter(m => m.below_min);
  // 📂 Филтър по група (по Данко, 05.11.2026): само избраната.
  if (erpMatGroup) rows = rows.filter(m => erpMatGroup === "«без»" ? !(m.group_name || "").trim() : (m.group_name || "") === erpMatGroup);
  rows.sort((a, b) => bgCmp(a.name, b.name));
  const totalRows = rows.length;
  const MAT_CAP = 400;                       // повече редове бавят рисуването; търсенето стеснява

  const belowCount = ERP.materials.filter(m => m.below_min).length;
  // Общо в килограми за показаните материали + колко нямат зададено тегло.
  let totalKg = 0, noWeight = 0;
  rows.forEach(m => { const kg = erpMatStockKg(m); if (kg == null) { if ((Number(m.stock) || 0) !== 0) noWeight++; } else totalKg += kg; });

  // Един ред материал (ползва се и в плоския, и в групирания изглед).
  const matRowHtml = m => { const kg = erpMatStockKg(m); return `
          <tr class="${m.below_min ? "erp-below" : ""}">
            <td data-label="Код">${escapeHtml(m.code || "—")}</td>
            <td data-label="Име">${escapeHtml(m.name || "")}</td>
            <td data-label="Група" class="erp-clickable" data-grp="${escapeAttr((m.group_name || "").trim() || "«без»")}" title="Клик: показва само тази група">${escapeHtml(m.group_name || "")}</td>
            <td data-label="Вид">${m.is_purchased ? "Покупни" : "Метал"}</td>
            <td class="num" data-label="Наличност">${erpNum(m.stock)}${m.below_min ? " ⚠" : ""}</td>
            <td class="num" data-label="В произв.">${(() => { const ip = inProd ? (Number(inProd[m.id]) || 0) : null; return ip === null ? '<span class="erp-muted">…</span>' : (ip ? erpNum(Math.round(ip * 1000) / 1000) : '<span class="erp-muted">0</span>'); })()}</td>
            <td class="num" data-label="Свободно">${(() => { if (!inProd) return '<span class="erp-muted">…</span>'; const free = Math.round(((Number(m.stock) || 0) - (Number(inProd[m.id]) || 0)) * 1000) / 1000; return `<b${free < 0 ? ' class="erp-warn"' : ""}>${erpNum(free)}</b>${free < 0 ? " ⚠" : ""}`; })()}</td>
            <td data-label="Мярка">${escapeHtml(m.unit || "")}</td>
            <td class="num erp-kg-cell" data-label="В кг">${kg == null ? `<button class="btn btn-small erp-mat-setkg" data-setkg="${m.id}" title="Задай тегло на 1 мярка, за да се смята в кг">задай тегло</button>` : `<strong>${erpNum(kg)}</strong> кг`}</td>
            <td class="num" data-label="Минимум">${erpNum(m.min_stock)}</td>
            <td class="num cost-cell" data-label="Ср. цена">${erpEur(m.avg_cost)}</td>
            <td class="erp-row-actions" data-label="">
              <button class="btn btn-small" data-move="${m.id}">Движение</button>
              <button class="btn btn-small" data-hist="${m.id}">История</button>
              <button class="btn btn-small" data-supp="${m.id}" title="От кои доставчици сме купували този артикул — кога, колко и на каква цена">🚚 Доставчици</button>
              <button class="btn btn-small" data-edit="${m.id}">✎</button>
            </td>
          </tr>`; };

  // Тялото на таблицата: групирано (секции по групи, сгъваеми) или плоско.
  let bodyHtml = "", shownRows = 0, capped = false;
  // При търсене, филтър по група или „само липсващите" секциите се разгъват
  // сами — иначе резултатът би се крил зад сгънати заглавия.
  const forceOpen = !!(q || erpMatGroup || erpMatOnlyBelow);
  if (erpMatGrouped) {
    const byGrp = new Map();
    rows.forEach(m => { const g = (m.group_name || "").trim() || "«без»"; if (!byGrp.has(g)) byGrp.set(g, []); byGrp.get(g).push(m); });
    const names = [...byGrp.keys()].sort((a, b) => (a === "«без»") - (b === "«без»") || bgCmp(a, b));
    names.forEach(g => {
      const list = byGrp.get(g);
      const open = forceOpen || erpMatOpenGroups.has(g);
      const below = list.filter(m => m.below_min).length;
      bodyHtml += `<tr class="mat-grp-head" data-ghead="${escapeAttr(g)}" title="Клик: ${open ? "сгъва" : "разгъва"} групата"><td colspan="12">
        <span class="mat-grp-arrow">${open ? "▾" : "▸"}</span> ${g === "«без»" ? '<span class="erp-muted">— без група —</span>' : `<b>${escapeHtml(g)}</b>`}
        <span class="erp-muted">(${list.length})</span>${below ? ` <span class="erp-warn">⚠ ${below} под минимум</span>` : ""}</td></tr>`;
      if (open) list.forEach(m => { if (shownRows < MAT_CAP) { bodyHtml += matRowHtml(m); shownRows++; } else capped = true; });
    });
    if (!names.length) bodyHtml = `<tr><td colspan="12" class="report-empty">Няма материали. Импортирай рецепти или добави ръчно.</td></tr>`;
  } else {
    capped = totalRows > MAT_CAP;
    const flat = capped ? rows.slice(0, MAT_CAP) : rows;
    shownRows = flat.length;
    bodyHtml = flat.map(matRowHtml).join("") ||
      `<tr><td colspan="12" class="report-empty">Няма материали. Импортирай рецепти или добави ръчно.</td></tr>`;
  }
  if (capped) bodyHtml += `<tr><td colspan="12" class="report-empty">Показани са първите ${shownRows} от ${totalRows} — пиши в търсачката, за да стесниш.</td></tr>`;

  v.innerHTML = `
    <div class="erp-toolbar">
      <input type="search" id="erp-mat-search" placeholder="Търси код, име, група… (Enter)" value="${escapeAttr(erpMatSearch)}" />
      ${(() => {
        const groups = [...new Set(ERP.materials.map(m => (m.group_name || "").trim()).filter(Boolean))].sort((a, b) => bgCmp(a, b));
        const hasNone = ERP.materials.some(m => !(m.group_name || "").trim());
        return `<select id="erp-mat-group" title="Показва само една група материали (групите идват от самите материали). Клик върху групата в таблицата прави същото.">
          <option value="">📂 Всички групи</option>
          ${groups.map(g => `<option value="${escapeAttr(g)}" ${g === erpMatGroup ? "selected" : ""}>${escapeHtml(g)}</option>`).join("")}
          ${hasNone ? `<option value="«без»" ${erpMatGroup === "«без»" ? "selected" : ""}>— без група —</option>` : ""}
        </select>`;
      })()}
      <label class="erp-check"><input type="checkbox" id="erp-mat-below" ${erpMatOnlyBelow ? "checked" : ""} /> Само липсващите</label>
      <button class="btn btn-small${erpMatGrouped ? " btn-primary" : ""}" id="erp-mat-grouped" title="Показва материалите на секции по групи — клик на заглавието на група я разгъва/сгъва">📂 По групи</button>
      ${typeof isOwnerAdmin === "function" && isOwnerAdmin() ? `<button class="btn btn-small" id="erp-mat-gclean" title="Слива дублирани изписвания на групи („профили“ и „Профили“) — само етикетите, нищо по рецепти/наличности. Снимка + „↩ Върни“.">🧽 Обедини групи</button>` : ""}
      <button class="btn btn-small" id="erp-mat-revision" title="Физическо преброяване срещу Системата: пишеш преброеното, Системата показва разликите и с потвърждение ги изравнява с по една корекция. Пази се снимка с „↩ Върни“ и дневник на ревизиите.">📋 Ревизия</button>
      <span class="spacer"></span>
      <span class="erp-count">${rows.length} материала${belowCount ? ` · <span class="erp-warn">${belowCount} под минимум</span>` : ""}</span>
      <button class="btn btn-small" id="erp-mat-needed" title="Какви материали трябва да купим за пуснатите в производство заявки">🛒 Необходими материали</button>
      <button class="btn btn-small" id="erp-mat-quick" title="Заприходи няколко материала наведнъж (цяла доставка)">⚡ Бърз приход</button>
      <button class="btn btn-small btn-primary" id="erp-mat-add">+ Нов материал</button>
    </div>
    <div class="erp-kg-total">⚖ Общо наличност: <strong>${erpNum(totalKg)} кг</strong>${noWeight ? ` <span class="erp-muted">(${noWeight} материала без зададено тегло на мярка — не влизат в сумата)</span>` : ""}</div>
    <table class="report-table erp-table">
      <thead>
        <tr><th>Код</th><th>Име</th><th>Група</th><th>Вид</th>
            <th class="num">Наличност</th><th class="num" title="Запазено от пуснатите в производство поръчки — оставащото за рязане по заявките">В произв.</th><th class="num" title="Наличност − в производство: с това количество реално разполагаме за нови поръчки">Свободно</th><th>Мярка</th><th class="num">В кг</th><th class="num">Минимум</th>
            <th class="num cost-cell">Ср. цена</th><th></th></tr>
      </thead>
      <tbody>${bodyHtml}</tbody>
    </table>`;

  uiSearchEnter(document.getElementById("erp-mat-search"), val => {
    erpMatSearch = val; erpRenderMaterials();
    const el = document.getElementById("erp-mat-search"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  });
  document.getElementById("erp-mat-below").addEventListener("change", e => {
    erpMatOnlyBelow = e.target.checked; erpRenderMaterials();
  });
  const grpSel = document.getElementById("erp-mat-group");
  if (grpSel) grpSel.addEventListener("change", () => { erpMatGroup = grpSel.value; erpRenderMaterials(); });
  const grpBtn = document.getElementById("erp-mat-grouped");
  if (grpBtn) grpBtn.addEventListener("click", () => {
    erpMatGrouped = !erpMatGrouped;
    try { localStorage.setItem("erp_mat_grouped", erpMatGrouped ? "1" : "0"); } catch (e) {}
    erpRenderMaterials();
  });
  const gcBtn = document.getElementById("erp-mat-gclean");
  if (gcBtn) gcBtn.addEventListener("click", () => erpMatGroupsCleanView());
  const mrvBtn = document.getElementById("erp-mat-revision");
  if (mrvBtn) mrvBtn.addEventListener("click", () => erpMatRevisionView());
  v.querySelectorAll("tr[data-ghead]").forEach(tr => tr.addEventListener("click", () => {
    const g = tr.dataset.ghead;
    if (erpMatOpenGroups.has(g)) erpMatOpenGroups.delete(g); else erpMatOpenGroups.add(g);
    erpRenderMaterials();
  }));
  v.querySelectorAll("td[data-grp]").forEach(td => td.addEventListener("click", () => {
    erpMatGroup = erpMatGroup === td.dataset.grp ? "" : td.dataset.grp;   // втори клик маха филтъра
    erpRenderMaterials();
  }));
  document.getElementById("erp-mat-add").addEventListener("click", () => erpEditMaterial(null));
  const needBtn = document.getElementById("erp-mat-needed");
  if (needBtn) needBtn.addEventListener("click", erpMatNeededDialog);
  const quickBtn = document.getElementById("erp-mat-quick");
  if (quickBtn) quickBtn.addEventListener("click", erpQuickIntake);
  v.querySelectorAll("[data-move]").forEach(b =>
    b.addEventListener("click", () => erpMovementDialog(Number(b.dataset.move))));
  v.querySelectorAll("[data-hist]").forEach(b =>
    b.addEventListener("click", () => erpHistoryDialog(Number(b.dataset.hist))));
  v.querySelectorAll("[data-supp]").forEach(b =>
    b.addEventListener("click", () => erpMatSuppliersDialog(Number(b.dataset.supp))));
  v.querySelectorAll("[data-edit]").forEach(b =>
    b.addEventListener("click", () => erpEditMaterial(Number(b.dataset.edit))));
  v.querySelectorAll("[data-setkg]").forEach(b =>
    b.addEventListener("click", () => erpSetMatKg(Number(b.dataset.setkg))));
}

// Бърз диалог: тегло на 1 мярка (кг) за материал, който не е в кг.
function erpSetMatKg(matId) {
  const m = ERP.matById[matId]; if (!m) return;
  const cur = Number((ERP.matKg || {})[matId]) || "";
  const { wrap, close } = erpDialog(`
    <h3>Тегло на 1 ${escapeHtml(m.unit || "мярка")}</h3>
    <p class="erp-muted">${escapeHtml(m.code || "")} ${escapeHtml(m.name || "")}</p>
    <label>Колко кг тежи 1 ${escapeHtml(m.unit || "мярка")}? <input type="number" id="mk-w" step="any" min="0" value="${escapeAttr(String(cur))}" /></label>
    <p class="erp-muted">Наличност: ${erpNum(m.stock)} ${escapeHtml(m.unit || "")}. Ще се смята в кг = наличност × това тегло.</p>
    <div class="erp-dialog-actions">
      <button class="btn" id="mk-cancel">Отказ</button>
      <button class="btn btn-primary" id="mk-save">Запиши</button>
    </div>
    <p class="save-status" id="mk-status"></p>`);
  wrap.querySelector("#mk-cancel").addEventListener("click", close);
  wrap.querySelector("#mk-save").addEventListener("click", async () => {
    const w = erpToNum(wrap.querySelector("#mk-w").value);
    ERP.matKg = ERP.matKg || {};
    if (w > 0) ERP.matKg[matId] = w; else delete ERP.matKg[matId];
    wrap.querySelector("#mk-status").textContent = "Записва…";
    const ok = await erpSaveMatKg();
    if (!ok) { wrap.querySelector("#mk-status").textContent = "⚠ грешка"; return; }
    close(); erpRenderMaterials();
  });
}

/* ---------- Малък модал (общ помощник) ---------- */
function erpDialog(html) {
  const wrap = document.createElement("div");
  wrap.className = "overlay erp-dialog";
  wrap.innerHTML = `<div class="erp-dialog-box">${html}</div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  return { wrap, close };
}

/* ---------- Движение (входящ / изписване / корекция) ---------- */
function erpMovementDialog(matId) {
  const m = ERP.matById[matId]; if (!m) return;
  const { wrap, close } = erpDialog(`
    <h3>Движение — ${escapeHtml(m.name)}</h3>
    <p class="hint">Текуща наличност: <strong>${erpNum(m.stock)} ${escapeHtml(m.unit || "")}</strong></p>
    <label>Вид движение
      <select id="mv-kind">
        <option value="входящ">Входящ (+)</option>
        <option value="изписване">Изписване (−)</option>
        <option value="начално">Начално салдо</option>
        <option value="корекция">Корекция (±)</option>
      </select>
    </label>
    <label>Количество (${escapeHtml(m.unit || "")})
      <input type="number" id="mv-qty" step="any" min="0" inputmode="decimal" placeholder="0" />
    </label>
    <label id="mv-price-lbl">Доставна цена (€ за 1 ${escapeHtml(m.unit || "мярка")}) <span class="erp-muted">— обновява средната цена</span>
      <input type="number" id="mv-price" step="any" min="0" inputmode="decimal" placeholder="0.00" value="${(Number(m.avg_cost) > 0) ? escapeAttr(String(m.avg_cost)) : ""}" />
    </label>
    <label>Доставчик / № заявка / бележка
      <input type="text" id="mv-ref" placeholder="напр. Метал ООД, № 1234" />
    </label>
    <label>Забележка
      <input type="text" id="mv-note" placeholder="по избор" />
    </label>
    <p class="hint" id="mv-corr-hint" hidden>При „Корекция" въведи количеството със знак (напр. -5 за брак).</p>
    <div class="erp-dialog-actions">
      <button class="btn" id="mv-cancel">Отказ</button>
      <button class="btn btn-primary" id="mv-save">Запиши</button>
    </div>
    <p class="save-status" id="mv-status"></p>`);

  const kind = wrap.querySelector("#mv-kind");
  const qty = wrap.querySelector("#mv-qty");
  const corrHint = wrap.querySelector("#mv-corr-hint");
  const priceLbl = wrap.querySelector("#mv-price-lbl");
  const updKind = () => {
    const isCorr = kind.value === "корекция";
    corrHint.hidden = !isCorr;
    qty.min = isCorr ? "" : "0";
    // Доставна цена има смисъл само при приход (входящ / начално салдо).
    const isIn = kind.value === "входящ" || kind.value === "начално";
    if (priceLbl) priceLbl.hidden = !isIn;
  };
  kind.addEventListener("change", updKind);
  updKind();
  wrap.querySelector("#mv-cancel").addEventListener("click", close);
  wrap.querySelector("#mv-save").addEventListener("click", async () => {
    const k = kind.value;
    let amount = erpToNum(qty.value);
    if (!amount) { wrap.querySelector("#mv-status").textContent = "Въведи количество."; return; }
    // Знак според вида: изписване → минус; входящ/начално → плюс; корекция → както е въведено.
    let signed = amount;
    if (k === "изписване") signed = -Math.abs(amount);
    else if (k === "входящ" || k === "начално") signed = Math.abs(amount);
    // при корекция запазваме знака от въведеното (позволяваме ± чрез текст)
    if (k === "корекция") signed = erpToNum(qty.value);

    wrap.querySelector("#mv-status").textContent = "Записва…";
    const { error } = await sb.from("stock_movements").insert({
      material_id: matId, kind: k, quantity: signed,
      ref: wrap.querySelector("#mv-ref").value || null,
      note: wrap.querySelector("#mv-note").value || null,
      created_by: (typeof MY_ACCESS !== "undefined" && MY_ACCESS.email) || null,
    });
    if (error) { wrap.querySelector("#mv-status").textContent = "⚠ " + error.message; return; }
    // Доставна цена при приход → обновяваме средната цена (претеглено; при начално салдо — директно).
    const priceEl = wrap.querySelector("#mv-price");
    const price = priceEl ? (erpToNum(priceEl.value) || 0) : 0;
    if ((k === "входящ" || k === "начално") && price > 0) {
      const stock = Number(m.stock) || 0, avg = Number(m.avg_cost) || 0, addq = Math.abs(amount);
      const base = Math.max(0, stock);   // отрицателна наличност не тежи в средната цена
      const newAvg = (k === "начално") ? price : ((base + addq) > 0 ? (base * avg + addq * price) / (base + addq) : price);
      try { await sb.from("materials").update({ avg_cost: newAvg }).eq("id", matId); } catch (e) {}
    }
    close();
    await erpReload();
  });
}

/* ---------- История на движенията ---------- */
async function erpHistoryDialog(matId) {
  const m = ERP.matById[matId]; if (!m) return;
  const { wrap, close } = erpDialog(`
    <h3>История — ${escapeHtml(m.name)}</h3>
    <div id="hist-body"><p class="erp-loading">Зареждане…</p></div>
    <div class="erp-dialog-actions"><button class="btn" id="hist-close">Затвори</button></div>`);
  wrap.querySelector("#hist-close").addEventListener("click", close);
  const { data, error } = await sb.from("stock_movements")
    .select("*").eq("material_id", matId).order("created_at", { ascending: false }).limit(200);
  const body = wrap.querySelector("#hist-body");
  if (error) { body.innerHTML = `<p class="erp-warn">${escapeHtml(error.message)}</p>`; return; }
  if (!data || !data.length) { body.innerHTML = `<p class="report-empty">Няма движения.</p>`; return; }
  body.innerHTML = `
    <table class="report-table erp-table">
      <thead><tr><th>Дата</th><th>Вид</th><th class="num">Кол-во</th><th>Реф.</th><th>Забележка</th><th>От</th></tr></thead>
      <tbody>${data.map(r => `
        <tr>
          <td>${escapeHtml((r.created_at || "").slice(0, 16).replace("T", " "))}</td>
          <td>${escapeHtml(r.kind)}</td>
          <td class="num ${Number(r.quantity) < 0 ? "erp-warn" : ""}">${erpNum(r.quantity)}</td>
          <td>${escapeHtml(r.ref || "")}</td>
          <td>${escapeHtml(r.note || "")}</td>
          <td>${escapeHtml(r.created_by || "")}</td>
        </tr>`).join("")}</tbody>
    </table>`;
}

/* ---------- 🚚 Доставчици на артикула ----------
   От кои доставчици сме купували този материал: обобщение по доставчик (брой
   доставки, общо количество, последна дата и цена) + всички доставки. Черпи от
   „Покупки" (редовете на фактурите с този материал) и допълва с приходите в
   склада, където доставчикът е писан на ръка (Бърз приход / Движение) — без
   тези от заприходена фактура (ref „Фактура …"), за да не излизат двойно. */
async function erpMatSuppliersDialog(matId) {
  const m = ERP.matById[matId]; if (!m) return;
  const { wrap, close } = erpDialog(`
    <h3>🚚 Доставчици — ${escapeHtml(m.name || "")}</h3>
    <p class="erp-muted" style="margin:-4px 0 8px">${escapeHtml(m.code || "")}${m.group_name ? " · " + escapeHtml(m.group_name) : ""} · мярка: ${escapeHtml(m.unit || "—")}</p>
    <div id="msup-body"><p class="erp-loading">Зареждане…</p></div>
    <div class="erp-dialog-actions"><button class="btn btn-primary" id="msup-close">Затвори</button></div>`);
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-wide");
  wrap.querySelector("#msup-close").addEventListener("click", close);

  // 1) Покупките (фактурите) с ред за този материал.
  try { if (typeof erpLoadPurchases === "function" && (typeof erpPurchases === "undefined" || !erpPurchases)) await erpLoadPurchases(); } catch (e) {}
  const buys = [];
  ((typeof erpPurchases !== "undefined" && erpPurchases) || []).forEach(o => (o.lines || []).forEach(l => {
    if (o.docType === "credit") return;   // КИ е ВРЪЩАНЕ, не доставка — вън от историята на доставките
    if (Number(l.materialId) !== Number(matId)) return;
    buys.push({
      date: String(o.date || ""), supplier: String(o.supplierName || "").trim() || "—",
      qty: erpToNum(l.qty) || 0, price: erpToNum(l.unitPrice) || 0,
      cur: (typeof erpPuCur === "function") ? erpPuCur(o) : (o.currency || "EUR"),
      inv: o.invoiceNo || "", posted: !!o.posted,
    });
  }));
  buys.sort((a, b) => b.date.localeCompare(a.date));

  // 2) Приходи в склада с бележка за доставчик, писана на ръка.
  let intakes = [];
  try {
    const { data } = await sb.from("stock_movements").select("created_at,quantity,ref")
      .eq("material_id", matId).eq("kind", "входящ").not("ref", "is", null)
      .order("created_at", { ascending: false }).limit(200);
    intakes = (data || []).filter(r => String(r.ref || "").trim() && !/^Фактура /.test(String(r.ref)));
  } catch (e) {}

  const body = wrap.querySelector("#msup-body");
  if (!body) return;
  if (!buys.length && !intakes.length) {
    body.innerHTML = `<p class="report-empty">Няма записани доставки за този артикул — нито фактура в „Покупки", нито приход в склада с посочен доставчик.</p>`;
    return;
  }
  const money = (v, cur) => (typeof erpPuMoney === "function") ? erpPuMoney(v, cur) : erpEur(v);
  // Обобщение по доставчик (последната доставка определя „последна цена").
  const bySup = {};
  buys.forEach(b => {
    const k = b.supplier.toLowerCase();
    const g = bySup[k] || (bySup[k] = { name: b.supplier, n: 0, qty: 0, last: "", lastPrice: 0, lastCur: "EUR" });
    g.n++; g.qty += b.qty;
    if (b.date >= g.last) { g.last = b.date; if (b.price) { g.lastPrice = b.price; g.lastCur = b.cur; } }
  });
  const groups = Object.values(bySup).sort((a, b) => b.last.localeCompare(a.last));
  body.innerHTML = `
    ${groups.length ? `
      <table class="report-table erp-table">
        <thead><tr><th>Доставчик</th><th class="num">Доставки</th><th class="num">Общо кол-во</th><th>Последна доставка</th><th class="num">Последна цена</th></tr></thead>
        <tbody>${groups.map(g => `<tr>
          <td data-label="Доставчик"><b>${escapeHtml(g.name)}</b></td>
          <td class="num" data-label="Доставки">${g.n}</td>
          <td class="num" data-label="Общо кол-во">${erpNum(g.qty)} ${escapeHtml(m.unit || "")}</td>
          <td data-label="Последна доставка">${escapeHtml(erpDMY(g.last) || "—")}</td>
          <td class="num" data-label="Последна цена">${g.lastPrice ? money(g.lastPrice, g.lastCur) : "—"}</td>
        </tr>`).join("")}</tbody>
      </table>
      <h4 style="margin:12px 0 4px">Доставките по фактури (${buys.length})</h4>
      <table class="report-table erp-table">
        <thead><tr><th>Дата</th><th>Доставчик</th><th class="num">Кол-во</th><th class="num">Ед. цена</th><th>Фактура №</th></tr></thead>
        <tbody>${buys.slice(0, 50).map(b => `<tr>
          <td>${escapeHtml(erpDMY(b.date) || "—")}</td>
          <td>${escapeHtml(b.supplier)}</td>
          <td class="num">${erpNum(b.qty)}</td>
          <td class="num">${b.price ? money(b.price, b.cur) : "—"}</td>
          <td>${escapeHtml(b.inv)}${b.posted ? "" : ' <span class="erp-muted">(чернова)</span>'}</td>
        </tr>`).join("")}</tbody>
      </table>
      ${buys.length > 50 ? `<p class="hint">Показани са последните 50 от ${buys.length} доставки.</p>` : ""}`
    : `<p class="report-empty">Няма фактури с този артикул в „Покупки".</p>`}
    ${intakes.length ? `
      <h4 style="margin:12px 0 4px">Приходи в склада с посочен доставчик (${intakes.length})</h4>
      <table class="report-table erp-table">
        <thead><tr><th>Дата</th><th class="num">Кол-во</th><th>Доставчик / бележка</th></tr></thead>
        <tbody>${intakes.slice(0, 30).map(r => `<tr>
          <td>${escapeHtml(erpDMY(String(r.created_at || "").slice(0, 10)) || "")}</td>
          <td class="num">${erpNum(r.quantity)}</td>
          <td>${escapeHtml(r.ref || "")}</td>
        </tr>`).join("")}</tbody>
      </table>` : ""}`;
}

/* ---------- Ръчно добавяне / редакция на материал ---------- */
function erpEditMaterial(matId) {
  const m = matId ? ERP.matById[matId] : null;
  const { wrap, close } = erpDialog(`
    <h3>${m ? "Редакция на материал" : "Нов материал"}</h3>
    <label>Код${m ? "" : ' <span class="erp-muted">(предложен пореден)</span>'}<input type="text" id="mt-code" value="${m ? escapeAttr(m.code || "") : escapeAttr(erpNextCode())}" /></label>
    <label>Име<input type="text" id="mt-name" value="${m ? escapeAttr(m.name || "") : ""}" /></label>
    <label>Група${(() => {
      // Избор от съществуващите групи вместо писане на ръка (Данко, 18.12.2026)
      // — да не се пръкват дублирани групи от различно изписване.
      const cur = (m && (m.group_name || "").trim()) || "";
      const groups = [...new Set(ERP.materials.map(x => (x.group_name || "").trim()).filter(Boolean).concat(cur ? [cur] : []))].sort((a, b) => bgCmp(a, b));
      return `<select id="mt-group">
        <option value="">— без група —</option>
        ${groups.map(g => `<option value="${escapeAttr(g)}" ${g === cur ? "selected" : ""}>${escapeHtml(g)}</option>`).join("")}
        <option value="__new__">➕ нова група…</option>
      </select>`;
    })()}</label>
    <label id="mt-group-new-wrap" style="display:none">Име на новата група<input type="text" id="mt-group-new" placeholder="напр. Тръби" /></label>
    <label>Мярка<input type="text" id="mt-unit" value="${m ? escapeAttr(m.unit || "кг") : "кг"}" /></label>
    <label>Тегло на 1 мярка (кг) <span class="erp-muted">— ако мярката НЕ е кг (за наличност в кг)</span><input type="number" id="mt-kg" step="any" min="0" value="${m && ERP.matKg && ERP.matKg[m.id] ? escapeAttr(String(ERP.matKg[m.id])) : ""}" placeholder="напр. 1 лист = 47 кг" /></label>
    <label class="cost-cell">Средна цена (€)<input type="number" id="mt-cost" step="any" min="0" value="${m ? (m.avg_cost || 0) : 0}" /></label>
    <label>Минимум (точка на презареждане)<input type="number" id="mt-min" step="any" min="0" value="${m ? (m.min_stock || 0) : 0}" /></label>
    <label class="erp-check"><input type="checkbox" id="mt-purch" ${m && m.is_purchased ? "checked" : ""} /> Покупни/стока (иначе метал)</label>
    <div class="erp-dialog-actions">
      <button class="btn" id="mt-cancel">Отказ</button>
      <button class="btn btn-primary" id="mt-save">Запиши</button>
    </div>
    <p class="save-status" id="mt-status"></p>`);
  wrap.querySelector("#mt-cancel").addEventListener("click", close);
  wrap.querySelector("#mt-group").addEventListener("change", e => {
    const w = wrap.querySelector("#mt-group-new-wrap");
    w.style.display = e.target.value === "__new__" ? "" : "none";
    if (e.target.value === "__new__") wrap.querySelector("#mt-group-new").focus();
  });
  wrap.querySelector("#mt-save").addEventListener("click", async () => {
    const name = wrap.querySelector("#mt-name").value.trim();
    if (!name) { wrap.querySelector("#mt-status").textContent = "Въведи име."; return; }
    const payload = {
      code: wrap.querySelector("#mt-code").value.trim() || null,
      name,
      group_name: (() => {
        const sel = wrap.querySelector("#mt-group").value;
        if (sel !== "__new__") return sel || null;
        const nv = wrap.querySelector("#mt-group-new").value.trim();
        // Нова група, изписана като съществуваща (само с друга големина на
        // буквите) → ползва се съществуващото изписване, без дубъл.
        const same = ERP.materials.map(x => (x.group_name || "").trim()).find(g => g && g.toLowerCase() === nv.toLowerCase());
        return same || nv || null;
      })(),
      unit: wrap.querySelector("#mt-unit").value.trim() || "кг",
      avg_cost: erpToNum(wrap.querySelector("#mt-cost").value),
      min_stock: erpToNum(wrap.querySelector("#mt-min").value),
      is_purchased: wrap.querySelector("#mt-purch").checked,
    };
    wrap.querySelector("#mt-status").textContent = "Записва…";
    const kgW = erpToNum(wrap.querySelector("#mt-kg").value);
    let error;
    if (m) ({ error } = await sb.from("materials").update(payload).eq("id", m.id));
    else ({ error } = await sb.from("materials").insert(payload));
    if (error) { wrap.querySelector("#mt-status").textContent = "⚠ " + error.message; return; }
    // Тегло на мярка (кг) се пази в app_config; за нов материал се задава после с „задай тегло".
    if (m) { ERP.matKg = ERP.matKg || {}; if (kgW > 0) ERP.matKg[m.id] = kgW; else delete ERP.matKg[m.id]; await erpSaveMatKg(); }
    close();
    await erpReload();
  });
}

/* ---------- 🧽 Обединяване на дублирани групи (Данко, 18.12.2026) ----------
   Слива различни изписвания на една и съща група („профили“/„Профили“) —
   сменя САМО етикета group_name на материалите. Рецепти, наличности, цени и
   движения сочат материала по id и не се пипат. МАСОВ ЗАПИС: снимка
   (mat_groups_backup) + „↩ Върни“ + потвърждение с изброяване. */
let erpMatMergePlan = [];   // ръчни сливания, чакащи изпълнение (в сесията)

// Клъстери: групи, които се различават само по големина на буквите/интервали.
function erpMatGroupClusters() {
  const counts = new Map();
  ERP.materials.forEach(m => { const g = (m.group_name || "").trim(); if (g) counts.set(g, (counts.get(g) || 0) + 1); });
  const byKey = new Map();
  [...counts.keys()].forEach(raw => { const k = raw.toLowerCase().replace(/\s+/g, " "); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(raw); });
  const clusters = [];
  byKey.forEach(vars => {
    if (vars.length < 2) return;
    const target = vars.slice().sort((a, b) => (counts.get(b) - counts.get(a)) || bgCmp(a, b))[0];
    clusters.push({ target, targetCount: counts.get(target),
      variants: vars.filter(x => x !== target).map(x => ({ raw: x, count: counts.get(x) })) });
  });
  clusters.sort((a, b) => bgCmp(a.target, b.target));
  return clusters;
}

function erpMatGroupIds(rawTrimmed) {
  return ERP.materials.filter(m => (m.group_name || "").trim() === rawTrimmed).map(m => m.id);
}

async function erpMatGroupsExecute(merges) {
  const saved = new Date().toISOString();
  // 1) СНИМКАТА — старите етикети на всеки засегнат материал, преди писане.
  const affected = [];
  merges.forEach(mg => { ERP.materials.forEach(m => {
    if ((m.group_name || "").trim() === mg.from) affected.push({ mid: m.id, group_name: m.group_name });
  }); });
  const bk = await sb.from("app_config").upsert({ id: "mat_groups_backup",
    data: { saved, rows: affected, merges }, updated_at: saved });
  if (bk.error) throw new Error("Снимката за връщане не се записа: " + bk.error.message);
  // 2) Сливанията — по id (хваща и изписвания с водещи/крайни интервали).
  let changed = 0;
  for (const mg of merges) {
    const ids = erpMatGroupIds(mg.from);
    if (!ids.length) continue;
    const r = await sb.from("materials").update({ group_name: mg.to }).in("id", ids);
    if (r.error) throw new Error(`Групата „${mg.from}“ не се обедини: ` + r.error.message);
    changed += ids.length;
  }
  return changed;
}

async function erpMatGroupsUndo() {
  const r = await sb.from("app_config").select("data").eq("id", "mat_groups_backup").maybeSingle();
  const b = r && r.data && r.data.data;
  if (!b || !b.rows || !b.rows.length) { alert("Няма запазено обединяване за връщане."); return false; }
  if (!confirm(`↩ Връщане на обединяването от ${erpDMY((b.saved || "").slice(0, 10))} (${b.rows.length} материала)?\nСтарите изписвания на групите се връщат както бяха.`)) return false;
  // Връщаме по старата стойност: едно обновяване на стара група (пести заявки).
  const byOld = new Map();
  b.rows.forEach(x => { const k = x.group_name == null ? "" : String(x.group_name); if (!byOld.has(k)) byOld.set(k, []); byOld.get(k).push(x.mid); });
  for (const [old, ids] of byOld) {
    const u = await sb.from("materials").update({ group_name: old === "" ? null : old }).in("id", ids);
    if (u.error) { alert("Връщането спря по средата: " + u.error.message + "\nОпитай пак — снимката е запазена."); return false; }
  }
  try { await sb.from("app_config").upsert({ id: "mat_groups_backup", data: { saved: b.saved, undone: new Date().toISOString(), rows: [] }, updated_at: new Date().toISOString() }); } catch (e) {}
  alert(`↩ Върнати са групите на ${b.rows.length} материала.`);
  return true;
}

/* Екранът „🧽 Обедини групи“ — в раздела, с „← Назад“. */
async function erpMatGroupsCleanView() {
  const v = erpView();
  const clusters = erpMatGroupClusters();
  const bkr = await sb.from("app_config").select("data").eq("id", "mat_groups_backup").maybeSingle();
  const hasBackup = !!(bkr && bkr.data && bkr.data.data && (bkr.data.data.rows || []).length);
  const counts = new Map();
  ERP.materials.forEach(m => { const g = (m.group_name || "").trim(); if (g) counts.set(g, (counts.get(g) || 0) + 1); });
  const allGroups = [...counts.keys()].sort((a, b) => bgCmp(a, b));
  const planHtml = erpMatMergePlan.length ? `
    <table class="report-table erp-table" style="margin-top:8px">
      <thead><tr><th>От група</th><th>Става</th><th class="num">Материали</th><th></th></tr></thead>
      <tbody>${erpMatMergePlan.map((p, i) => `<tr>
        <td data-label="От група">„${escapeHtml(p.from)}“</td>
        <td data-label="Става"><b>„${escapeHtml(p.to)}“</b></td>
        <td class="num" data-label="Материали">${counts.get(p.from) || 0}</td>
        <td data-label=""><button class="btn btn-small" data-unplan="${i}">✕</button></td>
      </tr>`).join("")}</tbody>
    </table>` : `<p class="erp-muted">Няма добавени ръчни сливания.</p>`;
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="mgc-back">← Назад</button>
      <span class="erp-count">🧽 Обединяване на групи материали</span>
      <span class="spacer"></span>
      ${hasBackup ? `<button class="btn btn-small" id="mgc-undo" title="Връща старите изписвания на групите по снимката от последното обединяване">↩ Върни последното обединяване</button>` : ""}
    </div>
    <p class="hint">Сменя се <b>само етикетът „Група“</b> на материалите — рецептите, наличностите, цените и историята
      сочат материала по вътрешния му номер и не се пипат по никакъв начин. Преди записа се пази снимка —
      „↩ Върни“ връща старите изписвания.</p>
    <h4 class="erp-group-head">Намерени дублирани изписвания — ${clusters.length}</h4>
    ${clusters.length ? `
    <table class="report-table erp-table">
      <thead><tr><th></th><th>Дублирани изписвания</th><th>Стават</th></tr></thead>
      <tbody>${clusters.map((c, i) => `<tr>
        <td data-label=""><input type="checkbox" class="mgc-cl" data-cl="${i}" checked /></td>
        <td data-label="Дублирани изписвания">${c.variants.map(x => `„${escapeHtml(x.raw)}“ <span class="erp-muted">(${x.count})</span>`).join(", ")}</td>
        <td data-label="Стават"><b>„${escapeHtml(c.target)}“</b> <span class="erp-muted">(${c.targetCount})</span></td>
      </tr>`).join("")}</tbody>
    </table>` : `<p class="report-empty">✅ Няма групи, които се различават само по изписване.</p>`}
    <h4 class="erp-group-head" style="margin-top:18px">Ръчно сливане <span class="erp-muted">— за групи с различни имена (напр. „Профил“ → „Профили“)</span></h4>
    <div class="erp-toolbar">
      <select id="mgc-from"><option value="">— от група —</option>${allGroups.map(g => `<option value="${escapeAttr(g)}">${escapeHtml(g)} (${counts.get(g)})</option>`).join("")}</select>
      <span>→</span>
      <select id="mgc-to"><option value="">— в група —</option>${allGroups.map(g => `<option value="${escapeAttr(g)}">${escapeHtml(g)} (${counts.get(g)})</option>`).join("")}</select>
      <button class="btn btn-small" id="mgc-add">➕ Добави към плана</button>
    </div>
    ${planHtml}
    <div class="erp-toolbar" style="margin-top:14px">
      <button class="btn btn-primary" id="mgc-go">🧽 Обедини групите</button>
    </div>`;
  v.querySelector("#mgc-back").addEventListener("click", () => { erpMatMergePlan = []; erpRenderMaterials(); });
  const ub = v.querySelector("#mgc-undo");
  if (ub) ub.addEventListener("click", async () => { if (await erpMatGroupsUndo()) { await erpReload(); erpMatGroupsCleanView(); } });
  v.querySelectorAll("[data-unplan]").forEach(b => b.addEventListener("click", () => {
    erpMatMergePlan.splice(Number(b.dataset.unplan), 1); erpMatGroupsCleanView();
  }));
  v.querySelector("#mgc-add").addEventListener("click", () => {
    const from = v.querySelector("#mgc-from").value, to = v.querySelector("#mgc-to").value;
    if (!from || !to) { alert("Избери и двете групи."); return; }
    if (from === to) { alert("Групите са една и съща."); return; }
    if (erpMatMergePlan.some(p => p.from === from)) { alert(`„${from}“ вече е в плана.`); return; }
    erpMatMergePlan.push({ from, to });
    erpMatGroupsCleanView();
  });
  v.querySelector("#mgc-go").addEventListener("click", async () => {
    const merges = [];
    v.querySelectorAll(".mgc-cl:checked").forEach(cb => {
      const c = clusters[Number(cb.dataset.cl)];
      c.variants.forEach(x => merges.push({ from: x.raw, to: c.target }));
    });
    erpMatMergePlan.forEach(p => merges.push({ from: p.from, to: p.to }));
    if (!merges.length) { alert("Няма избрано нищо за обединяване."); return; }
    // Една група на две различни места → стоп (иначе печели случайният ред).
    const fromSeen = new Set();
    for (const mg of merges) {
      if (fromSeen.has(mg.from)) { alert(`Групата „${mg.from}“ е пратена на две различни места — махни едното от плана.`); return; }
      fromSeen.add(mg.from);
    }
    // Верижно решаване: А → Б и Б → В значи А → В (авто и ръчни заедно);
    // омагьосан кръг (А → Б и Б → А) спира всичко.
    const toOf = new Map(merges.map(mg => [mg.from, mg.to]));
    for (const mg of merges) {
      const seen = new Set([mg.from]);
      while (toOf.has(mg.to)) {
        if (seen.has(mg.to)) { alert(`Сливанията се въртят в кръг („${mg.from}“ → … → обратно) — махни едното от плана.`); return; }
        seen.add(mg.to); mg.to = toOf.get(mg.to);
      }
    }
    const total = merges.reduce((s, mg) => s + (counts.get(mg.from) || 0), 0);
    const listTxt = merges.map(mg => `• „${mg.from}“ (${counts.get(mg.from) || 0} материала) → „${mg.to}“`).join("\n");
    if (!confirm(`🧽 ОБЕДИНЯВАМ ${merges.length} ${merges.length === 1 ? "група" : "групи"} (${total} материала сменят етикета си):\n${listTxt}\n\nСменя се само „Група“ — рецепти, наличности и цени не се пипат.\nПреди записа се пази снимка — връща се с „↩ Върни последното обединяване“.\nДа продължа ли?`)) return;
    const go = v.querySelector("#mgc-go");
    go.disabled = true; go.textContent = "обединявам…";
    try {
      const n = await erpMatGroupsExecute(merges);
      erpMatMergePlan = [];
      await erpReload();
      alert(`✅ Готово: ${n} материала смениха групата си.\nАко нещо не е наред — „↩ Върни последното обединяване“.`);
    } catch (e) { alert("Грешка при обединяването: " + (e.message || e)); }
    erpMatGroupsCleanView();
  });
}

/* ---------- 📋 РЕВИЗИЯ НА СКЛАД МАТЕРИАЛИ (Данко, 18.12.2026) ----------
   Огледална на Ревизията в Склад детайли: физическо преброяване срещу
   Системата, едри полета за таблет (ползва стиловете ds-rev-*). Попълва се
   „Преброено“ само на проверените материали (празно = пропуснат, нулата СЕ
   пише). МАСОВ ЗАПИС: пресен прочит, потвърждение с изброяване, ПОВТОРЕН
   пресен прочит след потвърждението (мръднал склад → ново потвърждение),
   по една корекция в stock_movements (ref matrevision:<runId>), снимка
   mat_revision_backup + „↩ Върни“, дневник mat_revision_log. */
let MAT_REV_VALUES = {};   // въведените бройки; живеят до запис или презареждане

/* ПРЕСНИ наличности НАПРАВО от v_material_stock (не от кеша) — null при
   грешка, тогава записът СПИРА. Чете се НА СТРАНИЦИ (една заявка тихо реже
   на 1000 реда — липсващият материал би минал за нула и корекцията би била
   грешна); теглим само ненулевите, липсващ ред = 0. */
async function erpMatRevFresh() {
  const map = {};
  for (let from = 0; ; from += 1000) {
    const r = await sb.from("v_material_stock").select("id,stock")
      .neq("stock", 0).order("id", { ascending: true }).range(from, from + 999);
    if (!r || r.error) return null;
    (r.data || []).forEach(x => { map[x.id] = Number(x.stock) || 0; });
    if (!r.data || r.data.length < 1000) break;
  }
  return map;
}

async function erpMatRevExecute(rows) {
  const runId = Date.now().toString(36);
  const ref = "matrevision:" + runId;
  const saved = new Date().toISOString();
  const moves = rows.filter(p => (Number(p.diff) || 0) !== 0).map(p => ({
    material_id: Number(p.id), kind: "корекция", quantity: Number(p.diff) || 0, ref,
    note: `Ревизия ${erpDMY(saved.slice(0, 10))} — преброено ${erpNum(p.counted)} (по Системата ${erpNum(p.stock)})`,
    created_by: (typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.email) || null }));
  // Снимка и корекции САМО при разлики — ревизия без разлики не затрива
  // снимката на предишната (пише се само в дневника).
  if (moves.length) {
    const snapRows = rows.map(p => ({ mid: Number(p.id), code: p.code || "", name: p.name || "",
      stock: Number(p.stock) || 0, counted: Number(p.counted) || 0, diff: Number(p.diff) || 0 }));
    const bk = await sb.from("app_config").upsert({ id: "mat_revision_backup",
      data: { saved, runId, ref, rows: snapRows }, updated_at: saved });
    if (bk.error) throw new Error("Снимката за връщане не се записа: " + bk.error.message);
    const ins = await sb.from("stock_movements").insert(moves);
    if (ins.error) throw new Error("Корекциите не се записаха: " + ins.error.message);
  }
  try {
    const lg = await sb.from("app_config").select("data").eq("id", "mat_revision_log").maybeSingle();
    const list = (lg && lg.data && lg.data.data && Array.isArray(lg.data.data.list)) ? lg.data.data.list : [];
    const plus = moves.reduce((s, m) => s + (m.quantity > 0 ? m.quantity : 0), 0);
    const minus = moves.reduce((s, m) => s + (m.quantity < 0 ? -m.quantity : 0), 0);
    list.unshift({ saved, ref, checked: rows.length, corrected: moves.length, plus, minus });
    await sb.from("app_config").upsert({ id: "mat_revision_log",
      data: { list: list.slice(0, 20) }, updated_at: saved });
  } catch (e) {}
  return { checked: rows.length, corrected: moves.length, ref };
}

async function erpMatRevUndo() {
  const r = await sb.from("app_config").select("data").eq("id", "mat_revision_backup").maybeSingle();
  const b = r && r.data && r.data.data;
  if (!b || !b.rows || !b.rows.length || !b.ref) { alert("Няма запазена ревизия за връщане."); return false; }
  const nCorr = b.rows.filter(x => (Number(x.diff) || 0) !== 0).length;
  if (!confirm(`↩ Връщане на ревизията от ${erpDMY((b.saved || "").slice(0, 10))} (${nCorr} корекции)?\nКорекциите се изтриват — наличностите се връщат каквито бяха по Системата (плюс каквото е движено след това).`)) return false;
  const del = await sb.from("stock_movements").delete().eq("ref", b.ref);
  if (del && del.error) { alert("Корекциите не се изтриха: " + del.error.message); return false; }
  try { await sb.from("app_config").upsert({ id: "mat_revision_backup", data: { saved: b.saved, undone: new Date().toISOString(), rows: [] }, updated_at: new Date().toISOString() }); } catch (e) {}
  try {
    const lg = await sb.from("app_config").select("data").eq("id", "mat_revision_log").maybeSingle();
    const list = (lg && lg.data && lg.data.data && Array.isArray(lg.data.data.list)) ? lg.data.data.list : [];
    const it = list.find(x => x && x.ref === b.ref);
    if (it) { it.undone = true; await sb.from("app_config").upsert({ id: "mat_revision_log", data: { list }, updated_at: new Date().toISOString() }); }
  } catch (e) {}
  alert(`↩ Изтрити са корекциите от ревизията (${nCorr}).`);
  return true;
}

/* Екранът „📋 Ревизия“ на материалите — в раздела, с „← Назад“. */
async function erpMatRevisionView() {
  const v = erpView();
  v.innerHTML = `<p class="erp-loading">Чета пресните наличности…</p>`;
  if (typeof erpRefreshMatStock === "function") { try { await erpRefreshMatStock(); } catch (e) {} }
  const bkr = await sb.from("app_config").select("data").eq("id", "mat_revision_backup").maybeSingle();
  const hasBackup = !!(bkr && bkr.data && bkr.data.data && (bkr.data.data.rows || []).length);
  let lastLine = "";
  try {
    const lg = await sb.from("app_config").select("data").eq("id", "mat_revision_log").maybeSingle();
    const last = lg && lg.data && lg.data.data && Array.isArray(lg.data.data.list) ? lg.data.data.list[0] : null;
    if (last) lastLine = `Последна ревизия: ${erpDMY((last.saved || "").slice(0, 10))} — проверени ${last.checked}, корекции ${last.corrected}${last.undone ? " (върната)" : ""}.`;
  } catch (e) {}
  // Подредени по група (както ги търси Таня), после по име; „без група“ накрая.
  const list = ERP.materials.slice().sort((a, b) => {
    const ga = (a.group_name || "").trim(), gb = (b.group_name || "").trim();
    return ((ga === "") - (gb === "")) || bgCmp(ga, gb) || bgCmp(a.name, b.name);
  });
  const rowHtml = m => {
    const st = Number(m.stock) || 0;
    const val = MAT_REV_VALUES[m.id];
    const has = val != null;
    const d = has ? Math.round((val - st) * 1000) / 1000 : 0;
    return `<tr data-mid="${m.id}" data-text="${escapeAttr(((m.code || "") + " " + (m.name || "") + " " + (m.group_name || "")).toLowerCase())}" data-stock="${st}" class="${has ? (d ? "ds-rev-warn" : "ds-rev-filled") : ""}">
      <td data-label="Код"><b>${escapeHtml(m.code || "")}</b></td>
      <td data-label="Материал">${escapeHtml(m.name || "")}</td>
      <td data-label="Група">${escapeHtml((m.group_name || "").trim() || "—")}</td>
      <td data-label="Мярка">${escapeHtml(m.unit || "")}</td>
      <td class="num" data-label="По Системата">${erpNum(st)}</td>
      <td class="num" data-label="Преброено"><input class="ds-rev-in" type="text" inputmode="decimal" autocomplete="off" enterkeyhint="next" value="${has ? escapeAttr(String(val)) : ""}" /></td>
      <td class="num ds-rev-diff" data-label="Разлика">${has ? dsRevDiffHtml(d) : `<span class="erp-muted">—</span>`}</td>
    </tr>`;
  };
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="mrv-back">← Назад</button>
      <span class="erp-count">📋 Ревизия на Склад Материали</span>
      <span class="spacer"></span>
      ${hasBackup ? `<button class="btn btn-small" id="mrv-undo" title="Трие корекциите от последната записана ревизия — наличностите се връщат каквито бяха">↩ Върни последната ревизия</button>` : ""}
    </div>
    <p class="hint">Брои се <b>реално наличното</b> (в мярката на материала) и се пише в „Преброено“ — само на материалите,
      които проверявате (празното поле се пропуска; нулата СЕ ПИШЕ, ако няма нищо). Въведеното стои, докато не запишете
      или не презаредите страницата. При „Запиши“ Системата чете пресните наличности, изброява разликите и с потвърждение
      прави по една корекция на материал. Пази се снимка — „↩ Върни“ връща всичко.${lastLine ? `<br><b>${escapeHtml(lastLine)}</b>` : ""}</p>
    <div class="erp-toolbar">
      <input type="search" id="mrv-q" placeholder="Търси код, име или група…" autocomplete="off" />
      <label class="erp-inline"><input type="checkbox" id="mrv-only" /> само с наличност</label>
      <label class="erp-inline"><input type="checkbox" id="mrv-filled" /> само попълнените</label>
      <span id="mrv-count" class="erp-muted"></span>
    </div>
    <table class="report-table erp-table ds-rev-table">
      <thead><tr><th>Код</th><th>Материал</th><th>Група</th><th>Мярка</th><th class="num">По Системата</th><th class="num">Преброено</th><th class="num">Разлика</th></tr></thead>
      <tbody id="mrv-tbody">${list.map(rowHtml).join("")}</tbody>
    </table>
    <div class="ds-rev-save-bar">
      <span id="mrv-sum" class="erp-muted"></span>
      <span class="spacer"></span>
      <button class="btn btn-primary" id="mrv-save">✅ Запиши ревизията</button>
    </div>`;
  const tbody = v.querySelector("#mrv-tbody");
  const sumEl = v.querySelector("#mrv-sum");
  const saveBtn = v.querySelector("#mrv-save");
  const refreshSummary = () => {
    let filled = 0, diffs = 0, plus = 0, minus = 0;
    list.forEach(m => {
      const val = MAT_REV_VALUES[m.id];
      if (val == null) return;
      filled++;
      const d = Math.round((val - (Number(m.stock) || 0)) * 1000) / 1000;
      if (d > 0) { diffs++; plus += d; } else if (d < 0) { diffs++; minus -= d; }
    });
    sumEl.textContent = filled
      ? `Попълнени: ${filled} · с разлика: ${diffs}${diffs ? ` (+${erpNum(plus)} / −${erpNum(minus)})` : ""}`
      : "Още няма попълнени материали.";
    saveBtn.disabled = !filled;
    saveBtn.textContent = filled ? `✅ Запиши ревизията (${filled})` : "✅ Запиши ревизията";
  };
  refreshSummary();
  tbody.addEventListener("input", e => {
    const inp = e.target;
    if (!inp.classList.contains("ds-rev-in")) return;
    const tr = inp.closest("tr");
    const mid = Number(tr.getAttribute("data-mid"));
    const st = Number(tr.getAttribute("data-stock")) || 0;
    const val = dsRevParse(inp.value);
    if (val == null) delete MAT_REV_VALUES[mid]; else MAT_REV_VALUES[mid] = val;
    const d = val == null ? null : Math.round((val - st) * 1000) / 1000;
    tr.querySelector(".ds-rev-diff").innerHTML = val == null ? `<span class="erp-muted">—</span>` : dsRevDiffHtml(d);
    tr.classList.toggle("ds-rev-filled", val != null && !d);
    tr.classList.toggle("ds-rev-warn", val != null && !!d);
    refreshSummary();
  });
  tbody.addEventListener("keydown", e => {
    if (e.key !== "Enter" || !e.target.classList.contains("ds-rev-in")) return;
    e.preventDefault();
    const all = Array.from(tbody.querySelectorAll("tr")).filter(tr => tr.style.display !== "none");
    const cur = e.target.closest("tr");
    const next = all[all.indexOf(cur) + 1];
    const ni = next && next.querySelector(".ds-rev-in");
    if (ni) { ni.focus(); ni.select(); }
  });
  const applyFilter = () => {
    const q = (v.querySelector("#mrv-q").value || "").toLowerCase().trim();
    const only = v.querySelector("#mrv-only").checked;
    const filled = v.querySelector("#mrv-filled").checked;
    let shown = 0;
    tbody.querySelectorAll("tr").forEach(tr => {
      const mid = Number(tr.getAttribute("data-mid"));
      let ok = !q || (tr.getAttribute("data-text") || "").includes(q);
      if (ok && only) ok = (Number(tr.getAttribute("data-stock")) || 0) !== 0 || MAT_REV_VALUES[mid] != null;
      if (ok && filled) ok = MAT_REV_VALUES[mid] != null;
      tr.style.display = ok ? "" : "none";
      if (ok) shown++;
    });
    v.querySelector("#mrv-count").textContent = `${shown} от ${list.length} материала`;
  };
  applyFilter();
  v.querySelector("#mrv-q").addEventListener("input", applyFilter);
  v.querySelector("#mrv-only").addEventListener("change", applyFilter);
  v.querySelector("#mrv-filled").addEventListener("change", applyFilter);
  v.querySelector("#mrv-back").addEventListener("click", () => erpRenderMaterials());
  const ub = v.querySelector("#mrv-undo");
  if (ub) ub.addEventListener("click", async () => { if (await erpMatRevUndo()) { await erpReload(); MAT_REV_VALUES = {}; erpMatRevisionView(); } });
  saveBtn.addEventListener("click", async () => {
    const entries = list.map(m => ({ m, counted: MAT_REV_VALUES[m.id] })).filter(x => x.counted != null);
    if (!entries.length) return;
    saveBtn.disabled = true; saveBtn.textContent = "проверявам…";
    // Пресен прочит → потвърждение → ОЩЕ ЕДИН пресен прочит: ако складът е
    // мръднал, докато потвърждението е стояло, корекциите се преизчисляват
    // и се потвърждават наново (иначе стара корекция разминава склада).
    const computeRows = freshMap => entries.map(({ m, counted }) => {
      const stock = freshMap[m.id] != null ? freshMap[m.id] : 0;
      return { id: m.id, code: m.code || "", name: m.name || "", unit: m.unit || "", stock, counted, diff: Math.round((counted - stock) * 1000) / 1000 };
    });
    const corrKey = rows => rows.filter(r => r.diff !== 0).map(r => r.id + ":" + r.diff).join("|");
    let rows = null, confirmedKey = null, settled = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      let freshMap = null;
      try { freshMap = await erpMatRevFresh(); } catch (e) { freshMap = null; }
      if (!freshMap) { alert("Наличностите не се заредиха — записът е СПРЯН, нищо не е записано.\nПровери връзката и опитай пак."); refreshSummary(); return; }
      rows = computeRows(freshMap);
      if (confirmedKey != null && corrKey(rows) === confirmedKey) { settled = true; break; }
      const corr = rows.filter(r => r.diff !== 0);
      const listTxt = corr.slice(0, 15).map(r => `• ${r.code} ${r.name}: ${erpNum(r.stock)} → ${erpNum(r.counted)} ${r.unit} (${r.diff > 0 ? "+" : "−"}${erpNum(Math.abs(r.diff))})`).join("\n")
        + (corr.length > 15 ? `\n… и още ${corr.length - 15} материала` : "");
      const again = confirmedKey != null ? "⚠ НАЛИЧНОСТИТЕ МРЪДНАХА, докато потвърждението стоеше отворено — ето ПРЕИЗЧИСЛЕНИТЕ корекции:\n\n" : "";
      const msg = corr.length
        ? `${again}📋 ЗАПИСВАМ ревизията: проверени ${rows.length} материала, корекции ${corr.length}:\n${listTxt}\n\nНаличността на всеки става точно преброеното; историята на движенията остава.\nПреди записа се пази снимка — връща се с „↩ Върни последната ревизия“.\nДа продължа ли?`
        : `${again}📋 Всички ${rows.length} проверени материала СЪВПАДАТ със Системата.\nЗаписвам ревизията само в дневника (без корекции и без да пипам снимката на предишната). Да продължа ли?`;
      if (!confirm(msg)) { refreshSummary(); return; }
      confirmedKey = corrKey(rows);
    }
    if (!settled) {
      let freshMap = null;
      try { freshMap = await erpMatRevFresh(); } catch (e) { freshMap = null; }
      if (!freshMap) { alert("Наличностите не се заредиха — записът е СПРЯН, нищо не е записано.\nПровери връзката и опитай пак."); refreshSummary(); return; }
      const rows2 = computeRows(freshMap);
      if (corrKey(rows2) !== confirmedKey) { alert("Складът се движи в момента — записът е СПРЯН, нищо не е записано.\nОпитай пак след малко, в спокоен момент."); refreshSummary(); return; }
      rows = rows2;
    }
    saveBtn.textContent = "записвам…";
    try {
      const res = await erpMatRevExecute(rows);
      await erpReload();
      MAT_REV_VALUES = {};
      alert(`✅ Ревизията е записана: проверени ${res.checked}, корекции ${res.corrected}.\nАко нещо не е наред — „↩ Върни последната ревизия“.`);
    } catch (e) { alert("Грешка при записа на ревизията: " + (e.message || e)); }
    erpMatRevisionView();
  });
}

// „Необходими материали" — какво трябва да купим за пуснатите в производство
// заявки. Сумира оставащата нужда по всички поточни задачи (за 1-ва операция) и
// вади наличното. На живо — щом купиш/нарежеш, числата се променят.
async function erpMatNeededDialog() {
  try { if (typeof erpEnsureLoaded === "function") await erpEnsureLoaded(); } catch (e) {}
  if (typeof erpRefreshMatStock === "function") await erpRefreshMatStock();
  let tasks = (typeof TASKS !== "undefined" && Array.isArray(TASKS) && TASKS.length) ? TASKS : null;
  if (!tasks) {
    try {
      const { data } = await erpSelectAll("tasks", "id,data", "data->source->>flow", "true");
      tasks = (data || []).map(r => Object.assign({ id: r.id }, r.data || {}));
    } catch (e) { tasks = []; }
  }
  const rows = (typeof erpFlowMatNeeded === "function") ? erpFlowMatNeeded(tasks) : [];
  const buyRows = rows.filter(r => r.buy > 0);
  const okRows = rows.filter(r => r.buy <= 0);
  const rowHtml = r => `<tr class="${r.buy > 0 ? "erp-below" : ""}">
    <td data-label="Код">${escapeHtml(r.code || "—")}</td>
    <td data-label="Материал">${escapeHtml(r.name || "")}</td>
    <td class="num" data-label="Нужно">${erpNum(r.need)}</td>
    <td class="num" data-label="Налично">${erpNum(r.have)}</td>
    <td class="num" data-label="За купуване"><b>${r.buy > 0 ? erpNum(r.buy) : "—"}</b></td>
    <td data-label="Мярка">${escapeHtml(r.unit || "")}</td></tr>`;
  const table = list => `<table class="report-table erp-table">
    <thead><tr><th>Код</th><th>Материал</th><th class="num">Нужно</th><th class="num">Налично</th><th class="num">За купуване</th><th>Мярка</th></tr></thead>
    <tbody>${list.map(rowHtml).join("") || `<tr><td colspan="6" class="report-empty">Няма.</td></tr>`}</tbody></table>`;

  const { wrap, close } = erpDialog(`
      <h3>🛒 Необходими материали за производството</h3>
      <p class="hint">Сумата на оставащия материал по всички пуснати заявки (по първата операция), минус наличното.
        Числата са на живо — щом купиш материал или нарежеш детайли, се обновяват.</p>
      ${buyRows.length ? `<h4 class="erp-warn">⚠ Трябва да се купи (${buyRows.length})</h4>${table(buyRows)}` : `<div class="erp-kg-total">✅ За пуснатото има достатъчно материал.</div>`}
      ${okRows.length ? `<h4 style="margin-top:14px">Достатъчно на склад (${okRows.length})</h4>${table(okRows)}` : ""}
      <div class="erp-dialog-actions">
        ${(typeof reportExportXls === "function" && rows.length) ? `<button class="btn btn-small" id="mn-xls">⤓ Excel</button>` : ""}
        <button class="btn btn-primary" id="mn-close">Затвори</button>
      </div>`);
  wrap.querySelector("#mn-close").addEventListener("click", close);
  const xls = wrap.querySelector("#mn-xls");
  if (xls) xls.addEventListener("click", () => {
    const headers = [{ label: "Код" }, { label: "Материал" }, { label: "Нужно", num: true }, { label: "Налично", num: true }, { label: "За купуване", num: true }, { label: "Мярка" }];
    const toRow = r => [r.code || "", r.name || "", erpNum(r.need), erpNum(r.have), r.buy > 0 ? erpNum(r.buy) : "", r.unit || ""];
    reportExportXls("neobhodimi-materiali", "Необходими материали за производството", [
      { title: "За купуване", headers, rows: buyRows.map(toRow) },
      { title: "Достатъчно на склад", headers, rows: okRows.map(toRow) },
    ]);
  });
}

// ⚡ Бърз приход — заприходява няколко материала наведнъж (една доставка) с общ
// доставчик/№. Записва движения „входящ" (+) в stock_movements.
function erpQuickIntake() {
  const lines = [];   // { id, code, name, unit, qty }
  const { wrap, close } = erpDialog(`
    <h3>⚡ Бърз приход на материали</h3>
    <p class="hint">Заприходи няколко материала наведнъж (цяла доставка). Търси, добави с бройка, запиши всички.</p>
    <label>Доставчик / № на доставка <input type="text" id="qi-ref" placeholder="напр. Метал ООД, № 1234" /></label>
    <label>Търси материал <input type="search" id="qi-search" placeholder="код или име…" autocomplete="off" /></label>
    <div id="qi-results" class="erp-lp-list"></div>
    <div id="qi-lines" style="margin-top:10px"></div>
    <div class="erp-dialog-actions">
      <button class="btn" id="qi-cancel">Затвори</button>
      <button class="btn btn-primary" id="qi-save">💾 Заприходи всички</button>
    </div>
    <p class="save-status" id="qi-status"></p>`);

  const results = wrap.querySelector("#qi-results");
  const linesBox = wrap.querySelector("#qi-lines");
  const searchEl = wrap.querySelector("#qi-search");

  const renderResults = (q) => {
    q = (q || "").toLowerCase().trim();
    let list = (ERP.materials || []).slice();
    if (q) list = list.filter(m => ((m.code || "") + " " + (m.name || "") + " " + (m.group_name || "")).toLowerCase().includes(q));
    list.sort((a, b) => (a.name || "").localeCompare(b.name || "", "bg"));
    results.innerHTML = list.slice(0, 40).map(m =>
      `<button type="button" class="erp-lp-item" data-id="${m.id}"><b>${escapeHtml(m.code || "")}</b> ${escapeHtml(m.name || "")} <span class="erp-muted">${escapeHtml(m.unit || "")}${m.group_name ? " · " + escapeHtml(m.group_name) : ""}</span></button>`
    ).join("") + (list.length > 40 ? `<p class="hint">Показани 40 от ${list.length}. Уточни търсенето.</p>` : "")
      || `<p class="report-empty">Няма съвпадения. Създай материала с „+ Нов материал".</p>`;
    results.querySelectorAll(".erp-lp-item").forEach(b => b.addEventListener("click", () => addLine(Number(b.dataset.id))));
  };

  const addLine = (id) => {
    const m = ERP.matById[id]; if (!m) return;
    // Цената по подразбиране = текущата средна цена (за удобство; смени я с реалната).
    if (!lines.some(l => l.id === id)) lines.push({ id, code: m.code || "", name: m.name || "", unit: m.unit || "", qty: "", price: (Number(m.avg_cost) > 0 ? String(m.avg_cost) : "") });
    searchEl.value = ""; renderResults(""); renderLines();
    const last = linesBox.querySelector('.qi-qty[data-i="' + (lines.length - 1) + '"]'); if (last) last.focus();
  };

  const renderLines = () => {
    linesBox.innerHTML = lines.length
      ? `<table class="report-table erp-table"><thead><tr><th>Код</th><th>Материал</th><th class="num">Приход</th><th>Мярка</th><th class="num">Цена/мярка (€)</th><th></th></tr></thead>
         <tbody>${lines.map((l, i) => `<tr>
           <td>${escapeHtml(l.code)}</td><td>${escapeHtml(l.name)}</td>
           <td class="num"><input type="number" class="qi-qty" data-i="${i}" step="any" min="0" value="${escapeAttr(String(l.qty))}" style="width:80px" /></td>
           <td>${escapeHtml(l.unit)}</td>
           <td class="num"><input type="number" class="qi-price" data-i="${i}" step="any" min="0" value="${escapeAttr(String(l.price))}" placeholder="0.00" style="width:90px" /></td>
           <td><button type="button" class="btn btn-small" data-rm="${i}">×</button></td></tr>`).join("")}</tbody></table>
         <p class="hint">Цената е за 1 мярка (напр. €/кг). При запис обновява средната цена на материала (претеглена спрямо наличното). Празна цена → не пипа цената.</p>`
      : `<p class="erp-muted">Още няма добавени материали — потърси и избери отгоре.</p>`;
    linesBox.querySelectorAll(".qi-qty").forEach(inp => inp.addEventListener("input", e => { lines[Number(e.target.dataset.i)].qty = e.target.value; }));
    linesBox.querySelectorAll(".qi-price").forEach(inp => inp.addEventListener("input", e => { lines[Number(e.target.dataset.i)].price = e.target.value; }));
    linesBox.querySelectorAll("[data-rm]").forEach(b => b.addEventListener("click", () => { lines.splice(Number(b.dataset.rm), 1); renderLines(); }));
  };

  searchEl.addEventListener("input", e => renderResults(e.target.value));
  renderResults(""); renderLines();
  wrap.querySelector("#qi-cancel").addEventListener("click", close);
  wrap.querySelector("#qi-save").addEventListener("click", async () => {
    const ref = wrap.querySelector("#qi-ref").value || null;
    const rows = lines.map(l => ({ id: l.id, q: erpToNum(l.qty) || 0, price: erpToNum(l.price) || 0 })).filter(l => l.q > 0);
    if (!rows.length) { wrap.querySelector("#qi-status").textContent = "Въведи поне един материал с бройка > 0."; return; }
    wrap.querySelector("#qi-status").textContent = "Записва…";
    const by = (typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.email) || null;

    // Свежи наличности и средни цени (за претеглената средна цена), с резервен вариант от кеша.
    const ids = rows.map(l => l.id);
    const stockById = {}, avgById = {};
    try {
      const [stk, mat] = await Promise.all([
        sb.from("v_material_stock").select("id,stock").in("id", ids),
        sb.from("materials").select("id,avg_cost").in("id", ids),
      ]);
      if (!stk.error) (stk.data || []).forEach(r => { stockById[r.id] = Number(r.stock) || 0; });
      if (!mat.error) (mat.data || []).forEach(r => { avgById[r.id] = Number(r.avg_cost) || 0; });
    } catch (e) {}
    ids.forEach(id => { const m = ERP.matById[id] || {}; if (stockById[id] == null) stockById[id] = Number(m.stock) || 0; if (avgById[id] == null) avgById[id] = Number(m.avg_cost) || 0; });

    const moves = [], avgUpdates = [];
    rows.forEach(l => {
      moves.push({ material_id: l.id, kind: "входящ", quantity: Math.abs(l.q), ref, note: null, created_by: by });
      if (l.price > 0) {
        const stock = stockById[l.id] || 0, avg = avgById[l.id] || 0;
        const base = Math.max(0, stock);   // отрицателна наличност не тежи в средната цена
        const newAvg = (base + l.q) > 0 ? (base * avg + l.q * l.price) / (base + l.q) : l.price;
        avgUpdates.push({ id: l.id, avg: newAvg });
      }
    });
    const { error } = await sb.from("stock_movements").insert(moves);
    if (error) { wrap.querySelector("#qi-status").textContent = "⚠ " + error.message; return; }
    for (const u of avgUpdates) {
      const { error: e2 } = await sb.from("materials").update({ avg_cost: u.avg }).eq("id", u.id);
      if (e2) { wrap.querySelector("#qi-status").textContent = "⚠ цена: " + e2.message; return; }
    }
    close();
    await erpReload();
    alert(`Заприходени ${rows.length} материала` + (ref ? ` (${ref})` : "") + "."
      + (avgUpdates.length ? `\nОбновени средни цени: ${avgUpdates.length}.` : ""));
  });
}
