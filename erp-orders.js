/* Данко Системс — Връзка Мостра/Поръчка ↔ ЕРП.
   - обвързване на поръчката с продукт от каталога;
   - „Вземи материалите от рецептата" (bom_requirements → раздел 5, с наличности);
   - „Пусни в производство" → задачи в „Цехове" по маршрутизацията (Операции → Цех);
   - проследяване на напредъка от цеховете обратно в поръчката.
   Ползва глобалните getCurrent/touch/renderMaterials (app.js), ERP/erpEnsureLoaded
   (erp.js), erpEffectiveRoute (erp-operations.js), erpDialog (erp-materials.js). */

// Мапва ЕРП материал към една от съществуващите категории в раздел 5.
function erpMatCategory(m) {
  const s = (((m && m.group_name) || "") + " " + ((m && m.name) || "")).toLowerCase();
  if (s.includes("ламарин")) return "Ламарини";
  if (s.includes("ral") || s.includes("цвят") || s.includes("боя")) return "Цвят по RAL";
  if (s.includes("болт") || s.includes("гайк") || s.includes("крепеж") || s.includes("винт") || s.includes("нит") || s.includes("шайб") || s.includes("резба")) return "Крепежи";
  if (s.includes("профил") || s.includes("винкел") || s.includes("тръб") || s.includes("шина") || s.includes("лента") || s.includes("квадрат") || s.includes("кръг") || s.includes("тел")) return "Профили";
  return "Други покупни";
}

/* ---------- Панел в поръчката ---------- */
function erpRenderOrderPanel(s) {
  const host = document.getElementById("erp-order-panel");
  if (!host) return;
  if (!s || s.type === "claim") { host.hidden = true; host.innerHTML = ""; return; }
  host.hidden = false;

  const linked = !!s.erpProductId;
  host.innerHTML = `
    <fieldset class="card erp-order-card">
      <legend>🏭 Производство (ЕРП)</legend>
      ${linked ? `
        <div class="erp-linked">
          <span>Свързан продукт: <b>${escapeHtml(s.erpProductCode || "")} ${escapeHtml(s.erpProductName || "")}</b></span>
          <button type="button" class="btn btn-small" id="erp-op-link">Смени</button>
        </div>
        <div class="erp-order-actions">
          <label class="erp-inline">Бройка
            <input type="number" id="erp-op-qty" min="1" step="any" value="${escapeAttr(String(s.erpQty || 1))}" style="width:90px" />
          </label>
          <button type="button" class="btn btn-small" id="erp-op-fill">↧ Вземи материалите от рецептата</button>
          <button type="button" class="btn btn-small" id="erp-op-test" title="Провери маршрута — дали рецептата ще върви правилно, преди да пуснеш">🧪 Тест рецепта</button>
          <button type="button" class="btn btn-small" id="erp-op-sim" title="Паралелна реалност — прекарва заявката през цеховете с текущите наличности и показва докъде стига и къде спира">🔬 Симулирай производството</button>
          ${(typeof produceAllowed !== "function" || produceAllowed()) ? `<button type="button" class="btn btn-small btn-primary" id="erp-op-produce">🏭 Пусни в производство</button>` : ""}
          ${s.production ? '<button type="button" class="btn btn-small" id="erp-op-livestatus" title="Жив статус — докъде е стигнало, къде е спряло и какво чака">📊 Статус на поръчката</button>' : ""}
          ${s.production ? '<button type="button" class="btn btn-small" id="erp-op-sale">🧾 Създай продажба</button>' : ""}
          ${s.production ? '<button type="button" class="btn btn-small btn-danger" id="erp-op-withdraw">⬅ Изтегли от производство</button>' : ""}
        </div>
        <div id="erp-op-status" class="erp-prod-status"></div>
      ` : `
        <p class="hint">Свържи поръчката с продукт от каталога, за да вземеш материалите от рецептата и да пуснеш задачи към цеховете.</p>
        <button type="button" class="btn btn-small btn-primary" id="erp-op-link">🔗 Свържи с ЕРП продукт</button>
      `}
    </fieldset>`;

  const linkBtn = host.querySelector("#erp-op-link");
  if (linkBtn) linkBtn.addEventListener("click", () => erpLinkProduct(s));
  const qtyEl = host.querySelector("#erp-op-qty");
  if (qtyEl) qtyEl.addEventListener("change", () => { s.erpQty = erpToNum(qtyEl.value) || 1; touch(s); });
  const fillBtn = host.querySelector("#erp-op-fill");
  if (fillBtn) fillBtn.addEventListener("click", () => erpFillMaterials(s));
  const testBtn = host.querySelector("#erp-op-test");
  if (testBtn) testBtn.addEventListener("click", () => {
    if (!s.erpProductId) { alert("Първо свържи продукт от ЕРП."); return; }
    if (typeof erpTestRecipe === "function") erpTestRecipe(s.erpProductId, s.erpQty || 1, true);
  });
  const simBtn = host.querySelector("#erp-op-sim");
  if (simBtn) simBtn.addEventListener("click", () => {
    if (!s.erpProductId) { alert("Първо свържи продукт от ЕРП."); return; }
    if (typeof erpSimulateProduction === "function")
      erpSimulateProduction([{ productId: s.erpProductId, qty: s.erpQty || 1 }], { title: (s.erpProductCode || "") + " " + (s.erpProductName || ""), stockTop: true });
  });
  const prodBtn = host.querySelector("#erp-op-produce");
  if (prodBtn) prodBtn.addEventListener("click", () => erpProduce(s));
  const statusBtn = host.querySelector("#erp-op-livestatus");
  if (statusBtn) statusBtn.addEventListener("click", () => {
    if (typeof erpOrderStatus === "function") erpOrderStatus(s.id, (s.erpProductCode || "") + " " + (s.erpProductName || ""), {
      productLines: [{ pid: s.erpProductId, qty: erpToNum(s.erpQty) || 1 }],
      stockCover: (s.production && s.production.stockCover) || [],
    });
  });
  const saleBtn = host.querySelector("#erp-op-sale");
  if (saleBtn) saleBtn.addEventListener("click", () => erpSaleFromProduction(s));
  const wBtn = host.querySelector("#erp-op-withdraw");
  if (wBtn) wBtn.addEventListener("click", () => erpWithdrawProduction(s));

  if (linked && s.production) erpShowProduction(s);
}

/* ---------- Избор на продукт ---------- */
async function erpLinkProduct(s) {
  try { await erpEnsureLoaded(); }
  catch (e) { alert("Не мога да заредя ЕРП данните. Пуснат ли е erp-setup.sql?\n" + (e.message || e)); return; }

  const { wrap, close } = erpDialog(`
    <h3>Свържи с ЕРП продукт</h3>
    <input type="search" id="erp-lp-q" placeholder="Търси код или име…" />
    <div id="erp-lp-list" class="erp-lp-list"></div>
    <div class="erp-dialog-actions"><button class="btn" id="erp-lp-cancel">Отказ</button></div>`);

  const listEl = wrap.querySelector("#erp-lp-list");
  const render = q => {
    q = (q || "").toLowerCase().trim();
    let list = ERP.products.slice();
    if (q) list = list.filter(p => ((p.code || "") + " " + (p.name || "")).toLowerCase().includes(q));
    list.sort((a, b) => (a.name || "").localeCompare(b.name || "", "bg"));
    const shown = list.slice(0, 80);
    listEl.innerHTML = shown.map(p =>
      `<button type="button" class="erp-lp-item" data-id="${p.id}"><b>${escapeHtml(p.code || "")}</b> ${escapeHtml(p.name || "")} <span class="erp-muted">${p.is_semifinished ? "полуфабрикат" : "артикул"}${p.needs_recipe ? " · чака рецепта" : ""}</span></button>`
    ).join("") + (list.length > 80 ? `<p class="hint">Показани първите 80 от ${list.length}. Уточни търсенето.</p>` : "")
      || `<p class="report-empty">Няма съвпадения.</p>`;
    listEl.querySelectorAll(".erp-lp-item").forEach(b =>
      b.addEventListener("click", () => {
        const p = ERP.prodById[Number(b.dataset.id)];
        s.erpProductId = p.id; s.erpProductCode = p.code; s.erpProductName = p.name;
        if (!s.erpQty) s.erpQty = 1;
        touch(s); close(); erpRenderOrderPanel(s);
      }));
  };
  render("");
  wrap.querySelector("#erp-lp-q").addEventListener("input", e => render(e.target.value));
  wrap.querySelector("#erp-lp-cancel").addEventListener("click", close);
}

/* ---------- Вземане на материалите от рецептата ---------- */
async function erpFillMaterials(s) {
  try { await erpEnsureLoaded(); }
  catch (e) { alert("Грешка при зареждане на ЕРП: " + (e.message || e)); return; }
  const qty = erpToNum(s.erpQty) || 1;
  const { data, error } = await sb.rpc("bom_requirements", { p_id: s.erpProductId, p_qty: qty });
  if (error) { alert("Грешка при разбивката: " + error.message); return; }
  if (!data || !data.length) { alert("Този продукт няма суровини в рецептата (или няма рецепта)."); return; }

  s.materials = (s.materials || []).filter(m => !m.fromErp);
  data.forEach(r => {
    const m = ERP.matById[r.material_id] || {};
    const stock = Number(m.stock) || 0;
    const required = Number(r.required) || 0;
    const shortage = Math.max(0, required - stock);
    const unit = r.unit || m.unit || "";
    s.materials.push({
      category: erpMatCategory(m),
      name: (m.code ? m.code + " · " : "") + (r.name || m.name || ""),
      qty: erpNum(required) + (unit ? " " + unit : ""),
      status: "not-ordered",
      note: `Склад: ${erpNum(stock)} ${unit}` + (shortage > 0 ? ` · недостиг ${erpNum(shortage)} ⚠` : " · достатъчно ✓"),
      fromErp: true, matId: r.material_id,
    });
  });
  touch(s);
  renderMaterials(s);
  erpRenderOrderPanel(s);
  const short = data.filter(r => (Number(r.required) || 0) > (Number((ERP.matById[r.material_id] || {}).stock) || 0)).length;
  alert(`Заредени ${data.length} материала от рецептата за ${erpNum(qty)} бр.` + (short ? `\n${short} от тях са с недостиг (виж раздел 5).` : ""));
}

/* ---------- Пускане в производство (последователно, паралелно по възли) ---------- */
// Обхожда рецептата и връща по ЕДНА верига за ВСЕКИ детайл/възел (продуктов
// възел със свои операции), + външните услуги. Всеки възел си върви
// последователно през своите операции, но различните възли се стартират
// наведнъж. Веригата на самия краен продукт е маркирана с isTop (финално
// сглобяване/опаковане — тя тръгва след като всички възли са готови).
function erpBuildChains(s) {
  const qty = erpToNum(s.erpQty) || 1;
  const chains = [], external = [];
  const route = op => (typeof erpEffectiveRoute === "function") ? erpEffectiveRoute(op) : { primary: op.workshop || "", alt: [] };
  (function walk(pid, mult, anc, depth) {
    const p = ERP.prodById[pid] || {};
    const steps = [];
    (ERP.linesByProduct[pid] || []).forEach(l => {
      if (l.operation_id) {
        const op = ERP.opById[l.operation_id] || {};
        const ws = (route(op).primary) || "";
        // Бройката за цеха = броят ДЕТАЙЛИ (mult). l.quantity (напр. 2 огъвки
        // на 1 детайл) е технологичен множител за цена/време, НЕ за бройки —
        // иначе абкантът вижда 20 бр. при 10 реални детайла.
        const perUnit = Number(l.quantity) || 1;
        if (!ws || ws === "Външна услуга") { external.push({ op: op.name || "", product: p.name || "" }); return; }
        steps.push({ product: p.name || "", code: p.code || "", operation: op.name || "", workshop: ws, qty: mult, opsPerUnit: perUnit });
      } else if (l.child_product_id && !anc.has(l.child_product_id)) {
        walk(l.child_product_id, mult * (Number(l.quantity) || 1), new Set([...anc, l.child_product_id]), depth + 1);
      }
    });
    if (steps.length) chains.push({ product: p.name || "", code: p.code || "", steps, isTop: depth === 0 });
  })(s.erpProductId, qty, new Set([s.erpProductId]), 0);
  return { chains, external };
}

// Съвместимост: плосък списък със задачи (ползва се от Работната карта за
// показване на целия маршрут). Групиран по възел (детайлите първо, финалът накрая).
function erpBuildTasks(s) {
  const { chains, external } = erpBuildChains(s);
  const tasks = [];
  chains.forEach(c => c.steps.forEach(step => tasks.push({
    client: s.clientName || "", product: step.product, code: step.code,
    operation: step.operation, workshop: step.workshop, qty: step.qty, opsPerUnit: step.opsPerUnit || 1, produced: 0,
    due: s.deadline || "", thickness: "", files: [], logs: [],
    source: { kind: "order", sampleId: s.id, sampleType: s.type || "order" },
  })));
  return { tasks, external };
}

// Създава task-обект за конкретна стъпка от верига.
function erpSeqTask(step, i, meta) {
  const src = {
    kind: meta.kind || "order", sampleId: meta.sampleId, sampleType: meta.sampleType || "order",
    seq: true, group: meta.group, chainId: meta.chainId, step: i, total: meta.steps.length, steps: meta.steps,
    role: meta.role || "part",
  };
  if (meta.finalChainId) { src.finalChainId = meta.finalChainId; src.finalSteps = meta.finalSteps; }
  return {
    client: meta.clientName || "", product: step.product || "", code: step.code || "",
    operation: step.operation || "", workshop: step.workshop || "",
    qty: step.qty, opsPerUnit: step.opsPerUnit || 1, produced: 0, due: meta.deadline || "", thickness: "", files: [], logs: [],
    source: src,
  };
}

// Планира пускането на един продукт: първите задачи (по една за всеки възел),
// общ брой стъпки, и дали има изчакващо финално сглобяване.
function erpPlanProduction(productId, qty, meta) {
  const { chains, external } = erpBuildChains({ erpProductId: productId, erpQty: qty });
  const partChains = chains.filter(c => !c.isTop);
  const finalChain = chains.find(c => c.isTop) || null;
  // Ако има възли — стартираме тях, а финалът чака. Ако няма възли (прост
  // продукт от един детайл) — стартираме директно веригата на продукта.
  const launch = partChains.length ? partChains : (finalChain ? [finalChain] : []);
  const gatedFinal = (partChains.length && finalChain) ? finalChain : null;
  const totalSteps = chains.reduce((n, c) => n + c.steps.length, 0);
  const finalChainId = gatedFinal ? (meta.group + ":final") : null;
  const firstTasks = launch.map((c, ci) => erpSeqTask(c.steps[0], 0, {
    clientName: meta.clientName || "", deadline: meta.deadline || "", kind: meta.kind, sampleId: meta.sampleId,
    sampleType: meta.sampleType, group: meta.group, chainId: meta.group + ":" + ci, steps: c.steps,
    role: "part", finalChainId, finalSteps: gatedFinal ? gatedFinal.steps : null,
  }));
  return { firstTasks, totalSteps, chainCount: launch.length, external, hasFinal: !!gatedFinal };
}

// Ако задачата е част от последователна верига и е готова — пуска следващата
// операция на СЪЩИЯ възел; а ако възелът приключи — проверява дали всички възли
// са готови, за да пусне финалното сглобяване. Ползва се от tasks.js.
async function erpAdvanceSeq(t) {
  const src = t && t.source;
  if (!src || !src.seq) return;
  const steps = src.steps || [];
  const qty = Number(t.qty) || 0, prod = Number(t.produced) || 0;
  if (!(qty > 0 && prod >= qty)) return;             // още не е готова
  const next = (Number(src.step) || 0) + 1;

  // 1) Следваща операция на същия възел.
  if (next < steps.length) {
    if (src.advanced) return;
    src.advanced = true;
    if (typeof tSaveTask === "function") await tSaveTask(t);
    try {
      const { data } = await sb.from("tasks").select("data").eq("data->source->>sampleId", String(src.sampleId));
      const exists = (data || []).some(r => {
        const s2 = r.data && r.data.source;
        return s2 && String(s2.chainId) === String(src.chainId) && (Number(s2.step) || 0) === next;
      });
      if (exists) return;
    } catch (e) { /* по-добре дубъл, отколкото спряна верига */ }
    const nt = erpSeqTask(steps[next], next, {
      clientName: t.client || "", deadline: t.due || "", kind: src.kind, sampleId: src.sampleId,
      sampleType: src.sampleType, group: src.group, chainId: src.chainId, steps,
      role: src.role, finalChainId: src.finalChainId, finalSteps: src.finalSteps,
    });
    const { error } = await sb.from("tasks").insert({ data: nt });
    if (error) console.error("seq advance", error);
    return;
  }

  // 2) Възелът приключи. Ако има изчакващо финално сглобяване — проверяваме
  //    дали ВСИЧКИ възли (от същата група) са готови и го пускаме.
  if (src.role === "part" && src.finalChainId && (src.finalSteps || []).length) {
    await erpMaybeStartFinal(t, src);
  }
}

// Пуска финалната верига (сглобяване/опаковане на целия продукт), когато всички
// възли от групата са завършили.
async function erpMaybeStartFinal(t, src) {
  let rows = [];
  try {
    const { data } = await sb.from("tasks").select("data,done").eq("data->source->>sampleId", String(src.sampleId));
    rows = data || [];
  } catch (e) { return; }
  // Вече пуснат ли е финалът?
  if (rows.some(r => { const s = r.data && r.data.source; return s && String(s.chainId) === String(src.finalChainId); })) return;
  // Всички възли от групата готови ли са? (последната стъпка на всяка верига е отчетена)
  const parts = {};
  rows.forEach(r => {
    const s = r.data && r.data.source;
    if (!s || s.role !== "part" || String(s.group) !== String(src.group)) return;
    const g = parts[s.chainId] || (parts[s.chainId] = { done: false });
    const stepN = Number(s.step) || 0, len = (s.steps || []).length;
    if (stepN === len - 1) g.done = !!r.done;
  });
  const ids = Object.keys(parts);
  if (!ids.length || !ids.every(id => parts[id].done)) return;
  const nt = erpSeqTask(src.finalSteps[0], 0, {
    clientName: t.client || "", deadline: t.due || "", kind: src.kind, sampleId: src.sampleId,
    sampleType: src.sampleType, group: src.group, chainId: src.finalChainId, steps: src.finalSteps, role: "final",
  });
  const { error } = await sb.from("tasks").insert({ data: nt });
  if (error) console.error("seq final", error);
}

/* ---------- 🎨 АВТО-ОТЧИТАНЕ ----------
   Цех Бояджийно не се отчита (по думите на Данко, 29.07.2026) — изделията
   „потъват" там и всичко се бута ръчно. Освен него (29.08.2026, по решение
   на Данко) АВТОМАТИЧНО се отчитат и леките финални операции, които никой
   реално не отчита: всички „Зачистване …" (барабан/лента/шлайф/ръчно),
   „Опаковане/Опаковка" и „Шлайф…" — по ПРЕФИКС на името на операцията
   (нарочно не „лента"/„ръчно" самостоятелно — иначе се хващат „Рязане
   лентоотрезна" и „Заваряване ръчно"). Щом предната операция даде детайли,
   стъпката се отчита сама (запис „авто-боя"/„авто-отчет") и потокът
   продължава. Складовите последствия са същите като при ръчен отчет.
   ИЗКЛЮЧВАНЕ без деплой: боята — app_config id="paint_auto" {"on": false};
   останалите операции — id="auto_report" {"on": false}. */
const PAINT_AUTO_WS = "Бояджийно";
const AUTO_REPORT_OPS = ["зачистване", "опаков", "шлайф"];
function erpAutoReportOp(op) {
  const s = String(op || "").toLowerCase().trim();
  return AUTO_REPORT_OPS.some(p => s.startsWith(p));
}
let erpPaintAutoOn = null;
async function erpPaintAutoEnabled() {
  if (erpPaintAutoOn != null) return erpPaintAutoOn;
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "paint_auto").maybeSingle();
    erpPaintAutoOn = !(data && data.data && data.data.on === false);
  } catch (e) { erpPaintAutoOn = true; }
  return erpPaintAutoOn;
}
let erpAutoRepOn = null;
async function erpAutoReportEnabled() {
  if (erpAutoRepOn != null) return erpAutoRepOn;
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "auto_report").maybeSingle();
    erpAutoRepOn = !(data && data.data && data.data.on === false);
  } catch (e) { erpAutoRepOn = true; }
  return erpAutoRepOn;
}
async function erpAutoPaintSweep(doPaint, doOps) {
  const list = (typeof TASKS !== "undefined" && TASKS) || [];
  const map = erpSeriesProduced(list);
  let done = 0;
  for (const t of list) {
    if (t.closed) continue;   // закрит (🗄) ред — не се отчита автоматично
    const isPaint = (t.workshop || "") === PAINT_AUTO_WS;
    const isOp = !isPaint && erpAutoReportOp(t.operation);
    if (!((isPaint && doPaint) || (isOp && doOps))) continue;
    const src = t.source || {};
    const qty = Number(t.qty) || 0, prod = Number(t.produced) || 0;
    let add = 0;
    if (src.seq) add = Math.max(0, qty - prod);                    // верига: стъпката е пусната → готова
    else if (src.flow) add = erpFlowAvailable(t, map);             // поток: колкото е дала предната операция
    else continue;                                                 // ръчните задачи не се пипат
    if (add <= 0) continue;
    t.produced = prod + add;
    t.logs = t.logs || [];
    const entry = {
      date: new Date().toISOString().slice(0, 10),
      worker: isPaint ? "авто-боя" : "авто-отчет",
      qty: add,
      notes: isPaint ? "автоматично (Бояджийно не се отчита)" : "автоматично (операцията се отчита сама)",
    };
    if (typeof prodLogId === "function") entry.lid = prodLogId();
    t.logs.push(entry);
    await tSaveTask(t);
    try { if (typeof prodLogWrite === "function") await prodLogWrite(t, entry); } catch (e) {}
    try { await erpAdvanceSeq(t); } catch (e) {}
    try { await erpFlowStockIn(t); } catch (e) {}
    try { await erpFlowConsume(t); } catch (e) {}
    try { await erpFlowMaterialConsume(t); } catch (e) {}
    if (src.flow && src.seriesKey && map[src.seriesKey]) map[src.seriesKey].produced += add;   // храни следващите гейтове
    done++;
  }
  return done;
}
async function erpAutoPaint() {
  const doPaint = await erpPaintAutoEnabled();
  const doOps = await erpAutoReportEnabled();
  if (!doPaint && !doOps) return 0;
  let total = 0;
  // Няколко прохода: advanceSeq може да пусне НОВА авто-стъпка,
  // която следващият проход веднага да отчете.
  for (let i = 0; i < 4; i++) {
    let c = 0;
    try { c = await erpAutoPaintSweep(doPaint, doOps); } catch (e) { console.warn("авто-отчет", e); break; }
    total += c;
    if (!c) break;
    try { if (typeof tLoadTasks === "function") await tLoadTasks(); } catch (e) { break; }
  }
  return total;
}

/* ---------- 🔧 Пускане на заседнали вериги ----------
   Отчети от масите/роботите ПРЕДИ поправката (версия 524) завършваха
   стъпката, но не пускаха следващата операция — веригата „засядаше".
   Този инструмент (бутон в Цехове, само за админи) намира всички такива:
   последна налична стъпка ГОТОВА (произведено ≥ количество), а следващата
   задача ЛИПСВА → чисти флага и я пуска през erpAdvanceSeq (с неговата
   дубъл-проверка). Проверява и финалните сглобявания. Идемпотентен —
   може да се пуска колкото пъти трябва. */
async function erpFixStuckChains() {
  if (!confirm("Да потърся ли заседнали вериги (готова стъпка без пусната следваща операция) и да ги пусна?")) return;
  let rows = [];
  try {
    const { data, error } = await erpSelectAll("tasks", "id,data,done");
    if (error) throw error;
    rows = (data || []).filter(r => r.data && r.data.source && r.data.source.seq);
  } catch (e) { alert("Грешка при четене на задачите: " + (e.message || e)); return; }
  const byChain = {};
  rows.forEach(r => {
    const s = r.data.source;
    const k = String(s.sampleId) + "|" + String(s.chainId);
    (byChain[k] = byChain[k] || []).push(r);
  });
  let launched = 0, finals = 0, scanned = 0;
  const names = [];
  for (const k of Object.keys(byChain)) {
    const chain = byChain[k].sort((a, b) => (Number(a.data.source.step) || 0) - (Number(b.data.source.step) || 0));
    const lastRow = chain[chain.length - 1];
    const t = { ...lastRow.data, id: lastRow.id };
    const qty = Number(t.qty) || 0, prod = Number(t.produced) || 0;
    if (!(qty > 0 && prod >= qty)) continue;   // последната налична стъпка не е готова — не е заседнала
    const src = t.source; const steps = src.steps || [];
    const nextStep = (Number(src.step) || 0) + 1;
    scanned++;
    if (nextStep < steps.length) {
      if (chain.some(r => (Number(r.data.source.step) || 0) === nextStep)) continue;   // следващата си я има
      delete src.advanced;   // флагът е вдигнат, но задачата липсва → пусни наново
      try {
        await erpAdvanceSeq(t);
        launched++;
        names.push(`${t.code || t.product || "?"} → ${(steps[nextStep] || {}).operation || "следваща"} (${(steps[nextStep] || {}).workshop || "?"})`);
      } catch (e) { console.warn("fix chain", e); }
    } else if (src.role === "part" && src.finalChainId && (src.finalSteps || []).length) {
      const before = rows.some(r => String(r.data.source.chainId) === String(src.finalChainId));
      if (before) continue;
      try { await erpAdvanceSeq(t); finals++; } catch (e) { console.warn("fix final", e); }
    }
  }
  try { if (typeof tLoadTasks === "function") { await tLoadTasks(); if (typeof renderTasks === "function") renderTasks(); } } catch (e) {}
  // Авто-боята веднага поема новопуснатите Бояджийно стъпки и бута нататък.
  let painted = 0;
  try { painted = await erpAutoPaint(); if (painted && typeof renderTasks === "function") renderTasks(); } catch (e) {}
  alert(`🔧 Проверени готови вериги: ${scanned}.\nПуснати следващи операции: ${launched}${names.length ? "\n• " + names.slice(0, 12).join("\n• ") + (names.length > 12 ? `\n…и още ${names.length - 12}` : "") : ""}\nПроверени финални сглобявания: ${finals}.${painted ? `\n🎨 Авто-отчетени в Бояджийно: ${painted}.` : ""}\n\n${launched || finals || painted ? "Новите задачи са в цеховете си." : "Няма заседнали вериги — всичко е пуснато."}`);
}

/* ---------- Поточно производство (стандарт за всички продукти) ----------
   Всеки детайл минава през своите операции ПОТОЧНО: колкото са отчетени като
   произведени на една операция, толкова стават налични за следващата. Всички
   операции се създават наведнъж (задачи в цеховете), а поточното изчакване е
   ограничение при отчитането (виж erpFlowAvailable в tasks.js).
   Еднакви детайли (по код) от няколко поръчки се обединяват в ЕДНА СЕРИЯ с общо
   количество; финалното сглобяване (isTop) чака всички възли да са готови. */
// opts (по избор): { stock: {product_id: наличен_брой} (мутира се при приспадане),
//   consumed: {product_id: взети_от_склад} (изход) } — за нетна потребност: ако
//   даден детайл го има на склад, не се произвежда (и децата му също не се правят).
// Ключ за ръчно прехвърляне: „<код на детайл>¦<операция>" (код, иначе име).
function erpDetailRouteKey(code, product, operation) {
  return String(code || product || "") + "¦" + String(operation || "");
}
// Сглобяваща операция (там се консумират частите): заваряване, занитване,
// сглобяване, монтаж, залепване… На нея се изчакват частите, НЕ на рязането.
function erpIsAssemblyOp(name) {
  const s = (name || "").toLowerCase();
  return /заваряв|занитв|нитов|сглоб|монтаж|залеп|скрепя|болтов|асембл/.test(s);
}
// Записва/маха постоянно прехвърляне на операция на детайл към цех (app_config).
async function erpSaveDetailRoute(detailKey, workshop) {
  let byKey = {};
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "erp_detail_routing").maybeSingle();
    byKey = (data && data.data && data.data.byKey) || {};
  } catch (e) {}
  if (workshop) byKey[detailKey] = workshop; else delete byKey[detailKey];
  const { error } = await sb.from("app_config").upsert({ id: "erp_detail_routing", data: { byKey }, updated_at: new Date().toISOString() });
  if (!error && typeof ERP !== "undefined") ERP.detailRouting = byKey;
  return error;
}

// Пряко вложените части на един възел, които СЕ ЗАПРИХОЖДАТ в Склад детайли
// (имат собствена операция) — с бройка за 1 бр. родител. Прозрачните възли
// (без своя операция) се „пробиват" до реалните детайли под тях. Ползва се при
// сглобяване, за да се изпишат вложените части от Склад детайли.
function erpDirectStockComponents(pid, anc) {
  anc = anc || new Set([pid]);
  const out = [];
  (ERP.linesByProduct[pid] || []).forEach(l => {
    if (!l.child_product_id || anc.has(l.child_product_id)) return;
    const per = Number(l.quantity) || 1;
    const childHasOp = (ERP.linesByProduct[l.child_product_id] || []).some(x => x.operation_id);
    if (childHasOp) {
      out.push({ pid: l.child_product_id, per });
    } else {
      erpDirectStockComponents(l.child_product_id, new Set([...anc, l.child_product_id]))
        .forEach(g => out.push({ pid: g.pid, per: (Number(g.per) || 0) * per }));
    }
  });
  const byPid = {};
  out.forEach(g => { byPid[g.pid] = (byPid[g.pid] || 0) + (Number(g.per) || 0); });
  return Object.keys(byPid).map(k => ({ pid: Number(k), per: byPid[k] }));
}

/* ---------- „Опаковка" — сглобяване на готов артикул от налични части ----------
   Изделие без собствена операция (напр. липсва „Опаковане" в рецептата) никога
   не се събира от производството: частите му влизат в Склад детайли, а самият
   артикул — не. Тук го сглобяваме без цех: изписваме директните складируеми
   части по рецептата (през прозрачните възли) и заприходяваме готовия. Ако
   част не достига, първо опитваме да сглобим НЕЯ от нейните части (рекурсивно,
   до 5 нива). Никога не изписваме повече от наличното — сглобява се толкова,
   колкото частите стигат. ref „сглоб:…" не се трие от „Нулирай тестови
   движения" (реална складова трансформация, като нит-сглоб).
   Връща { made, missing:[{pid,code,name,short}], error? }. */
// opts (по избор, ползва го ПРОДАЖБАТА): { freeOnly:true, exceptOrderId } —
// сглобява САМО от свободни части: наличност минус резервираното от активните
// заявки (кръстосаното нетване). Така продажба на един артикул не „изяжда"
// части, запазени за друга заявка. Резервацията на собствената заявка на
// продажбата (exceptOrderId) си е нейна и не се брои срещу нея.
// Ръчното сглобяване (Склад детайли) остава без opts — съзнателно действие.
async function erpAssembleFromParts(pid, qty, refLbl, _depth, opts) {
  qty = Math.floor(Number(qty) || 0);
  const out = { made: 0, missing: [] };
  if (!(qty > 0)) return out;
  const depth = _depth || 0;
  if (opts && opts.freeOnly && !opts.reserved) {
    const reserved = {};
    try {
      const { data } = await sb.from("app_config").select("data").eq("id", "flow_netting").maybeSingle();
      const byOrder = (data && data.data && data.data.byOrder) || {};
      Object.keys(byOrder).forEach(oid => {
        if (opts.exceptOrderId != null && String(oid) === String(opts.exceptOrderId)) return;
        Object.keys(byOrder[oid] || {}).forEach(p => { reserved[p] = (Number(reserved[p]) || 0) + (Number(byOrder[oid][p]) || 0); });
      });
    } catch (e) {}
    opts = { ...opts, reserved };
  }
  let comps = erpDirectStockComponents(pid);
  // АКСЕСОАРИТЕ (спирачки, пружини, уши…) не се влагат при опаковката — те се
  // изписват при осчетоводяването на продажбата (erp-sales.js), иначе излизат
  // двойно. Опаковката сглобява само конструктивните части (половините).
  if (typeof NIT_ACCESSORY_CODES !== "undefined" && ERP.prodById)
    comps = comps.filter(c => { const p = ERP.prodById[c.pid]; return !(p && NIT_ACCESSORY_CODES.has(String(p.code || "").trim())); });
  if (!comps.length) return out;   // няма части по рецепта — няма какво да сглобим
  const stock = {};
  try {
    const { data, error } = await sb.from("v_product_stock").select("id,stock").in("id", comps.map(c => c.pid));
    if (error) { out.error = error.message; return out; }
    (data || []).forEach(r => { stock[r.id] = Number(r.stock) || 0; });
  } catch (e) { out.error = String(e && e.message || e); return out; }
  // Режим „само свободни": резервираното за другите заявки не се пипа.
  if (opts && opts.reserved) comps.forEach(c => {
    const rsv = Number(opts.reserved[c.pid]) || 0;
    if (rsv > 0) stock[c.pid] = Math.max(0, (Number(stock[c.pid]) || 0) - rsv);
  });
  // Недостигащи части: първо опитваме да ги сглобим от техните части.
  if (depth < 5) {
    for (const c of comps) {
      const needQ = Math.ceil((Number(c.per) || 0) * qty);
      const have = Math.max(0, stock[c.pid] || 0);
      if (have < needQ) {
        const sub = await erpAssembleFromParts(c.pid, needQ - have, refLbl, depth + 1, opts);
        if (sub.made > 0) stock[c.pid] = have + sub.made;
      }
    }
  }
  let can = qty;
  comps.forEach(c => {
    const per = Number(c.per) || 0;
    if (per <= 0) return;
    can = Math.min(can, Math.floor(Math.max(0, stock[c.pid] || 0) / per));
  });
  if (can > 0) {
    const p = (ERP.prodById && ERP.prodById[pid]) || {};
    const nm = ((p.code ? p.code + " " : "") + (p.name || "")).trim() || String(pid);
    const rows = comps
      .map(c => ({ product_id: Number(c.pid), kind: "изписване", quantity: -((Number(c.per) || 0) * can), ref: refLbl || "сглоб:", note: "Вложен в " + nm + " (опаковка)" }))
      .filter(r => r.quantity < 0);
    rows.push({ product_id: Number(pid), kind: "заприходяване", quantity: can, ref: refLbl || "сглоб:", note: "Опаковка — сглобен от налични части" });
    const { error } = await sb.from("product_movements").insert(rows);
    if (error) { out.error = error.message; return out; }
    out.made = can;
    // Опресняваме кеша, за да са верни следващите проверки без презареждане.
    if (ERP.prodById) {
      if (ERP.prodById[pid]) ERP.prodById[pid].stock = (Number(ERP.prodById[pid].stock) || 0) + can;
      comps.forEach(c => { const cp = ERP.prodById[c.pid]; if (cp) cp.stock = (Number(cp.stock) || 0) - (Number(c.per) || 0) * can; });
    }
  }
  if (can < qty) {
    comps.forEach(c => {
      const per = Number(c.per) || 0;
      if (per <= 0) return;
      const have0 = Math.max(0, stock[c.pid] || 0);
      if (Math.floor(have0 / per) < qty) {
        const cp = (ERP.prodById && ERP.prodById[c.pid]) || {};
        out.missing.push({ pid: c.pid, code: cp.code || "", name: cp.name || "", short: Math.max(0, per * qty - have0) });
      }
    });
  }
  return out;
}

function erpFlowSteps(s, opts) {
  const qty = erpToNum(s.erpQty) || 1;
  const steps = [], external = [], missing = [], materials = {};   // materials: material_id -> нужно к-во
  const stock = (opts && opts.stock) || null;
  const consumed = (opts && opts.consumed) || null;
  const route = op => (typeof erpEffectiveRoute === "function") ? erpEffectiveRoute(op) : { primary: op.workshop || "", alt: [] };
  // Суфикс на ключовете (за да не се смесва „производство за склад" с поръчковите серии).
  const sfx = (opts && opts.keySuffix) || "";
  const toStockTop = !!(opts && opts.toStockTop);   // готовият връх влиза в Склад детайли
  // Дали да НЕ нетваме върха срещу склада. Само при „производство ЗА склад"
  // (натрупваме нарочно). За ПОРЪЧКА върхът СЕ нетва — ако имаме готова/импортирана
  // наличност, тя се използва, вместо да произвеждаме наново.
  const noNetTop = !!(opts && opts.noNetTop);
  const nodes = [];      // { key, product, code, ops:[{operation,workshop,qty}], isTop }
  const nodeGate = {};   // node.key -> [seriesKey на директните части] — първата операция ги чака
  // walk връща { hasOps, make, outKeys, covered }: outKeys = ключовете, чието
  // завършване означава „този подрод е готов за родителя" (за ЙЕРАРХИЧНО гейтване
  // — всеки възел чака своите директни части, не само финалът).
  // covered = „прозрачен" възел (комплект/група без собствени операции), който
  // ИМА вложени детайли и нито един от тях не липсва — всеки е или с операции,
  // или изцяло от склада, или сам е покрит комплект. Такъв възел НЕ е липсващ
  // детайл: частите му са налични и сглобяването на родителя може да тръгне.
  (function walk(pid, mult, anc, depth) {
    // Нетна потребност: колко от този детайл има на склад -> толкова не се прави.
    // Върхът (depth 0) НЕ се нетва само при „производство ЗА склад" (noNetTop).
    // При ПОРЪЧКА върхът се нетва като всичко друго — използваме готовата наличност.
    let make = mult;
    let usedStock = 0;                       // колко от този детайл идват от готова наличност
    if (stock && !(depth === 0 && noNetTop)) {
      const have = Math.max(0, Number(stock[pid]) || 0);
      const use = Math.min(have, mult);
      if (use > 0) {
        stock[pid] = have - use;
        if (consumed) consumed[pid] = (consumed[pid] || 0) + use;
        make = mult - use;
        usedStock = use;
      }
    }
    if (make <= 0) return { hasOps: false, make: 0, outKeys: [] };   // целият детайл е от склада
    const p = ERP.prodById[pid] || {};
    const key = (p.code || p.name || String(pid));
    const ops = [];
    let childHasOps = false;
    let childCount = 0, childMissing = false;   // за „покрит комплект" (covered)
    const childOutKeys = [];   // изходите на директните деца (родителят ги чака)
    const nodeMats = {};       // material_id -> бройка за 1 бр. от този детайл (per)
    (ERP.linesByProduct[pid] || []).forEach(l => {
      if (l.operation_id) {
        const op = ERP.opById[l.operation_id] || {};
        let ws = (route(op).primary) || "";
        // Ръчно прехвърляне по детайл+операция (постоянно) — има превес над всичко.
        let dovr = (ERP.detailRouting || {})[erpDetailRouteKey(p.code, p.name, op.name)];
        // Железните правила (erp-operations.js) бият и ръчното прехвърляне по детайл.
        if (dovr && typeof erpHardRoute === "function" && erpHardRoute(op.name)) dovr = "";
        if (dovr) ws = dovr;
        // Бройка за цеха = брой ДЕТАЙЛИ (make); l.quantity (2 огъвки/брой) е
        // само технологичен множител (цена/време), не умножава детайлите.
        const perUnit = Number(l.quantity) || 1;
        if (!ws || ws === "Външна услуга") { external.push({ op: op.name || "", product: p.name || "" }); return; }
        ops.push({ operation: op.name || "", workshop: ws, qty: make, opsPerUnit: perUnit });
      } else if (l.material_id) {
        // Смяна на материал САМО за тази поръчка (напр. Щрипс → Шина): рецептата
        // не се пипа, но изписването тегли заместителя от склада.
        const mid = (opts && opts.matSubs && opts.matSubs[l.material_id]) ? Number(opts.matSubs[l.material_id]) : l.material_id;
        const per = Number(l.quantity) || 1;
        materials[mid] = (materials[mid] || 0) + make * per;
        nodeMats[mid] = (nodeMats[mid] || 0) + per;   // за 1 бр. детайл
      } else if (l.child_product_id && !anc.has(l.child_product_id)) {
        const need = make * (Number(l.quantity) || 1);
        const res = walk(l.child_product_id, need, new Set([...anc, l.child_product_id]), depth + 1);
        childCount++;
        if (res.hasOps) childHasOps = true;
        else if (res.make > 0 && !res.covered) {
          // Дете-детайл без нито една операция в целия си подрод и не е на склад:
          // не може да се произведе (липсва рецепта) — записваме го като липсващ.
          // НЕ важи за покрит комплект (res.covered): той няма свои операции, но
          // всичките му части са налични — нищо не липсва.
          const cp = ERP.prodById[l.child_product_id] || {};
          missing.push({ code: cp.code || "", name: cp.name || "", qty: res.make });
          childMissing = true;
        }
        // outKeys носят и НУЖНОТО количество за ТОЗИ възел (не сумата на серията),
        // за да не чака заваряването споделен детайл да се произведе за други изделия.
        (res.outKeys || []).forEach(o => childOutKeys.push(o));
      }
    });
    if (ops.length) {
      const mats = Object.keys(nodeMats).map(mid => ({ mid: Number(mid), per: nodeMats[mid] }));
      nodes.push({ pid, key, product: p.name || "", code: p.code || "", ops, isTop: depth === 0, mats, make });
      // Първата операция на този възел чака директните му части (с нужните бройки).
      // Носим и „stock" = колко от частта идват от готова наличност — за да може
      // сглобяването да тръгне веднага за наличните, без да чака рязането им.
      if (childOutKeys.length) {
        const byKey = {}, byStock = {};
        childOutKeys.forEach(o => {
          byKey[o.key] = (byKey[o.key] || 0) + (Number(o.need) || 0);
          byStock[o.key] = (byStock[o.key] || 0) + (Number(o.stock) || 0);
        });
        // per = части за 1 възел (КОНСТАНТА, не зависи от количеството) = (нужно+
        // от склад) / брой възли. Пази съотношението при обединяване на серии от
        // няколко заявки, където количеството расте, а нуждата се преизчислява.
        nodeGate[key] = Object.keys(byKey).map(k => {
          const need = byKey[k], stk = byStock[k] || 0;
          return { key: k, need, stock: stk, per: make > 0 ? (need + stk) / make : (need + stk) };
        });
      }
      // Изходът на този възел за родителя = последната му операция; нужното = make,
      // а stock = колко от този възел са от готова наличност.
      return { hasOps: true, make, outKeys: [{ key: key + "¦" + ops[ops.length - 1].operation + sfx, need: make, stock: usedStock }] };
    }
    // Възел без свои операции: изходите му са изходите на децата (pass-through).
    // covered: има вложени детайли и никой не липсва. Продукт без нито един
    // вложен детайл (без рецепта) си остава липсващ.
    return { hasOps: childHasOps, make, outKeys: childOutKeys, covered: childCount > 0 && !childMissing };
  })(s.erpProductId, qty, new Set([s.erpProductId]), 0);

  // Ако има липсващи детайли (без рецепта и не на склад) — НЕ пускаме финалното
  // сглобяване (не може да се сглоби без частите). Детайлите с рецепта пак
  // тръгват по цеховете, а сглобяването чака да се уредят липсващите.
  const blockFinal = missing.length > 0;

  nodes.forEach(n => {
    if (n.isTop && blockFinal) return;   // не създаваме сглобяването при липсващи детайли
    const lastIdx = n.ops.length - 1;
    const gate = nodeGate[n.key];   // директните части на този възел (ако има)
    // Частите се изчакват на СГЛОБЯВАЩАТА операция (заваряване/занитване…), а не
    // на първата (рязане/огъване текат свободно и паралелно с частите). Ако няма
    // явна сглобяваща операция — на последната.
    let gateIdx = -1;
    if (gate && gate.length) {
      gateIdx = n.ops.findIndex(o => erpIsAssemblyOp(o.operation));
      if (gateIdx < 0) gateIdx = lastIdx;
    }
    // Вложените части, които се ЗАПРИХОЖДАТ в склада (включително изцяло от склад,
    // затова е от рецептата, не от gate) — изписват се от Склад детайли на
    // сглобяващата операция (или на последната, ако няма явна сглобяваща).
    const stockComps = erpDirectStockComponents(n.pid);
    let consumeIdx = -1;
    if (stockComps.length) {
      consumeIdx = n.ops.findIndex(o => erpIsAssemblyOp(o.operation));
      if (consumeIdx < 0) consumeIdx = lastIdx;
    }
    n.ops.forEach((op, i) => {
      steps.push({
        product: n.product, code: n.code, operation: op.operation, workshop: op.workshop, qty: op.qty,
        opsPerUnit: op.opsPerUnit || 1,
        seriesKey: n.key + "¦" + op.operation + sfx,
        prevKey: i > 0 ? (n.key + "¦" + n.ops[i - 1].operation + sfx) : null,
        gate: (i === gateIdx && gate && gate.length) ? gate.slice() : null,
        consumes: (i === consumeIdx && stockComps.length) ? stockComps.slice() : null,
        materials: (i === 0 && n.mats && n.mats.length) ? n.mats.slice() : null,   // материалът се влага на първата операция (рязане)
        step: i, role: n.isTop ? "final" : "part", make: n.make,
        pid: n.pid, last: i === lastIdx, toStock: n.isTop && toStockTop,
      });
    });
  });
  return { steps, external, missing, materials };
}

// Прилага поточно производство за поръчка (една или няколко продуктови линии):
// групира операциите в серии между ВСИЧКИ поръчки. Идемпотентно — първо маха
// приноса на тази поръчка от съществуващите серии, после го добавя наново.
// productLines: [{ productId, qty }]; meta: { clientName, deadline, sampleId, sampleType, orderNo }
async function erpFlowApply(meta, productLines) {
  const sid = String(meta.sampleId);
  const ref = "order:" + sid;
  const toStock = !!meta.toStock;                 // производство ЗА СКЛАД (без заявка)
  const sfx = toStock ? ("¦склад:" + sid) : "";
  // ФУНДАМЕНТАЛНО ПРАВИЛО (29.08.2026, по решение на Данко): задачите се
  // сливат САМО в рамките на ЕДНА заявка. Еднакви детайли от няколко механизма
  // на същата заявка стават един ред за оператора, но две заявки НИКОГА не
  // делят серия — дори за идентични детайли. Всеки ключ на серия носи номера
  // на заявката (¦зая:), както досега правеха само цеховете „без сливане".
  // Така всяка задача има точно един собственик: отчитане, мастер, отмяна,
  // изтегляне и дялове не се преплитат между заявки. (Старата настройка
  // series_off по цехове вече не се чете — правилото важи навсякъде.)

  // 0) Нетна потребност спрямо СКЛАДА за детайли. Наличността, която е на склад,
  //    не се пуска към цех (детайлът е готов). Изключваме собствените стари
  //    изписвания на тази поръчка, за да е идемпотентно повторното пускане.
  //    При „производство за склад" НЕ приспадаме — целта е да напълним склада.
  const avail = {};                // product_id -> наличен брой (за нетване)
  let stockOn = false;
  // noNet = „Произведи ВСИЧКО наново": складът изобщо не се пипа — нито върхът,
  // нито частите (наличните остават запазени за друга заявка).
  if (!toStock && !meta.noNet) {
    // Наличностите идват от изгледа v_product_stock (базата ги сумира) — преди
    // четяхме ВСИЧКИ движения по 1000 реда, което ставаше все по-бавно с растежа
    // на таблицата. Собствените стари order: изписвания на тази поръчка (стар
    // модел) се изключват, за да е идемпотентно повторното пускане.
    const { data: stockRows, error: sErr } = await erpSelectAll("v_product_stock", "id,stock");
    if (!sErr) {
      stockOn = true;
      (stockRows || []).forEach(r => { avail[r.id] = Number(r.stock) || 0; });
      try {
        const { data: ownMoves } = await sb.from("product_movements").select("product_id,quantity").eq("ref", ref);
        (ownMoves || []).forEach(m => { avail[m.product_id] = (Number(avail[m.product_id]) || 0) - (Number(m.quantity) || 0); });
      } catch (e) {}
      Object.keys(avail).forEach(k => { if (avail[k] < 0) avail[k] = 0; });
    }
  }

  // 0б) „В ПРОИЗВОДСТВО ЗА СКЛАД" (пуснато, но още незаприходено) се брои като
  //     ОЧАКВАНА наличност. Иначе заявка за същия детайл го пуска ВТОРИ път и
  //     цехът произвежда двойно. Остатъкът (количество − заприходено) по
  //     последната стъпка на всяка складова верига влиза в avail и се резервира
  //     чрез flow_netting като всяка друга наличност — две заявки не могат да
  //     си поделят едни и същи очаквани бройки.
  const expectedWip = {};            // pid -> очаквани от текущо складово производство
  if (stockOn && !toStock) {
    try {
      const { data: wipRows } = await erpSelectAll("tasks", "id,data", "data->source->>stock", "true");
      (wipRows || []).forEach(r => {
        const d = r.data || {}, src = d.source || {};
        if (d.closed) return;   // закрита складова верига — тези бройки няма да дойдат
        if (src.kind !== "series" || !src.flow || !src.last || !src.pid) return;
        if (String(src.seriesKey || "").includes("¦арх:")) return;   // архивирана (готова) верига
        const rem = Math.max(0, (Number(d.qty) || 0) - (Number(src.stocked) || 0));
        if (rem > 0) expectedWip[src.pid] = (Number(expectedWip[src.pid]) || 0) + rem;
      });
      Object.keys(expectedWip).forEach(pid => { avail[pid] = (Number(avail[pid]) || 0) + expectedWip[pid]; });
    } catch (e) { /* при грешка — без очакваните (по-добре предпазливо пускане, отколкото счупено) */ }
  }

  // 0в) КРЪСТОСАНО нетване между заявки: една и съща наличност НЕ бива да се
  //     приспада на всяка заявка поотделно. Пазим колко е нетнала всяка заявка
  //     (по детайл) в app_config → flow_netting и намаляваме avail с вече заетото
  //     от ДРУГИТЕ заявки. Иначе 3 заявки за 500 при 100 налични биха пуснали
  //     1200 вместо 1400 (нетват едни и същи 100 три пъти).
  let flowNet = {};
  if (stockOn) {
    try {
      const { data } = await sb.from("app_config").select("data").eq("id", "flow_netting").maybeSingle();
      flowNet = (data && data.data && data.data.byOrder) || {};
    } catch (e) { flowNet = {}; }
    // Резервациите на ЗАВЪРШЕНИТЕ заявки са изтекли — стоката им е изписана с
    // продажбата, тоест вече я няма в наличността. Ако останат, блокират
    // наличност завинаги. Чистим само тях.
    // ВНИМАНИЕ: „готова за продажба" НЕ освобождава резервацията — детайлите
    // стоят физически на рафта, ЗАПАЗЕНИ за тази заявка, докато не се продадат.
    // (Заради това втора заявка за същия детайл ги смяташе за свободни и ги
    // нетнеше повторно — производството излизаше по-малко от нужното.)
    try {
      const oids = Object.keys(flowNet).filter(k => String(k) !== sid);
      if (oids.length) {
        const { data: cos } = await sb.from("customer_orders").select("id,data").in("id", oids);
        const seen = new Set((cos || []).map(r => String(r.id)));
        (cos || []).forEach(r => {
          const d = r.data || {};
          const st = d.status || "";
          if (st === "завършена") { delete flowNet[String(r.id)]; return; }
          // Частично доставена заявка резервира само НЕДОСТАВЕНАТА си част —
          // доставените бройки вече са изписани от склада с продажбата.
          const fx = erpOrderRemainFactor(d);
          const m = flowNet[String(r.id)];
          if (!m) return;
          if (!(fx > 0)) { delete flowNet[String(r.id)]; return; }
          if (fx < 1) Object.keys(m).forEach(pid => {
            const v = Math.round((Number(m[pid]) || 0) * fx);
            if (v > 0) m[pid] = v; else delete m[pid];
          });
        });
        // Изтрити заявки (няма ги вече в базата) — резервациите им също падат.
        oids.forEach(k => { if (!seen.has(String(k))) delete flowNet[String(k)]; });
      }
    } catch (e) { /* при грешка оставаме консервативни — не чистим */ }
    const reserved = {};
    Object.keys(flowNet).forEach(oid => {
      if (String(oid) === sid) return;                       // нашата стара резервация не се брои срещу нас
      const perPid = flowNet[oid] || {};
      Object.keys(perPid).forEach(pid => { reserved[pid] = (reserved[pid] || 0) + (Number(perPid[pid]) || 0); });
    });
    Object.keys(reserved).forEach(pid => { avail[pid] = Math.max(0, (Number(avail[pid]) || 0) - reserved[pid]); });
  }

  // 0г) СОБСТВЕНИЯТ вече заприходен напредък НЕ се нетва повторно. При
  //     ПРЕ-пускане задачите на заявката се запазват с отчетеното (produced),
  //     а произведеното от тях вече стои и в Склад детайли. Ако се нетне и
  //     оттам, същите бройки се броят два пъти — веднъж като наличност, веднъж
  //     като свършена работа — и цехът произвежда ПО-МАЛКО от нужното (напр.
  //     заявка 66→80 при произведени 20: нетват се 53, задачата става 20/27 и
  //     излизат 60 вместо 80). Затова ги вадим от avail преди нетването, а
  //     по-долу ги добавяме обратно към резервацията — те са на рафта, ПАЗЕНИ
  //     за заявката.
  let flowRowsSnap = null;   // снимка на поточните задачи — преизползва се в стъпка 3
  let ownStocked = {};       // pid -> наши заприходени, все още на рафта
  if (stockOn && !toStock) {
    try {
      const { data: fr } = await erpSelectAll("tasks", "id,data,done", "data->source->>flow", "true");
      flowRowsSnap = fr || [];
      ownStocked = erpFlowOwnStockedLeft(flowRowsSnap, sid, avail);
      Object.keys(ownStocked).forEach(pid => { avail[pid] = Math.max(0, (Number(avail[pid]) || 0) - ownStocked[pid]); });
    } catch (e) { flowRowsSnap = null; ownStocked = {}; }   // при грешка — старото поведение
  }

  // 0д) РЪЧЕН ИЗБОР какво от склада да се ползва (диалогът при пускане,
  //     erpCOProduce): наличността се реже до избраното ПО ДЕТАЙЛ — човекът
  //     решава, не системата. Детайл без ред в избора = 0 (не се пипа).
  //     Очакваното от „Производство за склад" (expectedWip) НЕ се реже — то
  //     бездруго се произвежда и без него заявката би го пуснала ВТОРИ път.
  if (stockOn && meta.useStock) {
    Object.keys(avail).forEach(pid => {
      const cap = (Number(meta.useStock[pid]) || 0) + (Number(expectedWip[pid]) || 0);
      if ((Number(avail[pid]) || 0) > cap) avail[pid] = cap;
    });
  }

  // Снимка на РЕАЛНАТА (заскладена) част — за съобщението „колко са от рафта
  // и колко се очакват от цеха" (преди erpFlowSteps да започне да вади от avail).
  const shelfAvail = {};
  Object.keys(avail).forEach(pid => { shelfAvail[pid] = Math.max(0, (Number(avail[pid]) || 0) - (Number(expectedWip[pid]) || 0)); });

  // 1) Нови приноси на тази поръчка, групирани по серия (код+операция).
  //    При обхождането приспадаме от avail (мутира се) и записваме взетото от склад.
  const mine = {};                 // seriesKey -> { qty, st }
  const externalAll = [];
  const consumed = {};             // product_id -> взети от склад (за цялата поръчка)
  const missingMap = {};           // code -> { code, name, qty } (липсващи детайли без рецепта)
  const matNeed = {};              // material_id -> нужно к-во за реалното (нето) производство
  (productLines || []).forEach(line => {
    const q = erpToNum(line.qty) || 0;
    if (!q) return;
    // stockTop: при обикновена заявка готовият краен детайл влиза в Склад детайли
    // (после се изписва с Продажба) — без да сменяме поръчковия режим на „за склад".
    const stepsOpts = toStock
      ? { keySuffix: sfx, toStockTop: true, noNetTop: true, matSubs: meta.matSubs || null }   // за склад: върхът НЕ се нетва (натрупваме)
      : (stockOn ? { stock: avail, consumed, toStockTop: !!meta.stockTop, noNetTop: !!meta.noNetTop, matSubs: meta.matSubs || null }   // поръчка: върхът СЕ нетва, освен ако готовото е пазено за друга заявка (noNetTop)
                 : { toStockTop: !!meta.stockTop, noNetTop: !!meta.noNetTop, matSubs: meta.matSubs || null });
    const { steps, external, missing, materials } = erpFlowSteps({ erpProductId: line.productId, erpQty: q }, stepsOpts);
    Object.keys(materials || {}).forEach(mid => { matNeed[mid] = (Number(matNeed[mid]) || 0) + Number(materials[mid] || 0); });
    external.forEach(e => externalAll.push(e));
    (missing || []).forEach(m => {
      const k = m.code || m.name;
      const cur = missingMap[k] || (missingMap[k] = { code: m.code, name: m.name, qty: 0 });
      cur.qty += Number(m.qty) || 0;
    });
    // Личен ключ на ЗАЯВКАТА върху всяка серия (правилото горе): една задача =
    // една заявка, за всички цехове. Преименуваме СЪГЛАСУВАНО — и връзките
    // prevKey/gate, иначе веригата се къса и следващата операция не тръгва.
    // „За склад" веригите не се пипат — те вече носят свой суфикс (¦склад:).
    if (!toStock) {
      const own = "¦зая:" + sid;
      const ren = {};
      steps.forEach(st => { if (!String(st.seriesKey).endsWith(own)) ren[st.seriesKey] = st.seriesKey + own; });
      if (Object.keys(ren).length) steps.forEach(st => {
        if (ren[st.seriesKey]) st.seriesKey = ren[st.seriesKey];
        if (st.prevKey && ren[st.prevKey]) st.prevKey = ren[st.prevKey];
        if (Array.isArray(st.gate)) st.gate = st.gate.map(g => {
          if (typeof g === "string") return ren[g] || g;
          return (g && g.key && ren[g.key]) ? { ...g, key: ren[g.key] } : g;
        });
      });
    }
    steps.forEach(st => {
      const cur = mine[st.seriesKey] || (mine[st.seriesKey] = { qty: 0, st });
      cur.qty += st.qty;
    });
  });
  // Запазваме нетването на ТАЗИ заявка (по детайл) в app_config → flow_netting,
  // за да не се приспада същата наличност пак от следваща заявка (кръстосано
  // нетване). Освобождава се при „Изтегли от производство" (erpFlowRemoveOrder).
  if (stockOn) {
    const mineNet = {};
    Object.keys(consumed).forEach(pid => { const u = Number(consumed[pid]) || 0; if (u > 0) mineNet[pid] = u; });
    // Собственото заприходено (изключено от нетването в 0г) също е на рафта,
    // ПАЗЕНО за тази заявка — влиза обратно в резервацията ѝ.
    Object.keys(ownStocked).forEach(pid => { mineNet[pid] = (Number(mineNet[pid]) || 0) + ownStocked[pid]; });
    // Записваме СРЕЩУ СВЕЖО четене: ако междувременно друга заявка е записала
    // своята резервация (пускане едно след друго), да не я изтрием с нашата
    // стара снимка. Пипаме само своя ключ + изчистените завършени.
    try {
      let fresh = {};
      try {
        const { data } = await sb.from("app_config").select("data").eq("id", "flow_netting").maybeSingle();
        fresh = (data && data.data && data.data.byOrder) || {};
      } catch (e) { fresh = { ...flowNet }; }
      Object.keys(fresh).forEach(k => { if (String(k) !== sid && !(k in flowNet)) delete fresh[k]; });   // изтеклите, които изчистихме
      Object.keys(flowNet).forEach(k => { if (String(k) !== sid && !(k in fresh)) fresh[k] = flowNet[k]; });
      if (Object.keys(mineNet).length) fresh[sid] = mineNet; else delete fresh[sid];
      flowNet = fresh;
      await sb.from("app_config").upsert({ id: "flow_netting", data: { byOrder: flowNet }, updated_at: new Date().toISOString() });
    } catch (e) {}
  }
  const myKeys = Object.keys(mine);
  const missingList = Object.values(missingMap);

  // Чертежи от рецептата (продукта) — закачат се на задачите, за да пътуват по
  // потока (напр. чертежът на детайла върви от Лазер към Абкант и нататък).
  const drawingsByPid = {};
  const pids = [...new Set(myKeys.map(k => mine[k].st.pid).filter(Boolean))];
  if (pids.length) {
    try {
      const { data } = await sb.from("products").select("id,drawings").in("id", pids);
      (data || []).forEach(p => { drawingsByPid[p.id] = Array.isArray(p.drawings) ? p.drawings : []; });
    } catch (e) { /* без чертежи, ако колоната липсва */ }
  }

  // 1б) Наличните детайли НЕ се пускат в цех (само намаляват производството).
  //     ВЕЧЕ НЕ ги изписваме тук — изписването става при СГЛОБЯВАНЕ на родителя
  //     (erpFlowConsume), за да не се брои двойно. Тук само чистим стари order:
  //     движения (от предишния модел) и градим списъка „взето от склад" за съобщение.
  const fromStock = [];
  if (stockOn) {
    try { await sb.from("product_movements").delete().eq("ref", ref); } catch (e) {}   // стар модел — чистим
    Object.keys(consumed).forEach(pid => {
      const qtyUsed = Number(consumed[pid]) || 0;
      if (qtyUsed <= 0) return;
      const p = ERP.prodById[pid] || {};
      // wip = частта, която НЕ е на рафта, а се очаква от текущо „Производство за склад".
      const wip = Math.min(Math.max(0, qtyUsed - (Number(shelfAvail[pid]) || 0)), Number(expectedWip[pid]) || 0);
      fromStock.push({ pid: Number(pid), code: p.code || "", name: p.name || "", qty: qtyUsed, wip });
    });
  }

  // 1в) МАТЕРИАЛИТЕ ВЕЧЕ НЕ се изписват при пускане — излизат при РЯЗАНЕ (първата
  //     операция), точно колкото е нарязано (erpFlowMaterialConsume). Тук само
  //     чистим стари order: движения (от предишния модел) и смятаме недостига за
  //     информационно съобщение „ще ти липсва материал".
  const materialsShort = [];
  {
    try { await sb.from("stock_movements").delete().eq("ref", ref); } catch (e) {}   // стар модел — чистим
    Object.keys(matNeed).forEach(mid => {
      const q = Number(matNeed[mid]) || 0;
      if (q <= 0) return;
      const m = (ERP.matById && ERP.matById[mid]) || {};
      const have = Number(m.stock) || 0;
      if (q > have) materialsShort.push({ code: m.code || "", name: m.name || "", unit: m.unit || "", need: q, have });
    });
  }

  // 2) Изчистваме стари НЕпоточни задачи на тази поръчка (стар последователен режим).
  await sb.from("tasks").delete().eq("data->source->>sampleId", sid).is("data->source->>flow", null);

  // 3) Съществуващите поточни серии (снимката от 0г, ако я има — едно четене).
  let exRows = flowRowsSnap;
  if (!exRows) {
    const { data: ex2, error: exErr } = await erpSelectAll("tasks", "id,data,done", "data->source->>flow", "true");
    if (exErr) return { error: exErr };
    exRows = ex2 || [];
  }
  const bySeries = {};
  (exRows || []).forEach(r => {
    const d = r.data || {}, src = d.source || {};
    if (src.kind !== "series") return;
    // Махаме приноса на тази поръчка (ако вече е бил пускан).
    const orders = (src.orders || []).slice();
    const idx = orders.findIndex(o => String(o.id) === sid);
    if (idx >= 0) {
      d.qty = Math.max(0, (Number(d.qty) || 0) - (Number(orders[idx].qty) || 0));
      orders.splice(idx, 1);
      src.orders = orders; src.orderIds = orders.map(o => String(o.id));
    }
    // _touched: пипната от ТАЗИ поръчка → само тя се записва после. Останалите
    // серии не се презаписват (преди се пренаписваха ВСИЧКИ задачи в системата —
    // все по-бавно с растежа им и с риск да върнат назад междувременен цехов отчет).
    bySeries[src.seriesKey] = { id: r.id, data: d, _touched: idx >= 0 };
  });

  // 3б) АРХИВ на изцяло готовите серии: нова заявка за същия детайл НЕ бива да
  // се обединява със стара, ВЕЧЕ ИЗПЪЛНЕНА — числата се сливаха (напр. „250/400"
  // при нови 150) и изпълнени задачи се събуждаха. Ако серията, в която ще
  // добавяме, е готова (произведено ≥ количество) И всички свързани с нея серии
  // (по prevKey/gate — цялата верига) също са готови, преименуваме ключовете на
  // цялата верига (¦арх:…) и новата заявка тръгва на чисто от 0. Ако някоя част
  // от старата верига още тече, НЕ архивираме (кумулативният модел си остава верен).
  {
    const doneT = r => { const d = r.data || {}; const q = Number(d.qty) || 0; return q > 0 && (Number(d.produced) || 0) >= q; };
    const linkKeys = src => {
      const out = [];
      if (src.prevKey) out.push(src.prevKey);
      if (Array.isArray(src.gate)) src.gate.forEach(g => { const k = (typeof g === "string") ? g : (g && g.key); if (k) out.push(k); });
      return out;
    };
    const adj = {};
    Object.keys(bySeries).forEach(k => {
      const src = bySeries[k].data.source || {};
      linkKeys(src).forEach(pk => {
        if (!bySeries[pk]) return;
        (adj[k] = adj[k] || new Set()).add(pk);
        (adj[pk] = adj[pk] || new Set()).add(k);
      });
    });
    const toArchive = new Set();
    myKeys.forEach(k => {
      const r0 = bySeries[k];
      if (!r0 || toArchive.has(k) || !doneT(r0)) return;
      const comp = new Set([k]); const queue = [k];
      while (queue.length) { const c = queue.pop(); [...(adj[c] || [])].forEach(n => { if (!comp.has(n)) { comp.add(n); queue.push(n); } }); }
      if ([...comp].every(c => doneT(bySeries[c]))) comp.forEach(c => toArchive.add(c));
    });
    if (toArchive.size) {
      const tag = "¦арх:" + Date.now().toString(36);
      const archUps = [];
      for (const k of toArchive) {
        const r0 = bySeries[k];
        const src = r0.data.source || {};
        src.seriesKey = k + tag;
        if (src.prevKey && toArchive.has(src.prevKey)) src.prevKey = src.prevKey + tag;
        if (Array.isArray(src.gate)) src.gate = src.gate.map(g => (typeof g === "string")
          ? (toArchive.has(g) ? g + tag : g)
          : (g && g.key && toArchive.has(g.key) ? { ...g, key: g.key + tag } : g));
        archUps.push(() => sb.from("tasks").update({ data: r0.data, updated_at: new Date().toISOString() }).eq("id", r0.id).then(r => r, e => e));
        delete bySeries[k];   // стъпка 4 ще създаде ЧИСТА нова серия на стандартния ключ
      }
      // Редовете са независими — записваме по 10 успоредно (при грешка старото сливане остава).
      for (let i = 0; i < archUps.length; i += 10) await Promise.all(archUps.slice(i, i + 10).map(f => f()));
    }
  }

  // 4) Добавяме новите приноси (нова серия или обединяване към съществуваща).
  myKeys.forEach(k => {
    const add = mine[k], st = add.st;
    let r = bySeries[k];
    if (!r) {
      r = { id: null, _new: true, data: {
        client: "", product: st.product, code: st.code, operation: st.operation, workshop: st.workshop,
        qty: 0, opsPerUnit: st.opsPerUnit || 1, produced: 0, due: "", thickness: "", files: [], logs: [],
        source: {
          kind: "series", flow: true, seriesKey: k, prevKey: st.prevKey || null, gate: st.gate || null,
          consumes: st.consumes || null, materials: st.materials || null,
          step: st.step, role: st.role || "part", code: st.code, product: st.product,
          orders: [], orderIds: [], sampleType: meta.sampleType || "order",
          pid: st.pid, last: !!st.last, toStock: !!st.toStock, stock: toStock, stocked: 0, consumedUnits: 0, matConsumed: 0,
        },
      } };
      bySeries[k] = r;
    }
    const src = r.data.source;
    r._touched = true;
    // Обновяваме метаданните на потока според ТЕКУЩАТА рецепта (при повторно
    // пускане след промяна) — така новодобавени операции и ново изчакване се
    // отразяват, а произведеното/логовете/цехът се запазват.
    src.prevKey = st.prevKey || null;
    src.consumes = st.consumes || null;
    src.materials = st.materials || null;
    r.data.opsPerUnit = st.opsPerUnit || 1;
    src.step = st.step;
    src.role = st.role || src.role || "part";
    src.last = !!st.last;
    src.toStock = !!st.toStock;
    src.pid = st.pid;
    src.orders = src.orders || [];
    // Gate при СПОДЕЛЕНА серия: per (части за 1 възел) е константа и се презаписва
    // безопасно; stock (части от готова наличност) се НАТРУПВА по заявки — пазим
    // приноса на всяка заявка в order.gateStock, за да е коректно и при повторно
    // пускане/изтегляне. Иначе gate на едната заявка се презаписваше, а
    // количеството растеше → грешно съотношение и отрицателен склад детайли.
    const myGateStock = {};
    if (Array.isArray(st.gate)) st.gate.forEach(g => { if (g && g.key != null) myGateStock[g.key] = Number(g.stock) || 0; });
    src.orders.push({ id: meta.sampleId, no: meta.orderNo || "", client: meta.clientName || "", due: meta.deadline || "", qty: add.qty, gateStock: Object.keys(myGateStock).length ? myGateStock : undefined });
    src.orderIds = src.orders.map(o => String(o.id));
    r.data.qty = (Number(r.data.qty) || 0) + add.qty;
    if (Array.isArray(st.gate) && st.gate.length) {
      src.gate = st.gate.map(g => ({
        key: g.key,
        per: (g.per != null) ? Number(g.per) : null,
        stock: src.orders.reduce((s, o) => s + ((o.gateStock && Number(o.gateStock[g.key])) || 0), 0),
      }));
    } else {
      src.gate = null;
    }
    // Закачаме чертежите от рецептата на детайла (без дублиране).
    const dr = drawingsByPid[st.pid] || [];
    if (dr.length) {
      r.data.files = r.data.files || [];
      dr.forEach(f => { if (f && f.path && !r.data.files.some(g => g.path === f.path)) r.data.files.push({ name: f.name, type: f.type, path: f.path, url: f.url }); });
    }
  });

  // 5) Клиент/срок според броя поръчки; трием изпразнените серии. Записват се
  //    САМО пипнатите от тази поръчка серии (_new/_touched) — и то на партиди
  //    паралелно, не една по една.
  const toInsert = [], toUpdate = [], toDrop = [];
  for (const k of Object.keys(bySeries)) {
    const r = bySeries[k], src = r.data.source || {}, orders = src.orders || [];
    if (!orders.length) {
      // Изпразнена серия: готовото ѝ ОСТАВА в склада (нетването по-горе вече
      // разчита на него!), недовършеното се анулира — виж erpFlowDropSeries.
      if (r.id) toDrop.push({ id: r.id, data: r.data });
      continue;
    }
    if (!r._new && !r._touched) continue;   // чужда серия — не я пипаме
    // Серия (2+ поръчки) няма клиент/срок в колоните — показва „СЕРИЯ".
    r.data.client = orders.length >= 2 ? "" : (orders[0].client || "");
    r.data.due = orders.length >= 2 ? "" : (orders[0].due || "");
    if (r._new) { toInsert.push(r.data); continue; }
    toUpdate.push(r);
  }
  await erpFlowDropSeries(toDrop);
  const UP_CHUNK = 10;
  for (let i = 0; i < toUpdate.length; i += UP_CHUNK) {
    const part = toUpdate.slice(i, i + UP_CHUNK);
    const results = await Promise.all(part.map(r => {
      const qty = Number(r.data.qty) || 0, prod = Number(r.data.produced) || 0;
      return sb.from("tasks").update({ data: r.data, done: qty > 0 && prod >= qty, updated_at: new Date().toISOString() }).eq("id", r.id);
    }));
    const bad = results.find(x => x && x.error);
    if (bad) return { error: bad.error };
  }
  if (toInsert.length) {
    const { error } = await sb.from("tasks").insert(toInsert.map(d => ({ data: d })));
    if (error) return { error };
  }
  return { external: externalAll, seriesCount: myKeys.length, fromStock, missing: missingList, materialsShort, error: null };
}

// Освобождава резервираната от заявка наличност (кръстосано нетване), за да я
// ползват другите заявки. Вика се при изтегляне И при приключване/продажба на
// заявката — тогава наличността вече е реално изписана и резервацията трябва да
// падне, иначе застоява и блокира нетването на бъдещи заявки.
/* Каква ЧАСТ от заявката още не е доставена (0…1). При частична доставка
   резервираната наличност трябва да падне пропорционално — доставените
   бройки вече са изписани с продажбата и не бива да стоят „блокирани". */
function erpOrderRemainFactor(d) {
  const lines = (d && d.lines) || [];
  let tot = 0, del = 0;
  lines.forEach(l => {
    const q = erpToNum(l.qty) || 0;
    tot += q; del += Math.min(q, Number(l.delivered) || 0);
  });
  if (!(tot > 0)) return 1;
  return Math.max(0, Math.min(1, 1 - del / tot));
}
// Свива резервацията на заявка до реално оставащата ѝ част (или я маха).
async function erpScaleNetting(sampleId, factor) {
  const sid = String(sampleId);
  try {
    const { data: cfg } = await sb.from("app_config").select("data").eq("id", "flow_netting").maybeSingle();
    const byOrder = (cfg && cfg.data && cfg.data.byOrder) || {};
    const m = byOrder[sid]; if (!m) return;
    if (!(factor > 0)) delete byOrder[sid];
    else {
      Object.keys(m).forEach(pid => {
        const v = Math.round((Number(m[pid]) || 0) * factor);
        if (v > 0) m[pid] = v; else delete m[pid];
      });
      if (!Object.keys(m).length) delete byOrder[sid];
    }
    await sb.from("app_config").upsert({ id: "flow_netting", data: { byOrder }, updated_at: new Date().toISOString() });
  } catch (e) {}
}

async function erpReleaseNetting(sampleId) {
  const sid = String(sampleId);
  try {
    const { data: cfg } = await sb.from("app_config").select("data").eq("id", "flow_netting").maybeSingle();
    const byOrder = (cfg && cfg.data && cfg.data.byOrder) || {};
    if (byOrder[sid]) { delete byOrder[sid]; await sb.from("app_config").upsert({ id: "flow_netting", data: { byOrder }, updated_at: new Date().toISOString() }); }
  } catch (e) {}
}

// Готовите (заприходени) бройки на възела, разнесени по всяка задача от
// веригата му: последната операция ги знае (source.stocked), останалите ги
// научават назад по prevKey. Ползва се при триене на изпразнени серии, за да
// се раздели ДОВЪРШЕНОТО (остава в склада) от недовършеното (анулира се).
function erpFlowChainStocked(rows) {
  const byKey = {}, out = {};
  rows.forEach(r => { const src = ((r.data || {}).source) || {}; if (src.seriesKey) byKey[src.seriesKey] = r; });
  rows.forEach(r => {
    const src = ((r.data || {}).source) || {};
    if (!src.last) return;
    const st = Number(src.stocked) || 0;
    let cur = r; const seen = new Set();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      out[cur.id] = st;
      const pk = (((cur.data || {}).source) || {}).prevKey;
      cur = pk ? byKey[pk] : null;
    }
  });
  return out;
}

// Трие изпразнени поточни серии, като ПАЗИ следите на реално произведеното:
// заприходеното готово (prod:) остава в Склад детайли — бройките са произведени
// и физически стоят на рафта, изтеглянето на заявката не ги връща в материал.
// Изписаният материал (matprod:) и вложените части (consume:) остават изписани
// за ДОВЪРШЕНИТЕ (заприходени) бройки; връща се само частта за недовършените —
// тях повторно пускане ще ги пре-отчете и изпише наново (нетно веднъж).
async function erpFlowDropSeries(rows) {
  if (!rows || !rows.length) return;
  const stockedBy = erpFlowChainStocked(rows);
  for (const r of rows) {
    const d = r.data || {}, src = d.source || {};
    const st = Number(stockedBy[r.id]) || 0;
    await sb.from("tasks").delete().eq("id", r.id);
    // Вложени части при сглобяване: за недовършените бройки се връщат в Склад
    // детайли (сглобеното им е анулирано), за довършените остават изписани.
    if (Array.isArray(src.consumes) && src.consumes.length) {
      const used = Number(src.consumedUnits) || 0;
      const keep = Math.min(used, st);
      if (used > keep) {
        try {
          await sb.from("product_movements").delete().eq("ref", "consume:" + r.id);
          const back = [];
          src.consumes.forEach(c => {
            const pid = Number(c && c.pid) || 0, use = (Number(c && c.per) || 0) * keep;
            if (pid && use > 0) back.push({ product_id: pid, kind: "изписване", quantity: -use, ref: "consume:" + r.id, note: "Вложен в " + (d.code || d.product || "") });
          });
          if (back.length) await sb.from("product_movements").insert(back);
          // Върнатата разлика (used − keep) може да е била авто-заприходена —
          // приспадаме наличните авто-отчети, за да няма фалшив плюс.
          for (const c of src.consumes) {
            const pid = Number(c && c.pid) || 0, ret = (Number(c && c.per) || 0) * (used - keep);
            if (pid && ret > 0) { try { await erpAutoEat(pid, ret, "drop" + r.id, "Приспаднат авто-отчет — анулирана серия", "autoprod:" + r.id); } catch (e) {} }
          }
        } catch (e) { console.error("drop consume", e); }
      }
    }
    // Материал при рязане: същото — остава изписан само за довършените бройки.
    if (Array.isArray(src.materials) && src.materials.length) {
      const used = Number(src.matConsumed) || 0;
      const keep = Math.min(used, st);
      if (used > keep) {
        try {
          await sb.from("stock_movements").delete().eq("ref", "matprod:" + r.id);
          const back = [];
          src.materials.forEach(m => {
            const mid = Number(m && m.mid) || 0, use = (Number(m && m.per) || 0) * keep;
            if (mid && use > 0) back.push({ material_id: mid, kind: "изписване", quantity: -use, ref: "matprod:" + r.id, note: "Вложен в " + (d.code || d.product || "") });
          });
          if (back.length) await sb.from("stock_movements").insert(back);
        } catch (e) { console.error("drop matprod", e); }
      }
    }
  }
}

// Затваря (🗄 архивира) отворените поточни редове на НАПЪЛНО приключена
// заявка — завършена чрез продажба заявка не бива да има активни редове в
// Цехове. Пипат се само задачи, чийто ЕДИНСТВЕН собственик е заявката;
// стара ОБЩА серия с още заявки не се закрива (другите работят по нея).
async function erpCloseOrderTasks(orderId) {
  const oid = String(orderId);
  const { data, error } = await erpSelectAll("tasks", "id,data,done", "data->source->>flow", "true");
  if (error || !data) return 0;
  const jobs = [];
  (data || []).forEach(r => {
    const d = r.data || {}, src = d.source || {};
    if (src.kind !== "series" || d.closed) return;
    const ids = (src.orderIds || []).map(String);
    if (ids.length !== 1 || ids[0] !== oid) return;
    const q = Number(d.qty) || 0, p = Number(d.produced) || 0;
    if (q > 0 && p >= q) return;   // изпълнените и без това са в архива
    d.closed = true; d.closedAt = new Date().toISOString();
    jobs.push(() => sb.from("tasks").update({ data: d, done: true, updated_at: new Date().toISOString() }).eq("id", r.id));
  });
  for (let i = 0; i < jobs.length; i += 10) await Promise.all(jobs.slice(i, i + 10).map(f => f()));
  // Опресняваме отворения екран Цехове/Планиране, ако има такъв.
  if (jobs.length) {
    try {
      if (typeof tLoadTasks === "function" && typeof TASKS !== "undefined" && TASKS && TASKS.length) {
        await tLoadTasks();
        const modal = document.getElementById("tasks-modal");
        if (typeof renderTasks === "function" && modal && !modal.hidden) renderTasks();
      }
    } catch (e) {}
  }
  return jobs.length;
}

// Маха поръчка от поточните серии (при триене на заявка). Изпразнените серии
// се трият (готовото им ОСТАВА в склада — виж erpFlowDropSeries); частично
// споделените се обновяват (количество/клиент/срок).
/* ---------- ЗАВЪРШЕНА заявка → чисти задачите ѝ от Цеховете ----------
   (Данко, 01.12.2026). РАЗЛИКАТА от erpFlowRemoveOrder („Изтегли от
   производство"): тук НИЩО не се връща в склада и движенията остават —
   заявката е ИЗПЪЛНЕНА, само редовете по цеховете не трябва да висят.
   • серия САМО за тази заявка → done (пази историята и времената, изчезва
     от Цехове); • серия, СПОДЕЛЕНА с други заявки → сваля се само приносът
     на завършената, другите продължават; • старите непоточни задачи → done. */
async function erpFlowOpenCount(sampleId) {
  const sid = String(sampleId);
  let n = 0;
  try {
    const old = await erpSelectAll("tasks", "id,done,data", "data->source->>sampleId", sid);
    n += (old.data || []).filter(r => !r.done).length;
  } catch (e) {}
  try {
    const { data } = await erpSelectAll("tasks", "id,done,data", "data->source->>flow", "true");
    (data || []).forEach(r => {
      const src = (r.data || {}).source || {};
      if (src.kind !== "series" || r.done) return;
      if ((src.orders || []).some(o => String(o.id) === sid)) n++;
    });
  } catch (e) {}
  return n;
}
async function erpFlowFinishOrder(sampleId) {
  const sid = String(sampleId);
  const stamp = new Date().toISOString();
  let closed = 0, shared = 0;
  try {
    const old = await erpSelectAll("tasks", "id,done,data", "data->source->>sampleId", sid);
    for (const r of (old.data || [])) {
      if (r.done) continue;
      closed++;
      await sb.from("tasks").update({ done: true, updated_at: stamp }).eq("id", r.id);
    }
  } catch (e) {}
  const { data } = await erpSelectAll("tasks", "id,done,data", "data->source->>flow", "true");
  const jobs = [];
  for (const r of (data || [])) {
    const d = r.data || {}, src = d.source || {};
    if (src.kind !== "series") continue;
    const orders = (src.orders || []).slice();
    const idx = orders.findIndex(o => String(o.id) === sid);
    if (idx < 0) continue;
    if (orders.length === 1) {
      if (!r.done) { closed++; jobs.push(() => sb.from("tasks").update({ done: true, updated_at: stamp }).eq("id", r.id)); }
      continue;
    }
    // Споделена серия: сваляме количеството на завършената заявка, останалите
    // заявки продължават (gate: per остава, stock се преизчислява — като при
    // erpFlowRemoveOrder).
    shared++;
    d.qty = Math.max(0, (Number(d.qty) || 0) - (Number(orders[idx].qty) || 0));
    orders.splice(idx, 1);
    src.orders = orders; src.orderIds = orders.map(o => String(o.id));
    d.client = orders.length >= 2 ? "" : (orders[0].client || "");
    d.due = orders.length >= 2 ? "" : (orders[0].due || "");
    if (Array.isArray(src.gate) && src.gate.some(g => g && g.per != null)) {
      src.gate = src.gate.map(g => ({
        key: g.key, per: g.per,
        stock: orders.reduce((s, o) => s + ((o.gateStock && Number(o.gateStock[g.key])) || 0), 0),
      }));
    }
    const qty = Number(d.qty) || 0, prod = Number(d.produced) || 0;
    jobs.push(() => sb.from("tasks").update({ data: d, done: qty > 0 && prod >= qty, updated_at: stamp }).eq("id", r.id));
  }
  for (let i = 0; i < jobs.length; i += 5) await Promise.all(jobs.slice(i, i + 5).map(f => f()));
  return { closed, shared };
}

/* ---------- ЧАСТИЧНА доставка → остатъкът в Цеховете (Данко, 17.12.2026) ----
   След частична продажба цеховете трябва да виждат ОСТАТЪКА за доставка, не
   първоначалните количества. За всеки ред на заявката: остатък за производство
   = (поръчано − доставено) − запазеното за заявката в склада (нетването, вече
   смалено пропорционално от erpScaleNetting). Делът на заявката във финалната
   серия слиза до този остатък, а под-възлите по веригата (prevKey) —
   пропорционално (закръглено нагоре, за да не подрежем възли). СПОДЕЛЕНА серия:
   пипа се само делът на тази заявка. Нищо не се връща в склада и движенията
   НЕ се пипат (като erpFlowFinishOrder). Дял, стигнал нулата, затваря реда само
   ако никоя друга заявка няма дял в него. */
async function erpFlowPartialDelivery(orderId, orderData) {
  const sid = String(orderId);
  const lines = (orderData && orderData.lines) || [];
  if (!lines.length) return "";
  let reserved = {};
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "flow_netting").maybeSingle();
    reserved = (((data && data.data && data.data.byOrder) || {})[sid]) || {};
  } catch (e) {}
  const all = await erpSelectAll("tasks", "id,done,data", "data->source->>flow", "true");
  const rows = (all && all.data) || [];
  const byKey = {};
  rows.forEach(r => { const s = ((r.data || {}).source) || {}; if (s.kind === "series" && s.seriesKey) byKey[s.seriesKey] = r; });
  const stamp = new Date().toISOString();
  const jobs = []; let touched = 0;
  for (const line of lines) {
    const pid = Number(line.productId) || 0;
    if (!pid) continue;
    const remain = Math.max(0, (erpToNum(line.qty) || 0) - (Number(line.delivered) || 0));
    const keepProd = Math.max(0, remain - (Number(reserved[pid]) || 0));
    const finals = rows.filter(r => {
      const d = r.data || {}, s = d.source || {};
      return s.kind === "series" && s.last && Number(s.pid) === pid && !d.closed && !r.done
        && ((s.orders || []).some(o => String(o.id) === sid && (Number(o.qty) || 0) > 0));
    });
    if (!finals.length) continue;
    let total = 0;
    finals.forEach(r => { const o = (r.data.source.orders || []).find(x => String(x.id) === sid); total += Number(o && o.qty) || 0; });
    let cut = Math.max(0, total - keepProd);
    if (cut <= 0) continue;
    for (const fr of finals) {
      if (cut <= 0) break;
      const fo = ((fr.data.source || {}).orders || []).find(x => String(x.id) === sid);
      const oldShare = Number(fo && fo.qty) || 0;
      if (!(oldShare > 0)) continue;
      const take = Math.min(oldShare, cut); cut -= take;
      const newShare = oldShare - take;
      const ratio = newShare / oldShare;
      // Веригата: финалната серия + назад по prevKey И по gate ключовете
      // (възлите, които се влагат при сглобяването) — както dsSemiPlanChain.
      // Готови (done) редове не се пипат: никога не съживяваме архивирани.
      const queue = [fr]; const seen = new Set();
      while (queue.length) {
        const cur = queue.shift();
        if (!cur || seen.has(cur.id)) continue;
        seen.add(cur.id);
        const d = cur.data || {}, s = d.source || {};
        if (s.prevKey && byKey[s.prevKey]) queue.push(byKey[s.prevKey]);
        if (Array.isArray(s.gate)) s.gate.forEach(g => {
          const gk = (typeof g === "string") ? g : (g && g.key);
          if (gk && byKey[gk]) queue.push(byKey[gk]);
        });
        if (cur.done) continue;
        const o = (s.orders || []).find(x => String(x.id) === sid);
        if (o) {
          const os = Number(o.qty) || 0;
          const ns = (cur === fr) ? newShare : Math.ceil(os * ratio);
          if (ns < os) {
            d.qty = Math.max(0, (Number(d.qty) || 0) - (os - ns));
            o.qty = ns;
            const q = Number(d.qty) || 0, p = Number(d.produced) || 0;
            const dn = q > 0 ? p >= q : !(s.orders || []).some(x => (Number(x.qty) || 0) > 0);
            touched++;
            jobs.push(((row, dd, isDone) => () => sb.from("tasks").update({ data: dd, done: isDone, updated_at: stamp }).eq("id", row.id))(cur, d, dn));
          }
        }
      }
    }
  }
  for (let i = 0; i < jobs.length; i += 5) await Promise.all(jobs.slice(i, i + 5).map(f => f()));
  return touched ? `\n🛠 Цеховете са сведени до остатъка за доставка (${touched} ${touched === 1 ? "ред" : "реда"}).` : "";
}

async function erpFlowRemoveOrder(sampleId) {
  const sid = String(sampleId);
  await sb.from("tasks").delete().eq("data->source->>sampleId", sid);   // стари непоточни
  try { await sb.from("product_movements").delete().eq("ref", "order:" + sid); } catch (e) {}  // връщаме взетото от склад
  try { await sb.from("stock_movements").delete().eq("ref", "order:" + sid); } catch (e) {}    // връщаме вложените материали
  await erpReleaseNetting(sid);
  const { data } = await erpSelectAll("tasks", "id,data", "data->source->>flow", "true");
  const jobs = [];
  const dropped = [];   // изпразнени серии — трият се накуп, за да се сметне готовото по веригите
  for (const r of (data || [])) {
    const d = r.data || {}, src = d.source || {};
    if (src.kind !== "series") continue;
    const orders = (src.orders || []).slice();
    const idx = orders.findIndex(o => String(o.id) === sid);
    if (idx < 0) continue;
    d.qty = Math.max(0, (Number(d.qty) || 0) - (Number(orders[idx].qty) || 0));
    orders.splice(idx, 1);
    if (!orders.length) { dropped.push({ id: r.id, data: d }); continue; }
    src.orders = orders; src.orderIds = orders.map(o => String(o.id));
    d.client = orders.length >= 2 ? "" : (orders[0].client || "");
    d.due = orders.length >= 2 ? "" : (orders[0].due || "");
    // Gate: per остава, stock (части от склад) се преизчислява от останалите заявки.
    if (Array.isArray(src.gate) && src.gate.some(g => g && g.per != null)) {
      src.gate = src.gate.map(g => ({
        key: g.key, per: g.per,
        stock: orders.reduce((s, o) => s + ((o.gateStock && Number(o.gateStock[g.key])) || 0), 0),
      }));
    }
    const qty = Number(d.qty) || 0, prod = Number(d.produced) || 0;
    jobs.push(() => sb.from("tasks").update({ data: d, done: qty > 0 && prod >= qty, updated_at: new Date().toISOString() }).eq("id", r.id));
  }
  // Всяка серия е отделен ред — обработваме по 5 успоредно.
  for (let i = 0; i < jobs.length; i += 5) await Promise.all(jobs.slice(i, i + 5).map(f => f()));
  await erpFlowDropSeries(dropped);
}

// Карта на произведеното по серии (ключ код+операция) от текущите задачи.
function erpSeriesProduced(tasks) {
  const map = {};
  (tasks || []).forEach(t => {
    const src = t && t.source;
    if (!src || !src.flow || !src.seriesKey) return;
    const m = map[src.seriesKey] || (map[src.seriesKey] = { produced: 0, qty: 0 });
    m.produced += Number(t.produced) || 0;
    m.qty += Number(t.qty) || 0;
  });
  return map;
}

// Колко детайла реално могат да се отчетат сега на тази операция: толкова,
// колкото са произведени в предната операция (поточно), минус вече отчетените
// тук. Първата операция е ограничена само от общото количество. Финалното
// сглобяване чака всички възли (gate) да са напълно готови.
function erpFlowAvailable(t, map) {
  const src = t && t.source;
  const qty = Number(t.qty) || 0, prod = Number(t.produced) || 0;
  if (!src || !src.flow) return Math.max(0, qty - prod);
  // Гейт (сглобяване/заваряване): ВЕЧЕ НЕ е „всичко или нищо". Позволяваме
  // ЧАСТИЧНО сглобяване — колкото родители стигат готовите части. Пример: за
  // 100 бр. е нарязана само 30 части → може да се заварят 30, а останалите 70
  // изчакват частите. gateLimit = най-малкият брой родители, който всяка гейтна
  // част покрива. Липсваща серия (изцяло от склад) не ограничава.
  let gateLimit = Infinity;
  if (Array.isArray(src.gate) && src.gate.length) {
    src.gate.forEach(entry => {
      const k = (typeof entry === "string") ? entry : (entry && entry.key);
      // fromStock = колко части са ПОКРИТИ ОТ ГОТОВА НАЛИЧНОСТ (налични веднага,
      // не чакат рязане). Натрупано по всички заявки в серията.
      const fromStock = (typeof entry === "string") ? 0 : (Number(entry && entry.stock) || 0);
      const per = (typeof entry === "object" && entry && entry.per != null) ? Number(entry.per) : null;
      const g = map[k];
      if (!g) return;                        // няма серия (изцяло от склад) → не ограничава
      const produced = Number(g.produced) || 0;
      if (per != null) {
        // НОВ формат: per = части за 1 възел (константа, независима от заявките).
        // Налични части сега = от склад + произведени; толкова възела могат да се
        // сглобят. Пази коректност при обединени серии от няколко заявки.
        const have = fromStock + produced;
        const covers = per > 0 ? Math.floor(have / per) : (have > 0 ? qty : 0);
        gateLimit = Math.min(gateLimit, covers);
        return;
      }
      // СТАР формат: {key, need(, stock)} или низ (за серии, пуснати преди фикса).
      const need = (typeof entry === "string") ? null : (Number(entry && entry.need) || 0);
      if (need == null || need <= 0) {
        if (produced < (Number(g.qty) || 0)) gateLimit = 0;
        return;
      }
      const total = need + fromStock;
      const perL = qty > 0 ? total / qty : total;
      const have = fromStock + produced;
      const covers = perL > 0 ? Math.floor(have / perL) : (have >= total ? qty : 0);
      gateLimit = Math.min(gateLimit, covers);
    });
  }
  let avail;
  if (src.prevKey) {
    // Брак при настройка на ТАЗИ операция „изяжда" толкова детайла от входа —
    // затова ги вадим от наличното (те са бракувани, не могат да се обработят).
    // Допълнителните бройки за тях се нарязват наново от първата операция.
    const brak = Number(t.brak) || 0;
    const up = map[src.prevKey];
    avail = Math.max(0, (up ? up.produced : 0) - prod - brak);
  } else {
    avail = Math.max(0, qty - prod);
  }
  // Гейтът ограничава ОБЩИЯ брой сглобени (gateLimit); вадим вече сглобеното.
  if (gateLimit !== Infinity) avail = Math.min(avail, Math.max(0, gateLimit - prod));
  return avail;
}

// Кои гейтни части реално още не са готови (за ясно съобщение „чака: …").
function erpFlowGatePending(t, map) {
  const src = t && t.source;
  if (!src || !Array.isArray(src.gate)) return [];
  const out = [];
  const tqty = Number(t && t.qty) || 0;
  src.gate.forEach(entry => {
    const k = (typeof entry === "string") ? entry : (entry && entry.key);
    const fromStock = (typeof entry === "string") ? 0 : (Number(entry && entry.stock) || 0);
    const per = (typeof entry === "object" && entry && entry.per != null) ? Number(entry.per) : null;
    const g = map[k];
    if (!g) return;
    const producedNow = Number(g.produced) || 0;
    const p = String(k).split("¦");
    if (per != null) {
      // Нужни части общо = per × брой възли; налични = склад + произведени.
      const totalParts = per * tqty;
      const haveParts = fromStock + producedNow;
      if (totalParts > 1e-9 && haveParts < totalParts - 1e-9) {
        out.push({ code: p[0] || "", operation: p[1] || "", produced: haveParts, qty: totalParts });
      }
      return;
    }
    // Стар формат.
    const need = (typeof entry === "string") ? null : (Number(entry && entry.need) || 0);
    const target = (need != null && need > 0) ? Math.min(need, Number(g.qty) || 0) : (Number(g.qty) || 0);
    if (target > 0 && producedNow < target) {
      out.push({ code: p[0] || "", operation: p[1] || "", produced: producedNow + fromStock, qty: target + fromStock });
    }
  });
  return out;
}

// Кодовете, чийто склад се води от екрана „Занитване" (nit.js): поточните им
// задачи движат САМО прогреса на заявката — заприходяването, влагането на
// части и материалите ги прави нит-отчетът (иначе става двойно: веднъж от
// жените в Занитване, втори път от Цехове/Мастер отчитане).
function erpNitManagedCode(code) {
  if (typeof NIT_STOCK_MAP === "undefined" || !code) return false;
  if (!erpNitManagedCode._set) {
    const s = new Set();
    Object.values(NIT_STOCK_MAP).forEach(m => { if (m && m.d) s.add(String(m.d)); if (m && m.l) s.add(String(m.l)); });
    if (typeof NIT_COMBINE !== "undefined") NIT_COMBINE.forEach(c => { if (c) { s.add(String(c.a)); s.add(String(c.b)); s.add(String(c.to)); } });
    // Операциите с избор на изделие (крака, крайни механизми) — също нит-управлявани.
    if (typeof NIT_PICK_RULES !== "undefined") Object.values(NIT_PICK_RULES).forEach(rules => Object.keys(rules || {}).forEach(c => s.add(String(c))));
    // Голите BOM-крака: нямат складов живот — потокът не бива да ги заприходява.
    if (typeof NIT_LEG_BOM_CODES !== "undefined") NIT_LEG_BOM_CODES.forEach(c => s.add(String(c)));
    erpNitManagedCode._set = s;
  }
  return erpNitManagedCode._set.has(String(code).trim());
}

// Заприходява готови детайли в Склад детайли (движение „заприходяване").
async function erpStockCredit(pid, qty, note, ref) {
  if (!pid || !(qty > 0)) return;
  try {
    await sb.from("product_movements").insert({ product_id: Number(pid), kind: "заприходяване", quantity: qty, ref: ref || "", note: note || "" });
  } catch (e) { console.error("stock credit", e); }
}

/* ---------- СКЛАДЪТ НИКОГА НА МИНУС (Данко, 17.12.2026) ----------
   Логиката на Данко: щом детайл се ВЛАГА или ПРОДАВА, значи е произведен —
   дори цехът да не го е отчел. Затова:
   1) erpAutoTopUp: преди запис на изписвания проверява ПРЕСНИТЕ наличности
      (v_product_stock) и за всяка позиция, която би отишла под нулата, първо
      заприходява липсващото („Авто-отчет при влагане“, ref autoprod:<ctx>).
   2) erpAutoEat: когато цехът ПОСЛЕ отчете производството, наличните
      авто-отчети се „изяждат“ с компенсираща корекция (ref autoeat:<ctx>),
      за да не се удвоят бройките. Следата остава: по autoprod:/autoeat:
      се вижда кой влага без отчет и колко.
   При грешка при четене/запис НЕ блокираме операцията — тя минава както
   досега (евентуалният минус се хваща после от „➖ Отрицателни наличности“). */
async function erpAutoTopUp(rows, ctxNote, ctxId) {
  const net = {};
  (rows || []).forEach(r => {
    if (!r || !r.product_id) return;
    net[r.product_id] = (net[r.product_id] || 0) + (Number(r.quantity) || 0);
  });
  const ids = Object.keys(net).filter(id => net[id] < 0).map(Number);
  if (!ids.length) return [];
  const stock = {};
  try {
    const res = await sb.from("v_product_stock").select("id,stock").in("id", ids);
    if (!res || res.error) return [];
    (res.data || []).forEach(r => { stock[r.id] = Number(r.stock) || 0; });
  } catch (e) { return []; }
  const ups = [];
  ids.forEach(pid => {
    const short = -net[pid] - Math.max(0, Number(stock[pid]) || 0);
    if (short > 0.000001) ups.push({
      product_id: Number(pid), kind: "заприходяване", quantity: Math.round(short * 1000) / 1000,
      ref: "autoprod:" + (ctxId || ""), note: "Авто-отчет при влагане — " + (ctxNote || "") });
  });
  if (!ups.length) return [];
  try {
    const ins = await sb.from("product_movements").insert(ups);
    if (ins && ins.error) return [];
  } catch (e) { return []; }
  return ups;
}

// Приспада наличните авто-отчети на детайл при реален отчет/връщане на qty
// бройки. Връща колко е приспаднато (0 при нищо/грешка). capRef (по избор):
// таван — изяжда се най-много колкото е авто-заприходено ТОЧНО по този ref
// (при корекция на отчет не бива да се ядат чужди авто-отчети).
async function erpAutoEat(pid, qty, ctxId, note, capRef) {
  if (!pid || !(qty > 0)) return 0;
  if (capRef) {
    try {
      const c = await sb.from("product_movements").select("quantity").eq("product_id", Number(pid)).eq("ref", capRef);
      if (!c || c.error) return 0;
      let own = 0; (c.data || []).forEach(r => { own += Number(r.quantity) || 0; });
      if (own <= 0) return 0;
      qty = Math.min(qty, own);
    } catch (err) { return 0; }
  }
  let avail = 0;
  try {
    const a = await sb.from("product_movements").select("quantity").eq("product_id", Number(pid)).like("ref", "autoprod:%");
    if (!a || a.error) return 0;
    let made = 0; (a.data || []).forEach(r => { made += Number(r.quantity) || 0; });
    if (made <= 0) return 0;
    const e = await sb.from("product_movements").select("quantity").eq("product_id", Number(pid)).like("ref", "autoeat:%");
    if (!e || e.error) return 0;
    let eaten = 0; (e.data || []).forEach(r => { eaten += Math.abs(Number(r.quantity) || 0); });
    avail = made - eaten;
  } catch (err) { return 0; }
  const eat = Math.min(avail, qty);
  if (!(eat > 0.000001)) return 0;
  try {
    const ins = await sb.from("product_movements").insert({
      product_id: Number(pid), kind: "корекция", quantity: -Math.round(eat * 1000) / 1000,
      ref: "autoeat:" + (ctxId || ""), note: note || "Приспаднат авто-отчет — цехът отчете производството" });
    if (ins && ins.error) return 0;
  } catch (err) { return 0; }
  return eat;
}

// Дялове на заявките от бройките [from, to) на споделена серия — по реда на
// заявките в source.orders (кумулативно по количествата им). Бройки над общото
// поръчано (свръхпроизводство) не се падат на никого — остават свободни.
function erpFlowOrderShares(src, from, to) {
  const out = [];
  let off = 0;
  ((src && src.orders) || []).forEach(o => {
    const q = Number(o && o.qty) || 0;
    if (!(q > 0)) return;
    const a = Math.max(from, off), b = Math.min(to, off + q);
    if (b > a) out.push({ sid: String(o.id), qty: b - a });
    off += q;
  });
  return out;
}

/* ---------- ✂ Разделяне на старите ОБЩИ серии (отпреди 29.08.2026) ----------
   Правилото „една задача = една заявка" (erpFlowApply) важи за пусканията след
   29.08.2026. Пуснатите ПРЕДИ това общи серии (еднакви детайли от няколко
   заявки в един ред) обаче си оставаха слети, докато заявките им не приключат.
   Тази функция ги разделя НА МЯСТО: за всяка заявка — собствена задача със
   собствено количество, а произведеното/заприходеното/вложеното се дели по реда
   на заявките (същият кумулативен модел като erpFlowOrderShares, който ползват
   мастерът и заприходяването). Свръхпроизведеното остава при последната заявка.
   Вика се при отваряне на „Планиране на производство" и е идемпотентна —
   работи само докато още има серии с 2+ заявки. */
async function erpFlowSplitSharedSeries() {
  // Заключване през app_config (id е първичен ключ → второто insert пада):
  // двама админи да не разделят едновременно. Застоял ключ (>10 мин) се чисти.
  try {
    const { data: lk } = await sb.from("app_config").select("updated_at").eq("id", "flow_split_lock").maybeSingle();
    if (lk) {
      if (String(lk.updated_at || "") > new Date(Date.now() - 10 * 60000).toISOString()) return { split: 0, series: 0, locked: true };
      await sb.from("app_config").delete().eq("id", "flow_split_lock");
    }
    const { error: lockErr } = await sb.from("app_config").insert({ id: "flow_split_lock", data: {}, updated_at: new Date().toISOString() });
    if (lockErr) return { split: 0, series: 0, locked: true };
  } catch (e) { return { split: 0, series: 0, locked: true }; }
  try {
    return await erpFlowSplitSharedSeriesRun();
  } finally {
    try { await sb.from("app_config").delete().eq("id", "flow_split_lock"); } catch (e) {}
  }
}

async function erpFlowSplitSharedSeriesRun() {
  const { data: rows, error } = await erpSelectAll("tasks", "id,data,done", "data->source->>flow", "true");
  if (error) return { error };
  const byKey = {};   // seriesKey -> ред (всички поточни серии)
  (rows || []).forEach(r => {
    const src = ((r.data || {}).source) || {};
    if (src.kind === "series" && src.seriesKey) byKey[src.seriesKey] = r;
  });
  // Общите серии: 2+ заявки с реално количество, не-архив.
  const sharedKeys = Object.keys(byKey).filter(k => {
    if (String(k).includes("¦арх:")) return false;
    const src = byKey[k].data.source || {};
    return (src.orders || []).filter(o => (Number(o && o.qty) || 0) > 0).length >= 2;
  });
  if (!sharedKeys.length) return { split: 0, series: 0 };

  // Свързани компоненти по prevKey/gate — веригата се дели ЦЯЛАТА, иначе
  // следващата операция би сочила ключ, който вече не съществува.
  const linkKeys = src => {
    const out = [];
    if (src.prevKey) out.push(src.prevKey);
    if (Array.isArray(src.gate)) src.gate.forEach(g => { const k = (typeof g === "string") ? g : (g && g.key); if (k) out.push(k); });
    return out;
  };
  const sharedSet = new Set(sharedKeys);
  const adj = {};
  sharedKeys.forEach(k => {
    linkKeys(byKey[k].data.source || {}).forEach(pk => {
      if (!sharedSet.has(pk)) return;
      (adj[k] = adj[k] || new Set()).add(pk);
      (adj[pk] = adj[pk] || new Set()).add(k);
    });
  });
  const seenK = new Set(); const comps = [];
  sharedKeys.forEach(k => {
    if (seenK.has(k)) return;
    const comp = [k]; seenK.add(k);
    for (let i = 0; i < comp.length; i++) [...(adj[comp[i]] || [])].forEach(n => { if (!seenK.has(n)) { seenK.add(n); comp.push(n); } });
    comps.push(comp);
  });
  // Колизия (целевият ключ вече съществува — не би трябвало): оставяме цялата
  // верига слята, вместо да омешаме две серии една в друга.
  const okComps = comps.filter(comp => comp.every(k => {
    const src = byKey[k].data.source || {};
    return (src.orders || []).every(o => !byKey[k + "¦зая:" + String(o && o.id)]);
  }));
  const splitting = new Set(); okComps.forEach(c => c.forEach(k => splitting.add(k)));
  if (!splitting.size) return { split: 0, series: 0 };

  // Препратка към делена серия → новият ключ носи заявката. Делена серия, която
  // НЕ включва тази заявка (частите ѝ са изцяло от склад — gateStock), остава
  // със стария ключ: след делението той не съществува и гейтът го чете като
  // „изцяло от склад, не ограничава" (erpFlowAvailable).
  const ren = (k, oid) => {
    if (!k || !splitting.has(k)) return k;
    const src = byKey[k].data.source || {};
    return (src.orderIds || []).some(x => String(x) === String(oid)) ? k + "¦зая:" + String(oid) : k;
  };
  // Дели брояч по реда на заявките (кумулативно, като erpFlowOrderShares);
  // излишъкът (свръхпроизводство / допълнителните бройки за брак) остава при
  // ПЪРВАТА заявка — тя запазва и оригиналния ред с брака и историята.
  const shares = (orders, n) => {
    n = Math.max(0, Number(n) || 0);
    let off = 0;
    const out = orders.map(o => {
      const q = Number(o && o.qty) || 0;
      const v = Math.max(0, Math.min(n, off + q) - Math.min(n, off));
      off += q; return v;
    });
    const used = out.reduce((s, x) => s + x, 0);
    if (n > used && out.length) out[0] += n - used;
    return out;
  };
  // Дял на всяка заявка от „части от склад" на гейт: запомненият ѝ принос
  // (gateStock), а за съвсем стари серии без него — кумулативно по нуждите.
  const gateStockShares = (g, orders) => {
    if (orders.some(o => o && o.gateStock && o.gateStock[g.key] != null))
      return orders.map(o => (o && o.gateStock && Number(o.gateStock[g.key])) || 0);
    const per = (g && g.per != null) ? Number(g.per) : null;
    let left = Math.max(0, Number(g && g.stock) || 0);
    const out = orders.map(o => {
      const w = Math.max(0, (Number(o && o.qty) || 0) * (per != null ? per : 1));
      const v = Math.min(left, w); left -= v; return v;
    });
    if (left > 0 && out.length) out[out.length - 1] += left;
    return out;
  };

  // Резервно копие на пипаните редове (последното делене), после делим.
  const backupRows = [];
  okComps.forEach(comp => comp.forEach(k => backupRows.push({ id: byKey[k].id, data: byKey[k].data, done: byKey[k].done })));
  try { await sb.from("app_config").upsert({ id: "flow_split_backup", data: { when: new Date().toISOString(), rows: backupRows }, updated_at: new Date().toISOString() }); } catch (e) {}

  let seriesN = 0, taskN = 0;
  for (const comp of okComps) {
    const updates = [], inserts = [], moveJobs = [];
    for (const k of comp) {
      const r = byKey[k];
      const d = r.data, src = d.source || {};
      // Принос с 0 бройки (изцяло нетнат от склада) не ражда празна задача.
      const orders = (src.orders || []).filter(o => (Number(o && o.qty) || 0) > 0);
      const prodSh = shares(orders, d.produced);
      const stockSh = shares(orders, src.stocked);
      const consSh = shares(orders, src.consumedUnits);
      const matSh = shares(orders, src.matConsumed);
      const totalQ = orders.reduce((s, o) => s + (Number(o && o.qty) || 0), 0);
      // Количество НАД сумата на заявките (напр. +N бр. за брак при настройка,
      // вдигнати върху първата операция) — остава при първия ред, при брака.
      const extraQty = Math.max(0, (Number(d.qty) || 0) - totalQ);
      const splitRows = orders.map((o, i) => {
        const oid = String(o.id);
        const nd = { ...d };
        nd.client = o.client || "";
        nd.due = o.due || "";
        nd.qty = (Number(o.qty) || 0) + (i === 0 ? extraQty : 0);
        nd.produced = prodSh[i];
        nd.files = (d.files || []).slice();
        // Историята (вписвания на служителите), планът за смяната и бракът при
        // настройка не могат да се разделят по заявки — остават при първата,
        // за да не се броят двойно в отчетите.
        if (i > 0) { nd.logs = []; delete nd.plan; delete nd.brak; delete nd.brakNeed; delete nd.brakLog; delete nd.brakReqs; }
        const gate = (Array.isArray(src.gate) && src.gate.length)
          ? src.gate.map(g => {
              if (typeof g === "string") return ren(g, oid);
              const ng = { key: ren(g.key, oid) };
              if (g.per !== undefined) ng.per = g.per;
              // Стар формат {key, need, stock}: need е за цялата серия — дели се
              // пропорционално на количествата (perL = (need+stock)/qty остава верен).
              if (g.need !== undefined) ng.need = (Number(d.qty) || 0) > 0 ? (Number(g.need) || 0) * nd.qty / Number(d.qty) : g.need;
              ng.stock = gateStockShares(g, orders)[i];
              return ng;
            })
          : src.gate;
        nd.source = {
          ...src,
          seriesKey: k + "¦зая:" + oid,
          prevKey: src.prevKey ? ren(src.prevKey, oid) : null,
          gate,
          orders: [o],
          orderIds: [oid],
          stocked: stockSh[i],
          consumedUnits: consSh[i],
          matConsumed: matSh[i],
        };
        return nd;
      });
      // Първата заявка остава на СЪЩИЯ ред (пази въпросите/съобщенията по id
      // и складовите движения prod:/consume:/matprod:, които сочат този id);
      // останалите са нови редове.
      updates.push({ id: r.id, data: splitRows[0] });
      for (let i = 1; i < splitRows.length; i++) inserts.push(splitRows[i]);
      if (!((typeof erpNitManagedCode === "function") && erpNitManagedCode(d.code))) {
        moveJobs.push({ origId: r.id, seriesKeys: splitRows.map(x => x.source.seriesKey), stockSh, consSh, matSh });
      }
      seriesN++; taskN += splitRows.length;
    }
    // 1) Първо свиваме оригиналните редове (ако нещо падне после, липсват
    //    приноси — оправя се с пре-пускане на заявката; обратният ред би
    //    ДУБЛИРАЛ количества при повторно делене).
    for (let i = 0; i < updates.length; i += 10) {
      const part = updates.slice(i, i + 10);
      const res = await Promise.all(part.map(u => {
        const qty = Number(u.data.qty) || 0, prod = Number(u.data.produced) || 0;
        return sb.from("tasks").update({ data: u.data, done: qty > 0 && prod >= qty, updated_at: new Date().toISOString() }).eq("id", u.id);
      }));
      const bad = res.find(x => x && x.error);
      if (bad) return { error: bad.error, series: seriesN, split: taskN };
    }
    // 2) Новите редове на останалите заявки (с id-та за пренасочването на движенията).
    const insById = {};   // seriesKey -> ново id
    if (inserts.length) {
      const { data: ins, error: insErr } = await sb.from("tasks")
        .insert(inserts.map(dd => ({ data: dd, done: (Number(dd.qty) || 0) > 0 && (Number(dd.produced) || 0) >= (Number(dd.qty) || 0) })))
        .select("id,data");
      if (insErr) return { error: insErr, series: seriesN, split: taskN };
      (ins || []).forEach(row => { const sk = row.data && row.data.source && row.data.source.seriesKey; if (sk) insById[sk] = row.id; });
    }
    // 3) Складовите движения по стария ред (prod:/consume:/matprod: и
    //    поправките им) се разнасят по новите редове със същите дялове, за да
    //    сочи всяко движение СВОЯТА задача (изтеглянето на заявка трие/възстановява
    //    по тези ref-ове — erpFlowDropSeries). Първият ред поема закръгленията.
    for (const job of moveJobs) {
      const ids = job.seriesKeys.map((sk, i) => (i === 0 ? job.origId : insById[sk])).filter(x => x != null);
      if (ids.length !== job.seriesKeys.length) continue;   // не всички редове са налице — не пипаме движенията
      const buckets = [
        { tbl: "product_movements", idCol: "product_id", pref: "prod:", w: job.stockSh },
        { tbl: "product_movements", idCol: "product_id", pref: "prodfix:", w: job.stockSh },
        { tbl: "product_movements", idCol: "product_id", pref: "consume:", w: job.consSh },
        { tbl: "product_movements", idCol: "product_id", pref: "consumefix:", w: job.consSh },
        { tbl: "stock_movements", idCol: "material_id", pref: "matprod:", w: job.matSh },
        { tbl: "stock_movements", idCol: "material_id", pref: "matfix:", w: job.matSh },
      ];
      for (const b of buckets) {
        const wSum = b.w.reduce((s, x) => s + x, 0);
        if (!(wSum > 0)) continue;                    // няма какво да се дели — всичко остава при първия
        try {
          const oldRef = b.pref + job.origId;
          const { data: mv, error: mvErr } = await sb.from(b.tbl).select("*").eq("ref", oldRef);
          if (mvErr || !mv || !mv.length) continue;
          const byPid = {};
          mv.forEach(m => {
            const g = byPid[m[b.idCol]] || (byPid[m[b.idCol]] = { total: 0, kind: m.kind, note: m.note || "" });
            g.total += Number(m.quantity) || 0;
          });
          const fresh = [];
          Object.keys(byPid).forEach(pid => {
            const g = byPid[pid];
            let rest = g.total;
            for (let i = 1; i < ids.length; i++) {
              const q = g.total * (b.w[i] / wSum);
              if (q) { fresh.push({ [b.idCol]: Number(pid), kind: g.kind, quantity: q, ref: b.pref + ids[i], note: g.note }); rest -= q; }
            }
            if (rest) fresh.push({ [b.idCol]: Number(pid), kind: g.kind, quantity: rest, ref: oldRef, note: g.note });
          });
          const { error: delErr } = await sb.from(b.tbl).delete().eq("ref", oldRef);
          if (delErr) continue;
          if (fresh.length) {
            const { error: insErr2 } = await sb.from(b.tbl).insert(fresh);
            if (insErr2) {   // връщаме старите редове, за да не изчезнат движения
              try { await sb.from(b.tbl).insert(mv.map(m => { const c = { ...m }; delete c.id; return c; })); } catch (e2) {}
              console.error("split moves", insErr2);
            }
          }
        } catch (e) { console.error("split moves", e); }
      }
    }
  }
  // 4) Единични серии, чиито гейтове/prevKey сочат делен ключ (напр. сглобяване
  //    на ЕДНА заявка, чакащо части от обща серия) — пренасочваме ги към дела
  //    на своята заявка, иначе гейтът им увисва на несъществуващ ключ.
  const fixJobs = [];
  (rows || []).forEach(r => {
    const d = r.data || {}, src = d.source || {};
    if (src.kind !== "series" || !src.seriesKey || splitting.has(src.seriesKey)) return;
    const oid = String((src.orderIds && src.orderIds[0]) || "");
    if (!oid) return;
    let changed = false;
    if (src.prevKey && splitting.has(src.prevKey)) {
      const nk = ren(src.prevKey, oid);
      if (nk !== src.prevKey) { src.prevKey = nk; changed = true; }
    }
    if (Array.isArray(src.gate)) {
      src.gate = src.gate.map(g => {
        const k = (typeof g === "string") ? g : (g && g.key);
        if (!k || !splitting.has(k)) return g;
        const nk = ren(k, oid);
        if (nk === k) return g;
        changed = true;
        return (typeof g === "string") ? nk : { ...g, key: nk };
      });
    }
    if (changed) fixJobs.push(() => sb.from("tasks").update({ data: d, updated_at: new Date().toISOString() }).eq("id", r.id));
  });
  for (let i = 0; i < fixJobs.length; i += 10) await Promise.all(fixJobs.slice(i, i + 10).map(f => f()));
  return { series: seriesN, split: taskN };
}

// Собственият заприходен и все още неизконсумиран напредък на заявка, по
// детайли: делът ѝ от заприходеното (source.stocked на последните операции)
// минус дела ѝ от вложеното при нейните сглобявания (consumes), ограничен до
// реалната наличност. Ползва се при ПРЕ-пускане (erpFlowApply, стъпка 0г), за
// да не се нетнат повторно бройки, които задачите вече отчитат като свършени.
function erpFlowOwnStockedLeft(rows, sampleId, avail) {
  const sid = String(sampleId);
  const stocked = {}, cons = {};
  (rows || []).forEach(r => {
    const d = r.data || {}, src = d.source || {};
    if (src.kind !== "series" || src.stock) return;   // „за склад" трупа свободна наличност — нетва се нормално
    if (!(src.orders || []).some(o => String(o.id) === sid)) return;
    const myShare = n => erpFlowOrderShares(src, 0, Number(n) || 0)
      .reduce((s, x) => s + (String(x.sid) === sid ? x.qty : 0), 0);
    if (src.last && src.pid) {
      const st = myShare(src.stocked);
      if (st > 0) stocked[src.pid] = (Number(stocked[src.pid]) || 0) + st;
    }
    if (Array.isArray(src.consumes) && src.consumes.length) {
      const cu = myShare(src.consumedUnits);
      if (cu > 0) src.consumes.forEach(c => {
        const pid = Number(c && c.pid) || 0, use = (Number(c && c.per) || 0) * cu;
        if (pid && use > 0) cons[pid] = (Number(cons[pid]) || 0) + use;
      });
    }
  });
  const out = {};
  Object.keys(stocked).forEach(pid => {
    const left = Math.min(Math.max(0, stocked[pid] - (Number(cons[pid]) || 0)), Math.max(0, Number(avail && avail[pid]) || 0));
    if (left > 0) out[pid] = left;
  });
  return out;
}

// Добавя (sign +1) или маха (sign −1) резервирани бройки в кръстосаното нетване
// (app_config → flow_netting). Чете СВЕЖО и пипа само подадените заявки — да не
// затрие резервация, записана междувременно от пускане на друга заявка.
async function erpNettingBump(shares, pid, sign) {
  if (!shares || !shares.length || !pid) return;
  const key = String(pid);
  const { data } = await sb.from("app_config").select("data").eq("id", "flow_netting").maybeSingle();
  const byOrder = (data && data.data && data.data.byOrder) || {};
  shares.forEach(s => {
    const m = byOrder[s.sid] || (byOrder[s.sid] = {});
    const v = (Number(m[key]) || 0) + sign * s.qty;
    if (v > 0) m[key] = v; else delete m[key];
    if (!Object.keys(m).length) delete byOrder[s.sid];
  });
  await sb.from("app_config").upsert({ id: "flow_netting", data: { byOrder }, updated_at: new Date().toISOString() });
}

/* Атомарно „заявяване" на поточен брояч (stocked / consumedUnits /
   matConsumed): чете СВЕЖИЯ ред от базата и вдига брояча с УСЛОВЕН запис —
   минава само ако в базата още стои старата стойност. Така само ЕДИН клиент
   печели делтата; другият вижда 0 и не пипа склада. Без това мастер вълната
   на офиса и авто-отчетът на цехов таблет смятаха ЕДНА И СЪЩА делта от свои
   снимки и заприходяваха/изписваха ДВОЙНО (по два реда „+350" за един отчет).
   Връща спечелената делта (0 = друг клиент изпревари или няма ново). */
async function erpFlowClaimCounter(taskId, field, target) {
  try {
    const { data: row, error } = await sb.from("tasks").select("id,data").eq("id", taskId).maybeSingle();
    if (error || !row || !row.data || !row.data.source) return 0;
    const raw = row.data.source[field];
    const cur = Number(raw) || 0;
    const delta = (Number(target) || 0) - cur;
    if (delta <= 0) return 0;
    const d = row.data;
    d.source[field] = Number(target) || 0;
    let q = sb.from("tasks").update({ data: d, updated_at: new Date().toISOString() }).eq("id", taskId);
    q = (raw == null) ? q.is("data->source->>" + field, null) : q.eq("data->source->>" + field, String(raw));
    const { data: upd, error: e2 } = await q.select("id");
    if (e2 || !upd || !upd.length) return 0;   // друг клиент изпревари — той прави движението
    return delta;
  } catch (e) { return 0; }
}

// След отчитане на ПОСЛЕДНАТА операция на детайл/възел — вкарва ВСИЧКОТО
// произведено в Склад детайли. Изписва се после при сглобяване на родителя
// (erpFlowConsume) или при Продажба. Идемпотентно чрез source.stocked,
// заявен АТОМАРНО (erpFlowClaimCounter) — само един клиент заприходява.
async function erpFlowStockIn(t) {
  const src = t && t.source;
  if (!src || !src.flow || !src.last || !src.pid) return;
  if (erpNitManagedCode(t.code)) return;   // складът на този код се води от Занитване
  const produced = Number(t.produced) || 0;
  if (produced - (Number(src.stocked) || 0) <= 0) return;
  const delta = await erpFlowClaimCounter(t.id, "stocked", produced);
  src.stocked = produced;   // локален синхрон (и при загубена заявка — чужд клиент я пое)
  if (delta <= 0) return;
  await erpStockCredit(src.pid, delta, "Производство · " + (t.code || t.product || ""), "prod:" + t.id);
  // Цехът отчете: наличните авто-отчети за този детайл се приспадат, за да
  // не се удвоят бройките (влагането/продажбата вече ги е самозаприходила).
  try { await erpAutoEat(src.pid, delta, t.id); } catch (e) {}
  // Готовото изделие на ЗАЯВКА стои на рафта ПАЗЕНО за нея до продажбата —
  // дозаключваме заприходеното към резервацията ѝ (кръстосано нетване). Иначе
  // следваща заявка го вижда „свободно" в Склад детайли и го нетва повторно,
  // а при продажбата на първата складът излиза на минус. „Производство за
  // склад" (src.stock) нарочно трупа свободна наличност — него не го пазим.
  if (src.toStock && !src.stock) {
    try { await erpNettingBump(erpFlowOrderShares(src, produced - delta, produced), src.pid, +1); }
    catch (e) { console.error("stock-in netting", e); }   // изравнява се при повторно пускане на заявката
  }
}

// При отчитане на СГЛОБЯВАЩАТА операция — изписва вложените части от Склад
// детайли (толкова, колкото сглобени бройки × бройка за 1 родител). Така
// произведените части не се трупат: влизат при производство, излизат при
// сглобяване. Идемпотентно чрез source.consumedUnits (изписваме само делтата).
async function erpFlowConsume(t) {
  const src = t && t.source;
  if (!src || !src.flow || !Array.isArray(src.consumes) || !src.consumes.length) return;
  if (erpNitManagedCode(t.code)) return;   // влагането на частите го прави нит-отчетът
  const produced = Number(t.produced) || 0;
  if (produced - (Number(src.consumedUnits) || 0) <= 0) return;
  const delta = await erpFlowClaimCounter(t.id, "consumedUnits", produced);   // атомарно — без двойно влагане
  src.consumedUnits = produced;
  if (delta <= 0) return;
  const rows = [];
  src.consumes.forEach(c => {
    const pid = Number(c && c.pid) || 0;
    const use = (Number(c && c.per) || 0) * delta;
    if (pid && use > 0) rows.push({ product_id: pid, kind: "изписване", quantity: -use, ref: "consume:" + t.id, note: "Вложен в " + (t.code || t.product || "") });
  });
  if (rows.length) {
    // Складът никога на минус: недостигащите части се авто-заприходяват.
    try { await erpAutoTopUp(rows, "вложени в " + (t.code || t.product || ""), t.id); } catch (e) {}
    try { await sb.from("product_movements").insert(rows); } catch (e) { console.error("consume", e); }
  }
}

// При отчитане на РЯЗАНЕТО (първата операция) — изписва материала от склад
// материали (нарязани бройки × материал за 1 бр.). Материалът вече не излиза при
// пускане, а точно колкото е нарязано. Идемпотентно чрез source.matConsumed.
async function erpFlowMaterialConsume(t) {
  const src = t && t.source;
  if (!src || !src.flow || !Array.isArray(src.materials) || !src.materials.length) return;
  if (erpNitManagedCode(t.code)) return;   // нитовете/шайбите ги изписва нит-отчетът
  const produced = Number(t.produced) || 0;
  if (produced - (Number(src.matConsumed) || 0) <= 0) return;
  const delta = await erpFlowClaimCounter(t.id, "matConsumed", produced);   // атомарно — без двойно изписване
  src.matConsumed = produced;
  if (delta <= 0) return;
  const rows = [];
  src.materials.forEach(m => {
    const mid = Number(m && m.mid) || 0;
    const use = (Number(m && m.per) || 0) * delta;
    if (mid && use > 0) rows.push({ material_id: mid, kind: "изписване", quantity: -use, ref: "matprod:" + t.id, note: "Вложен в " + (t.code || t.product || "") });
  });
  if (rows.length) { try { await sb.from("stock_movements").insert(rows); } catch (e) { console.error("mat consume", e); } }
}

/* ---------- ОТКАТ при поправка на сгрешен отчет ----------
   Когато отчетено количество се коригира НАДОЛУ (напр. 321 вместо 21), вече
   направените движения трябва да се върнат: заприходеното в Склад детайли, а
   при сглобяване/рязане — вложените части и материали. Броячите (stocked,
   consumedUnits, matConsumed) се смъкват до новото произведено. */
async function erpFlowRollback(t) {
  const src = t && t.source;
  if (!src || !src.flow) return { stock: 0, parts: 0, mats: 0 };
  const produced = Math.max(0, Number(t.produced) || 0);
  const out = { stock: 0, parts: 0, mats: 0 };
  const nit = (typeof erpNitManagedCode === "function") && erpNitManagedCode(t.code);
  // 1) Заприходено в Склад детайли (последна операция) — връщаме излишното.
  if (src.last && src.pid && !nit) {
    const back = (Number(src.stocked) || 0) - produced;
    if (back > 0) {
      try {
        await sb.from("product_movements").insert({
          product_id: Number(src.pid), kind: "изписване", quantity: -back,
          ref: "prodfix:" + t.id, note: "Корекция на отчет · " + (t.code || t.product || ""),
        });
        // Смъкваме и резервацията на заявките за върнатите бройки — симетрично
        // на дозаключването при заприходяване (erpFlowStockIn).
        if (src.toStock && !src.stock && typeof erpNettingBump === "function") {
          try { await erpNettingBump(erpFlowOrderShares(src, produced, produced + back), src.pid, -1); } catch (e) {}
        }
        src.stocked = produced; out.stock = back;
      } catch (e) { console.error("rollback stock", e); }
    }
  }
  // 2) Вложени части при сглобяване — връщаме ги в Склад детайли.
  if (Array.isArray(src.consumes) && src.consumes.length && !nit) {
    const back = (Number(src.consumedUnits) || 0) - produced;
    if (back > 0) {
      const rows = [];
      src.consumes.forEach(c => {
        const pid = Number(c && c.pid) || 0, use = (Number(c && c.per) || 0) * back;
        if (pid && use > 0) rows.push({ product_id: pid, kind: "заприходяване", quantity: use, ref: "consumefix:" + t.id, note: "Корекция на отчет · върнат от " + (t.code || t.product || "") });
      });
      if (rows.length) {
        try { await sb.from("product_movements").insert(rows); out.parts = rows.length; } catch (e) { console.error("rollback consume", e); }
        // Върнати вложени части: приспадаме само каквото СЪЩАТА задача е
        // авто-заприходила (capRef) — чужди авто-отчети не се пипат.
        for (const row of rows) { try { await erpAutoEat(row.product_id, row.quantity, "fix" + t.id, "Приспаднат авто-отчет — коригиран отчет", "autoprod:" + t.id); } catch (e) {} }
      }
      src.consumedUnits = produced;
    }
  }
  // 3) Вложен материал при рязане — връщаме го в Склад материали.
  if (Array.isArray(src.materials) && src.materials.length && !nit) {
    const back = (Number(src.matConsumed) || 0) - produced;
    if (back > 0) {
      const rows = [];
      src.materials.forEach(m => {
        const mid = Number(m && m.mid) || 0, use = (Number(m && m.per) || 0) * back;
        if (mid && use > 0) rows.push({ material_id: mid, kind: "входящ", quantity: use, ref: "matfix:" + t.id, note: "Корекция на отчет · върнат от " + (t.code || t.product || "") });
      });
      if (rows.length) { try { await sb.from("stock_movements").insert(rows); out.mats = rows.length; } catch (e) { console.error("rollback mat", e); } }
      src.matConsumed = produced;
    }
  }
  return out;
}

// Жив списък „необходими материали" — сумира оставащата нужда за материал по
// ВСИЧКИ активни поточни задачи (за 1-ва операция) и вади наличното. Показва
// колко трябва да се купи. rows от erpFlowMatNeeded(TASKS).
function erpFlowMatNeeded(tasks) {
  const need = {};   // material_id -> оставаща нужда
  (tasks || []).forEach(t => {
    const src = t && t.source;
    if (t && t.closed) return;   // закрит ред — не иска материал
    if (!src || !src.flow || !Array.isArray(src.materials) || !src.materials.length) return;
    const remaining = Math.max(0, (Number(t.qty) || 0) - (Number(t.produced) || 0));
    if (remaining <= 0) return;
    src.materials.forEach(m => {
      const mid = Number(m && m.mid) || 0;
      if (!mid) return;
      need[mid] = (need[mid] || 0) + (Number(m && m.per) || 0) * remaining;
    });
  });
  return Object.keys(need).map(mid => {
    const m = (ERP.matById && ERP.matById[mid]) || {};
    const q = need[mid], have = Math.max(0, Number(m.stock) || 0);
    return { mid: Number(mid), code: m.code || "", name: m.name || "", unit: m.unit || "", need: q, have, buy: Math.max(0, q - have) };
  }).sort((a, b) => b.buy - a.buy || String(a.name).localeCompare(String(b.name), "bg"));
}

// Пуска детайл за производство ЗА СКЛАД (без заявка). Минава по цеховете и щом
// последната операция се отчете, готовите бройки влизат в Склад детайли.
async function erpProduceToStock(productId, qty, opts) {
  if (typeof produceAllowed === "function" && !produceAllowed()) { alert("Пускането в производство към момента е позволено само на Данко и Григор."); return { error: true }; }
  try { await erpEnsureLoaded(); } catch (e) { alert("Грешка при зареждане на ЕРП: " + (e.message || e)); return { error: true }; }
  const p = ERP.prodById[productId] || {};
  const q = erpToNum(qty) || 0;
  if (!(q > 0)) { alert("Въведи брой по-голям от 0."); return { error: true }; }
  const pre = erpFlowSteps({ erpProductId: productId, erpQty: q }, { toStockTop: true, noNetTop: true });
  if (!pre.steps.length) {
    alert((pre.missing && pre.missing.length)
      ? `Не мога да го пусна — липсват детайли без рецепта:\n` + pre.missing.map(m => `• ${m.code ? m.code + " " : ""}${m.name}`).join("\n")
      : "Този детайл няма рецепта с операции — не може да се пусне.");
    return { error: true };
  }
  const sid = "stock-" + productId + "-" + Date.now();
  const res = await erpFlowApply({
    clientName: (opts && opts.clientName) || "ЗА СКЛАД", deadline: "", sampleId: sid, sampleType: "stock",
    orderNo: (opts && opts.orderNo) || ((p.code || "") + " за склад"), toStock: true,
  }, [{ productId, qty: q }]);
  // Номерът на веригата се връща — така викащият може да намери задачите ѝ
  // (напр. ПЪЛНЕЖ отбелязва вече свършената първа операция).
  return Object.assign({ sampleId: sid }, res || {});
}

// Изтегля мострата/поръчката от производство: маха задачите ѝ по цеховете
// (връща взетите от склад детайли); остава като чакаща (без production).
async function erpWithdrawProduction(s) {
  if (!s || !s.id) return;
  if (!confirm(`Да изтегля ли „${s.erpProductName || s.clientName || ""}" от производство?\nЗадачите по цеховете ще се премахнат; взетите от склад детайли се връщат.`)) return;
  try {
    if (typeof erpFlowRemoveOrder === "function") await erpFlowRemoveOrder(s.id);
    else await sb.from("tasks").delete().eq("data->source->>sampleId", String(s.id));
  } catch (e) { alert("Грешка при изтегляне: " + (e.message || e)); return; }
  s.production = null;
  touch(s);
  erpRenderOrderPanel(s);
  alert("Изтеглено от производство.");
}

async function erpProduce(s) {
  if (typeof produceAllowed === "function" && !produceAllowed()) { alert("Пускането в производство към момента е позволено само на Данко и Григор."); return; }
  try { await erpEnsureLoaded(); }
  catch (e) { alert("Грешка при зареждане на ЕРП: " + (e.message || e)); return; }
  if (!s.erpProductId) { alert("Първо свържи продукт от ЕРП."); return; }

  const qty = erpToNum(s.erpQty) || 1;
  const { steps, external, missing } = erpFlowSteps({ erpProductId: s.erpProductId, erpQty: qty });
  const missTxt = (missing && missing.length)
    ? `\n\n⚠ ЛИПСВАЩИ ДЕТАЙЛИ (нямат рецепта с операции и не са на склад):\n`
      + missing.map(m => `• ${m.code ? m.code + " " : ""}${m.name}: нужни ${erpNum(m.qty)} бр.`).join("\n")
      + `\n\nСглобяването НЯМА да се пусне, докато тези детайли нямат рецепта или наличност в склада.`
    : "";
  if (!steps.length) {
    alert((missing && missing.length)
      ? `Не мога да пусна това изделие — детайлите му нямат рецепта с операции и не са на склад.${missTxt}`
      : "Няма операции за пускане. Проверете дали продуктът има рецепта с операции и дали операциите са насочени към цех (таб Операции → Цех).");
    return;
  }
  const already = s.production && s.production.count;
  let msg = `Ще пусна ПОТОЧНО производство за „${s.erpProductName}" × ${erpNum(qty)} бр.\n\n`
    + `Всяка операция получава детайлите постепенно — колкото са отчетени в предния цех, толкова минават нататък. Еднакви детайли от няколко поръчки се обединяват в СЕРИЯ.`;
  if (external.length) msg += `\n\n${external.length} външни операции (напр. поцинковане) са за подизпълнител.`;
  msg += missTxt;
  msg += `\n\n📦 Материалите за производството ще се изпишат от склад материали.`;
  msg += `\n📥 Готовите детайли ще се заприходят в Склад детайли (после ги изписваш с „Създай продажба").`;
  if (already) msg += `\n\n⚠ Вече има пуснато производство за тази поръчка. Ще обновя дела ѝ.`;
  if (!confirm(msg)) return;

  const res = await erpFlowApply({
    clientName: s.clientName || "", deadline: s.deadline || "", sampleId: s.id,
    sampleType: s.type || "order", orderNo: s.ourNo || s.no || "", stockTop: true,
  }, [{ productId: s.erpProductId, qty }]);
  if (res.error) { alert("Грешка при пускане: " + (res.error.message || res.error)); return; }

  const fs = res.fromStock || [];
  s.production = { at: new Date().toISOString(), count: res.seriesCount, flow: true, external: external.length, fromStock: fs.length, stockCover: fs };
  touch(s);
  erpRenderOrderPanel(s);
  const miss = res.missing || [];
  const matShort = res.materialsShort || [];
  // Всичко е налично от склада — няма какво да се произвежда.
  if (res.seriesCount === 0 && !miss.length) {
    const wipTotal = fs.reduce((s, f) => s + (Number(f.wip) || 0), 0);
    alert((wipTotal
        ? `⏳ Нищо ново не се пуска в цех — количествата са покрити, но ${erpNum(wipTotal)} бр. се ОЧАКВАТ от текущо „Производство за склад" (още в цех).\n`
        : `✅ Всичко е налично в Склад детайли — няма какво да се произвежда.\n`)
      + (fs.length ? `\n📦 Покрито от склад:\n` + fs.map(f => `• ${f.code ? f.code + " " : ""}${f.name}: ${erpNum(f.qty)} бр.${f.wip ? ` (⏳ ${erpNum(f.wip)} бр. от тях идват от „Производство за склад" — още в цех)` : ""}` ).join("\n") + `\n` : "")
      + (wipTotal ? `\nИзчакай складовите вериги (виж Цехове; „🔧 Пусни заседнали вериги" при засечка).` : `\nПоръчката е готова за продажба — натисни „🧾 Създай продажба".`));
    return;
  }
  alert(`Готово! Пуснах поточно производство (${res.seriesCount} операции).\n`
    + `Всяка следваща операция приема детайлите постепенно, колкото са отчетени в предната.`
    + `\n\n📥 Като се отчете последната операция, готовите детайли влизат в Склад детайли. После натисни „🧾 Създай продажба", за да ги изпишеш с продажба.`
    + (fs.length ? `\n\n📦 Взети от склад (не се пускат в цех):\n` + fs.map(f => `• ${f.code ? f.code + " " : ""}${f.name}: ${erpNum(f.qty)} бр.${f.wip ? ` (⏳ ${erpNum(f.wip)} бр. от тях идват от „Производство за склад" — още в цех)` : ""}`).join("\n") : "")
    + (matShort.length ? `\n\n⚠ НЯМА ДА СТИГНЕ МАТЕРИАЛ (виж таб „⚠ Липсващи материали"):\n` + matShort.map(m => `• ${m.code ? m.code + " " : ""}${m.name}: нужно ${erpNum(m.need)}, налично ${erpNum(m.have)} ${m.unit || ""}`).join("\n") : "")
    + (miss.length ? `\n\n⚠ Сглобяването НЕ е пуснато — липсват детайли без рецепта/наличност:\n` + miss.map(m => `• ${m.code ? m.code + " " : ""}${m.name}: ${erpNum(m.qty)} бр.`).join("\n") : "")
    + (external.length ? `\n\n(${external.length} външни операции са за подизпълнител.)` : ""));
  if (typeof erpUpdateMissingBadge === "function") erpUpdateMissingBadge();   // осветяваме таба, ако липсва материал
}

// Създава чернова Продажба от произведена нестандартна поръчка. Готовият детайл
// (вече заприходен в Склад детайли) се ИЗПИСВА с продажбата (writeoffKind:"detail"),
// без да се разбива рецептата — материалите вече са изписани при производството.
async function erpSaleFromProduction(s) {
  try { await erpEnsureLoaded(); }
  catch (e) { alert("Грешка при зареждане на ЕРП: " + (e.message || e)); return; }
  if (!s.erpProductId) { alert("Първо свържи продукт от ЕРП."); return; }
  if (typeof erpRenderSaleForm !== "function") { alert("Модулът Продажби не е зареден."); return; }

  const qty = erpToNum(s.erpQty) || 1;
  const today = new Date().toISOString().slice(0, 10);
  const p = ERP.prodById[s.erpProductId] || {};
  const ple = (typeof erpPriceListEntry === "function") ? erpPriceListEntry(s.clientId, s.clientName, s.erpProductId) : null;
  const name = (ple && ple.cname) ? ple.cname : (s.erpProductName || p.name || "");
  const unitPrice = (ple && erpToNum(ple.price) > 0) ? erpToNum(ple.price) : "";
  const orderNo = s.ourNo || s.no || "";
  erpRenderSaleForm({
    saleNo: (typeof erpNextSaleNo === "function") ? erpNextSaleNo() : "",
    clientName: s.clientName || "", clientId: s.clientId || null,
    clientVat: "", clientCity: "", clientStreet: "", clientCountry: "BG",
    date: today, taxDate: today, paymentMethod: "По банков път", currency: "EUR", vatRate: 20,
    note: orderNo ? ("По нестандартна поръчка №" + orderNo) : "",
    posted: false, fromOrderId: s.id,
    lines: [{
      itemKind: "product", writeoffKind: "detail", refId: s.erpProductId,
      code: s.erpProductCode || p.code || "", name, ourName: p.name || s.erpProductName || "",
      unit: "бр.", qty, unitPrice,
    }],
  });
}

/* ---------- Проследяване на напредъка ---------- */
// Извлича поточните серии, в които участва дадена поръчка (по orderIds).
async function erpFlowTasksFor(sampleId) {
  const sid = String(sampleId);
  const { data, error } = await erpSelectAll("tasks", "id,data,done", "data->source->>flow", "true");
  if (error) return { rows: [], error };
  const rows = (data || []).filter(r => {
    const src = r.data && r.data.source;
    return src && src.kind === "series" && (src.orderIds || []).map(String).includes(sid);
  });
  return { rows, error: null };
}

// Преглед ПРЕДИ изтегляне от производство: какво ОСТАВА в склада (готовото,
// вече заприходено) и каква отчетена, но НЕдовършена работа ще се анулира.
// shared = задачи в серии, споделени с други заявки — изработеното по тях
// остава и се зачита на останалите заявки (виж erpFlowRemoveOrder).
async function erpFlowWithdrawPreview(sampleId) {
  const sid = String(sampleId);
  const { rows, error } = await erpFlowTasksFor(sid);
  if (error) return { keep: [], lose: [], shared: 0, error };
  const sole = [], out = { keep: [], lose: [], shared: 0, error: null };
  rows.forEach(r => {
    const src = (r.data || {}).source || {};
    if ((src.orders || []).length > 1) out.shared++; else sole.push(r);
  });
  const stockedBy = erpFlowChainStocked(sole);
  sole.forEach(r => {
    const d = r.data || {}, src = d.source || {};
    const st = Number(stockedBy[r.id]) || 0;
    if (src.last && st > 0) out.keep.push({ code: d.code || d.product || "", qty: st });
    const lost = (Number(d.produced) || 0) - st;
    if (lost > 0) out.lose.push({ code: d.code || d.product || "", operation: d.operation || "", qty: lost });
  });
  return out;
}

async function erpShowProduction(s) {
  const box = document.getElementById("erp-op-status");
  if (!box) return;
  box.innerHTML = `<span class="erp-muted">Производство: зареждане на напредъка…</span>`;
  const { rows, error } = await erpFlowTasksFor(s.id);
  if (error) { box.innerHTML = `<span class="erp-warn">Не мога да заредя напредъка: ${escapeHtml(error.message || String(error))}</span>`; return; }
  const planned = rows.length;
  const done = rows.filter(r => r.done).length;
  const active = rows.filter(r => !r.done).map(r => r.data || {});
  const pct = planned ? Math.round(done / planned * 100) : 0;
  const activeHtml = active.length
    ? active.map(a => `↳ <b>${escapeHtml(a.operation || "")}</b> (цех ${escapeHtml(a.workshop || "")}): ${Number(a.produced) || 0}/${Number(a.qty) || 0}${(a.source && a.source.orderIds && a.source.orderIds.length >= 2) ? " · СЕРИЯ" : ""}`).join("<br>")
    : (done ? "✓ всички операции са готови" : "");
  // Всичко е било налично от склада — 0 операции, но производството Е пуснато.
  const allFromStock = !planned && s.production && Number(s.production.count) === 0;
  box.innerHTML = planned
    ? `<div class="erp-prod-line"><b>Поточно производство:</b> ${done} / ${planned} операции готови (${pct}%)
         <span class="erp-prodbar"><span style="width:${pct}%"></span></span>
         <button type="button" class="btn btn-small" id="erp-op-refresh">↻</button></div>
       <div class="erp-prod-active">${activeHtml}</div>`
    : (allFromStock
        ? `<div class="erp-prod-active" style="color:#047857"><b>✅ Всичко е налично в Склад детайли</b> — няма какво да се произвежда. Готово за продажба (🧾 Създай продажба).</div>`
        : `<span class="erp-muted">Няма задачи за тази поръчка (възможно е да са изчистени от цеха).</span>`);
  const rb = document.getElementById("erp-op-refresh");
  if (rb) rb.addEventListener("click", () => erpShowProduction(s));
}
