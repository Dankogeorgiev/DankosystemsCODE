/* Данко Системс — ЕРП „AI разчитане на фактури от доставчик".
   Качваш сканирана входяща фактура (PDF/снимка) → Edge функцията parse-document
   я разчита → съпоставяме описанието на доставчика с НАШ код/материал (научени
   псевдоними) → човек потвърждава → ражда се чернова покупка (payment се въвежда
   ръчно). Ползва erpAISetupViewer/erpDialog/erpToNum/ERP/BUCKET и модула Покупки.

   Псевдонимите се пазят в app_config id „material_aliases":
     { byClient: { [supplierKey]: { [normОписание]: {materialId?, code, article, groupName} } } } */

let MAT_ALIASES = null;

async function erpMatLoadAliases(force) {
  if (MAT_ALIASES && !force) return MAT_ALIASES;
  try { const { data } = await sb.from("app_config").select("data").eq("id", "material_aliases").maybeSingle(); MAT_ALIASES = (data && data.data && data.data.byClient) || {}; }
  catch (e) { MAT_ALIASES = {}; }
  return MAT_ALIASES;
}
async function erpMatSaveAliases() {
  const { error } = await sb.from("app_config").upsert({ id: "material_aliases", data: { byClient: MAT_ALIASES || {} }, updated_at: new Date().toISOString() });
  if (error) console.warn("material_aliases:", error.message);
}
function erpMatAliasFind(supId, supName, desc) {
  if (!MAT_ALIASES) return null;
  const nd = aiNormName(desc); if (!nd) return null;
  const keys = [aiClientKey(supId, supName), aiClientKey(null, supName)].filter(Boolean);
  for (const k of keys) { const b = MAT_ALIASES[k]; if (b && b[nd]) return b[nd]; }
  return null;
}
async function erpMatLearnAliases(supId, supName, pairs) {
  await erpMatLoadAliases();
  const k = aiClientKey(supId, supName); if (!k) return 0;
  const b = MAT_ALIASES[k] = MAT_ALIASES[k] || {};
  let added = 0;
  (pairs || []).forEach(p => {
    const nd = aiNormName(p.desc); if (!nd || !(p.code || p.materialId)) return;
    b[nd] = { materialId: p.materialId || null, code: p.code || "", article: p.article || "", groupName: p.groupName || "" };
    added++;
  });
  if (added) await erpMatSaveAliases();
  return added;
}

/* ---------- Съпоставяне ---------- */
function erpPuAIMatch(desc, ctx) {
  const al = erpMatAliasFind(ctx.supId, ctx.supName, desc);
  if (al && (al.materialId ? ERP.matById[al.materialId] : al.code)) return { ...al, confidence: "high", suggestions: [] };
  // puMatNorm (от Покупки) изравнява кирилско „х" и латинско „x" в размерите —
  // иначе „60x20x2" от фактурата не уцелваше нашето „60х20х2".
  const nn = puMatNorm(desc);
  const toks = nn.split(" ").filter(t => t.length >= 3);
  const scored = (ERP.materials || []).map(m => {
    let s = 0; const mn = puMatNorm(m.name), mc = puMatNorm(m.code);
    if (nn && mn && (mn === nn)) s += 8; else if (nn && mn && (mn.includes(nn) || nn.includes(mn))) s += 4;
    if (mc && nn.includes(mc)) s += 5;
    toks.forEach(t => { if (mn.includes(t)) s += 1; });
    return { materialId: m.id, code: m.code, name: m.name, groupName: m.group_name || "", score: s };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 6);
  if (scored.length && scored[0].score >= 6) return { materialId: null, code: "", article: "", groupName: "", confidence: "mid", suggestions: scored };
  return { materialId: null, code: "", article: "", groupName: "", confidence: "none", suggestions: scored };
}

/* ---------- Вход ---------- */
let PAI_PRESET = null;   // „Разчети подобна": доставчик/вид разход от предишната фактура
function erpPuAIStart(preset) {
  PAI_PRESET = (preset && (preset.supName || preset.expenseType)) ? preset : null;
  const { wrap, close } = erpDialog(`
    <h3>🤖 Разчети фактура (AI)</h3>
    <p class="hint" style="margin:0 0 8px">Качи сканираната входяща фактура (PDF/снимка). Claude я разчита, ти потвърждаваш и въвеждаш плащането.</p>
    ${PAI_PRESET ? `<p class="hint" style="margin:0 0 8px;background:#eef7ee;border:1px solid #bbe3bb;border-radius:8px;padding:6px 10px">📄 Подобна на предишната: <b>${escapeHtml(PAI_PRESET.supName || "")}</b>${PAI_PRESET.expenseType ? ` · вид разход <b>${escapeHtml(PAI_PRESET.expenseType)}</b>` : ""} — ще се попълнят, ако AI не ги познае от файла.</p>` : ""}
    <label class="btn co-attach-btn" style="display:inline-block">⬆ Избери файл<input type="file" id="pai-file" accept="application/pdf,image/*" hidden /></label>
    <span id="pai-fname" class="erp-muted"></span>
    <p class="save-status" id="pai-status"></p>
    <div class="erp-dialog-actions"><button class="btn" id="pai-cancel">Отказ</button><button class="btn btn-primary" id="pai-go" disabled>Разчети</button></div>`);
  let chosen = null;
  const st = wrap.querySelector("#pai-status"), inp = wrap.querySelector("#pai-file"), go = wrap.querySelector("#pai-go");
  inp.addEventListener("change", () => { chosen = inp.files && inp.files[0]; wrap.querySelector("#pai-fname").textContent = chosen ? "  " + chosen.name : ""; go.disabled = !chosen; });
  wrap.querySelector("#pai-cancel").addEventListener("click", close);
  go.addEventListener("click", async () => { if (!chosen) return; go.disabled = true; inp.disabled = true; try { await erpPuAIUploadParse(chosen, st); close(); } catch (e) { st.textContent = "⚠ " + (e.message || e); go.disabled = false; inp.disabled = false; } });
}

async function erpPuAIUploadParse(file, st) {
  await erpEnsureLoaded();
  await erpMatLoadAliases();
  if (st) st.textContent = "Качвам файла…";
  const path = `purchases/ai/${Date.now()}-${safeName(file.name)}`;
  const up = await sb.storage.from(BUCKET).upload(path, file);
  if (up.error) throw new Error("Качване: " + up.error.message);
  const { data: pub } = sb.storage.from(BUCKET).getPublicUrl(path);
  const fileInfo = { name: file.name, type: file.type, path, url: pub.publicUrl };
  if (st) st.textContent = "Claude разчита фактурата…";
  const cfg = window.DANKO_CONFIG || {};
  let token = cfg.SUPABASE_ANON_KEY;
  try { const { data } = await sb.auth.getSession(); if (data && data.session && data.session.access_token) token = data.session.access_token; } catch (e) {}
  // Claude понякога връща „Overloaded" (претоварен) — опитваме до 3 пъти сами,
  // вместо да оставяме грешката на екрана и човекът да натиска пак на ръка.
  let j = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(cfg.SUPABASE_URL.replace(/\/$/, "") + "/functions/v1/parse-document", {
      method: "POST", headers: { "Content-Type": "application/json", "apikey": cfg.SUPABASE_ANON_KEY, "Authorization": "Bearer " + token },
      body: JSON.stringify({ file_url: fileInfo.url, media_type: file.type, doc_type: "фактура_доставчик" }),
    });
    j = await res.json().catch(() => ({}));
    const err = (!res.ok || j.error) ? String(j.error || ("HTTP " + res.status)) : "";
    if (!err) break;
    if (attempt < 3 && /overloaded|529|rate.?limit|too many|timeout/i.test(err)) {
      if (st) st.textContent = `Claude е претоварен в момента — опитвам пак (${attempt + 1}/3)…`;
      await new Promise(r => setTimeout(r, attempt * 5000));
      continue;
    }
    throw new Error(/overloaded|529/i.test(err) ? "Claude е претоварен в момента. Изчакай минута и натисни „Разчети“ пак — файлът е качен." : err);
  }
  await erpPuAIRender(j.parsed || {}, fileInfo, j.usage);
}

/* ---------- Преглед ---------- */
let PAI = null;

/* Нитовете от „Крепежи България трейдинг" идват НА КИЛОГРАМ — конверсия към
   бройки по таблицата на Данко (потвърдена 29.07.2026: важи само първият
   блок коефициенти). per = бройки в 1 килограм. */
const PU_NIT_PER_KG = {
  "6 х 10": 198, "6 х 12": 192, "8 х 10": 149, "8 х 12": 131,
  "8 х 13": 129, "8 х 26": 78, "8 х 21": 93,
};
function puNitKey(text) {
  const m = String(text || "").match(/(\d+)\s*[xх×]\s*(\d+)/i);
  return m ? `${m[1]} х ${m[2]}` : "";
}

/* ВАЛУТА НА ДОКУМЕНТА (огледало на piBuildDraft в чата — пипаш ли едното,
   пипаш и другото): празна → приема се ЕВРО (България е в еврозоната; преди
   v1241 празната се делеше на 1.95583 и сумите излизаха ~2 пъти по-ниски);
   изрично лева → ÷ 1.95583, но САМО за документ с дата преди 01.01.2026;
   от 2026 нататък „BGN“ НЕ се дели само̀, а пита (v1243: разчитането надписа
   като BGN 19 фактури в евро от юли–декември 2026 и Системата ги занижи
   наполовина) — вид „bgnAsk“ в erpPuAIRender; друга (USD, GBP…) → НЕ се
   превръща, а „✓ Потвърди“ чака човек да въведе цените в евро. */
function erpPuAICurKind(cur) {
  const c = String(cur || "").trim();
  if (!c) return "empty";
  if (/eur|евро|€/i.test(c)) return "eur";
  if (/bgn|лв|лев|\blv\b|leva/i.test(c)) return "bgn";
  return "foreign";
}
/* Лева → евро по фиксинга: цените, стойностите и тоталите (нищо не остава в BGN). */
function erpPuAIBgnToEur(rows, parsed) {
  const R = 1.95583;
  rows.forEach(r => {
    if (r.unitPrice !== "" && r.unitPrice != null) r.unitPrice = Math.round((erpToNum(r.unitPrice) / R) * 1e8) / 1e8;
    if (r.conv) {
      if (r.conv.kgPrice !== "" && r.conv.kgPrice != null) r.conv.kgPrice = Math.round((erpToNum(r.conv.kgPrice) / R) * 1e6) / 1e6;
      if (r.conv.kgTotal != null) r.conv.kgTotal = Math.round((Number(r.conv.kgTotal) / R) * 100) / 100;
    }
  });
  ["net_total", "vat_total", "grand_total"].forEach(k => { if (parsed[k] != null) parsed[k] = Math.round((Number(parsed[k]) / R) * 100) / 100; });
  (parsed.lines || []).forEach(l => {
    if (l.unit_price != null) l.unit_price = Math.round((Number(l.unit_price) / R) * 1e6) / 1e6;
    if (l.total != null) l.total = Math.round((Number(l.total) / R) * 100) / 100;
  });
}

async function erpPuAIRender(parsed, fileInfo, usage) {
  const suppliers = (typeof erpLoadSuppliers === "function") ? await erpLoadSuppliers() : [];
  // Фактурата от доставчик носи ДВЕ фирми: издател (доставчикът) и получател
  // (НИЕ). Ако AI върне нас като „клиент" — чистим полето, за да не се пише
  // Данко Системс за доставчик; истинският се избира от списъка.
  if (/данко\s*системс|danko\s*systems/i.test(parsed.client_name || "") || /115789385/.test(parsed.client_name || "")) parsed.client_name = "";
  const sn = aiNormName(parsed.client_name);
  const sm = sn ? suppliers.find(s => aiNormName(s.name) === sn) || suppliers.find(s => aiNormName(s.name).includes(sn) || sn.includes(aiNormName(s.name))) : null;
  const ctx = { supId: sm ? sm.id : null, supName: parsed.client_name || "" };
  const rows = (parsed.lines || []).map((l, i) => {
    const desc = l.client_name || "";
    const m = erpPuAIMatch(desc, ctx);
    // ⚖ Нит на килограм → бройки (Крепежи България): к-вото и цената се
    // превръщат по бр/кг от таблицата; в реда остава бадж с конверсията.
    let qty = l.quantity != null ? l.quantity : 1;
    let unit = l.unit || "бр.";
    let unitPrice = l.unit_price != null ? l.unit_price : "";
    let conv = null;
    // ⚖ МЕТАЛИ (Тисен и др.): редът има и БРОЙ, и КИЛОГРАМИ, а цената често е
    // за 1000 кг. Складът на металите е в кг → заприходяваме КИЛОГРАМИТЕ,
    // с цена на кг, сметната от стойността на реда (тя е меродавна).
    if (erpToNum(l.quantity_kg) > 0) {
      const kg = erpToNum(l.quantity_kg);
      const per = erpToNum(l.price_per) || 1;
      const lineTotal = l.total != null ? Number(l.total)
        : Math.round(kg * ((erpToNum(unitPrice) || 0) / per) * 100) / 100;
      conv = { kgMode: true, pcs: qty, pcsUnit: unit, kg, kgTotal: lineTotal };
      qty = kg; unit = "кг";
      unitPrice = kg ? Math.round((lineTotal / kg) * 1e8) / 1e8 : 0;
    } else if (erpToNum(l.price_per) > 1 && unitPrice !== "") {
      // Цена „за 1000" без второ количество → свеждаме я до цена за 1 единица.
      unitPrice = Math.round((erpToNum(unitPrice) / erpToNum(l.price_per)) * 1e8) / 1e8;
    }
    if (!conv && /^\s*(кг|kg)\.?\s*$/i.test(unit)) {
      const matName = (m.materialId && ERP.matById && ERP.matById[m.materialId]) ? (ERP.matById[m.materialId].name || "") : "";
      if (/нит|rivet/i.test(desc + " " + matName)) {
        const per = PU_NIT_PER_KG[puNitKey(desc + " " + matName)];
        if (per) {
          // Меродавна е СТОЙНОСТТА на реда по фактурата (кг × цена/кг, 2 знака) —
          // цената на брой се смята от нея, за да няма разлика при заприходяване.
          const kgTotal = l.total != null ? Number(l.total)
            : Math.round((erpToNum(qty) || 0) * (erpToNum(unitPrice) || 0) * 100) / 100;
          conv = { kg: qty, per, kgPrice: unitPrice, kgTotal };
          qty = Math.round(qty * per);
          if (unitPrice !== "" && qty) unitPrice = Math.round((kgTotal / qty) * 1e8) / 1e8;
          unit = "бр.";
        }
      }
    }
    return { i, desc, supplierCode: l.client_code || "", qty, unit, unitPrice, conv,
      materialId: m.materialId || null, code: m.code || "", article: m.article || desc, groupName: m.groupName || "", confidence: m.confidence, suggestions: m.suggestions || [] };
  });
  // Вид разход: от историята на доставчика или от групите на разпознатите материали.
  let etype = "";
  const prof = (typeof erpPuSupplierProfile === "function") ? erpPuSupplierProfile(ctx.supName) : null;
  if (prof && prof.expenseType) etype = prof.expenseType;
  if (!etype) {
    const cnt = {};
    rows.forEach(r => { const g = r.groupName; if (g && PU_EXPENSE_TYPES.some(t => t.k === g)) cnt[g] = (cnt[g] || 0) + 1; });
    etype = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0] || "";
  }
  // Плащане: по подразбиране отложено по банка. Срокът (дни) идва от падежа
  // на самата фактура (падеж − дата) или от историята на доставчика.
  let termDays = 0, dueDate = "";
  if (parsed.due_date && parsed.order_date) {
    const dd = Math.round((new Date(parsed.due_date) - new Date(parsed.order_date)) / 86400000);
    if (dd > 0 && dd <= 180) { termDays = dd; dueDate = parsed.due_date; }
  }
  if (!termDays && prof && prof.payStatus === "deferred" && prof.termDays) termDays = prof.termDays;
  const payStatus = (!termDays && prof && prof.payStatus) ? prof.payStatus : "deferred";
  // ЕВРО НАВСЯКЪДЕ: фактура в ЛЕВА се конвертира по фиксинга 1.95583. Празна
  // валута = евро (с предупреждение); чужда валута не се пипа (erpPuAICurBox).
  let curKind = erpPuAICurKind(parsed.currency);
  const docCur = String(parsed.currency || "").trim();
  // От 01.01.2026 фактурите са в евро: „BGN“ на такъв документ почти винаги е
  // грешно разчитане → не делим сами, а питаме (жълтото каре с бутона).
  const docDate = /^\d{4}-\d{2}-\d{2}/.test(String(parsed.order_date || "")) ? String(parsed.order_date) : new Date().toISOString().slice(0, 10);
  if (curKind === "bgn" && docDate >= "2026-01-01") curKind = "bgnAsk";
  let bgnConverted = false;
  if (curKind === "bgn") { erpPuAIBgnToEur(rows, parsed); bgnConverted = true; }
  // „Разчети подобна": ако AI не позна доставчика/вида разход — взимаме ги от предишната фактура.
  if (PAI_PRESET) {
    if (!ctx.supId && PAI_PRESET.supName) { ctx.supId = PAI_PRESET.supId || null; ctx.supName = ctx.supName || PAI_PRESET.supName; }
    if (!etype && PAI_PRESET.expenseType) etype = PAI_PRESET.expenseType;
    PAI_PRESET = null;
  }
  PAI = { parsed, fileInfo, usage, suppliers, supId: ctx.supId, supName: ctx.supName, invoiceNo: parsed.order_no || "", date: parsed.order_date || new Date().toISOString().slice(0, 10), currency: "EUR", bgnConverted, curKind, docCur, fxAck: false, expenseType: etype, payStatus, termDays, dueDate, rows };
  // КРЕДИТНО ИЗВЕСТИЕ, печатано с МИНУСИ (разчитачът чете дословно): само̀
  // се разпознава — отметката „Кредитно известие (−)" се чеква, а числата се
  // обръщат на плюс (конвенцията: положителни редове, знакът идва от вида).
  // Иначе „✓ Потвърди" блокираше с „количество ≤ 0" без изход (04.11.2026).
  {
    const p0 = parsed || {};
    const negNums = rows.some(r => (erpToNum(r.qty) || 0) < 0 || (erpToNum(r.unitPrice) || 0) < 0)
      || (p0.net_total != null && Number(p0.net_total) < 0) || (p0.grand_total != null && Number(p0.grand_total) < 0);
    if (negNums) {
      PAI.docType = "credit";
      rows.forEach(r => { if ((erpToNum(r.qty) || 0) < 0) r.qty = Math.abs(erpToNum(r.qty)); if ((erpToNum(r.unitPrice) || 0) < 0) r.unitPrice = Math.abs(erpToNum(r.unitPrice)); });
      PAI.creditAuto = true;
    }
  }
  erpPuAIDraw();
}

function erpPuAIDraw() {
  const v = erpView(); const s = PAI;
  const isPdf = (s.fileInfo.type || "").includes("pdf") || /\.pdf(\?|$)/i.test(s.fileInfo.url);
  const content = isPdf
    ? `<iframe src="${escapeAttr(s.fileInfo.url + "#navpanes=0&toolbar=0&view=Fit")}" class="ai-doc-content" title="фактура"></iframe>`
    : `<img src="${escapeAttr(s.fileInfo.url)}" class="ai-doc-content" alt="фактура" />`;
  const u = s.usage ? ` · токени: ${(s.usage.input_tokens || 0) + (s.usage.output_tokens || 0)}` : "";
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="pai-back">← Назад</button>
      <span class="erp-count">🤖 Разчетена фактура — прегледай и потвърди${u}</span>
      <span class="spacer"></span>
      <button class="btn btn-small btn-primary" id="pai-confirm">✓ Потвърди → чернова покупка</button>
    </div>
    <div class="ai-review">
      <div class="ai-doc-pane">
        <div class="ai-doc-controls">
          <button type="button" class="btn btn-small" id="ai-zout">−</button>
          <button type="button" class="btn btn-small" id="ai-zin">＋</button>
          <button type="button" class="btn btn-small" id="ai-zfit">⤢ Побери</button>
          <a class="btn btn-small" href="${escapeAttr(s.fileInfo.url)}" target="_blank" rel="noopener">⛶ Нов таб</a>
          <span class="erp-muted">✋ хвани и влачи</span>
        </div>
        <div class="ai-doc-viewport" id="ai-vp"><div class="ai-doc-stage" id="ai-stage">${content}</div></div>
      </div>
      <div class="ai-rows-pane">
        <div class="ai-head-grid">
          <label>Доставчик <input type="text" id="pai-sup" list="pai-sups" value="${escapeAttr(s.supName)}" />
            <datalist id="pai-sups">${s.suppliers.map(x => `<option value="${escapeAttr(x.name)}"></option>`).join("")}</datalist></label>
          <label>№ Фактура <input type="text" id="pai-no" value="${escapeAttr(s.invoiceNo)}" /></label>
          <label>Дата <input type="date" id="pai-date" value="${escapeAttr(s.date)}" /></label>
          <label>Валута <select id="pai-cur"><option ${s.currency === "EUR" ? "selected" : ""}>EUR</option><option ${s.currency === "BGN" ? "selected" : ""}>BGN</option></select>${s.bgnConverted ? '<span class="erp-muted" title="Фактурата е в лева — всички цени и суми са конвертирани по фиксинга 1.95583">⇄ от BGN ÷ 1.95583</span>' : ""}</label>
          <label>Вид разход <select id="pai-etype"><option value="">— избери —</option>${PU_EXPENSE_TYPES.map(t => `<option value="${escapeAttr(t.k)}" ${t.k === (typeof erpPuTypeCanon === "function" ? erpPuTypeCanon(s.expenseType) : s.expenseType) ? "selected" : ""}>${(typeof erpPuTypeIcon === "function" ? erpPuTypeIcon(t) : (t.mat ? "🧱 " : ""))}${escapeHtml(t.k)}</option>`).join("")}</select></label>
          <label>Плащане <select id="pai-pay">${PU_PAY_OPTS.map(p => `<option value="${p.k}" ${s.payStatus === p.k ? "selected" : ""}>${p.label}</option>`).join("")}</select></label>
          <label id="pai-term-wrap" ${s.payStatus !== "deferred" ? 'style="display:none"' : ""}>Срок (дни) <input type="number" id="pai-term" min="0" value="${s.termDays ? escapeAttr(String(s.termDays)) : ""}" placeholder="напр. 30" />${s.dueDate ? `<span class="erp-muted" title="падеж от фактурата">→ ${erpDMY(s.dueDate)}</span>` : ""}</label>
          <label class="erp-check" title="Кредитно известие (напр. от ИТТ/Тисен) — сумите влизат с МИНУС в разходите и ДДС-то и не създават задължение"><input type="checkbox" id="pai-credit" ${s.docType === "credit" ? "checked" : ""} /> Кредитно известие (−)${s.creditAuto ? ' <span class="erp-muted" title="Документът е с отрицателни числа — разпознато като кредитно известие; числата са обърнати на плюс, системата ги вади навсякъде">разпознато само̀</span>' : ""}</label>
        </div>
        <div id="pai-curwarn"></div>
        <div id="pai-dup"></div>
        <p class="ai-legend"><span class="ai-c-high">●</span> висока (авто) · <span class="ai-c-mid">●</span> средна · <span class="ai-c-none">●</span> няма. Свържи всеки ред с наш материал (за склад) или го остави като разход. Класификацията идва от избрания Вид разход. Плащането се въвежда на следващата стъпка.</p>
        <div id="pai-rows">${s.rows.map(erpPuAIRowHtml).join("")}</div>
        <div class="erp-sale-totals" id="pai-totals"></div>
        <p class="save-status" id="pai-cstatus"></p>
      </div>
    </div>`;
  document.getElementById("pai-back").addEventListener("click", () => { if (!confirm("Да се откажа? Черновата още не е създадена.")) return;
    // Отворено от „📬 Поща“ → обратно в кутията (редът си остава чакащ).
    if (PAI && PAI.inboxId && typeof erpRenderInbox === "function") { PAI = null; erpRenderInbox(); } else erpRenderPurchases();
  });
  document.getElementById("pai-confirm").addEventListener("click", erpPuAIConfirm);
  // Видът разход по памет: ПЪРВО по продуктите от фактурата (override на
  // артикула / складовата група — продуктът определя категорията, не
  // доставчикът), после паспортът на доставчика, накрая историята му.
  const paiEtypeFromMemory = async name => {
    if (s.expenseType) return;
    let et = "";
    try {
      if (typeof matreqGrpOvrLoad === "function") await matreqGrpOvrLoad();
      if (typeof matreqGuessTypeFromLines === "function") et = matreqGuessTypeFromLines(s.rows) || "";
    } catch (e) {}
    if (!et && name) {
      try {
        if (typeof suppLoad === "function") await suppLoad();
        const rec = (typeof suppProfile === "function") ? suppProfile(name) : null;
        et = (rec && rec.expenseType) || "";
      } catch (e) {}
      if (!et && typeof erpPuSupplierProfile === "function") { const p = erpPuSupplierProfile(name); et = (p && p.expenseType) || ""; }
    }
    if (et) { s.expenseType = et; const el = document.getElementById("pai-etype"); if (el) el.value = et; }
  };
  document.getElementById("pai-sup").addEventListener("input", e => {
    s.supName = e.target.value; const m = s.suppliers.find(x => x.name === e.target.value); s.supId = m ? m.id : null;
    if (m) paiEtypeFromMemory(m.name);
  });
  // AI често е разпознал доставчика сам — паметта да сработи и без ръчен избор.
  if (s.supName) paiEtypeFromMemory(s.supName);
  document.getElementById("pai-no").addEventListener("input", e => { s.invoiceNo = e.target.value; erpPuAIDupCheck(); });
  erpPuAIDupCheck();
  document.getElementById("pai-date").addEventListener("input", e => s.date = e.target.value);
  document.getElementById("pai-cur").addEventListener("change", e => s.currency = e.target.value);
  document.getElementById("pai-etype").addEventListener("change", e => s.expenseType = e.target.value);
  const crEl = document.getElementById("pai-credit");
  if (crEl) crEl.addEventListener("change", e => { s.docType = e.target.checked ? "credit" : "invoice"; erpPuAIDupCheck(); });
  document.getElementById("pai-pay").addEventListener("change", e => { s.payStatus = e.target.value; const w = document.getElementById("pai-term-wrap"); if (w) w.style.display = s.payStatus === "deferred" ? "" : "none"; });
  document.getElementById("pai-term").addEventListener("input", e => s.termDays = Number(e.target.value) || 0);
  if (typeof erpAISetupViewer === "function") erpAISetupViewer();
  erpPuAIWireRows();
  erpPuAICurBox();
  erpPuAITotalsBox();
}

/* Предупреждението за валутата над редовете (вж. erpPuAICurKind). */
function erpPuAICurBox() {
  const box = document.getElementById("pai-curwarn"); if (!box) return;
  const s = PAI; box.innerHTML = "";
  if (!s) return;
  if (s.curKind === "empty" || s.curKind === "bgnAsk") {
    const why = s.curKind === "empty"
      ? `<b>Валутата не е разчетена — приех ЕВРО, провери.</b>`
      : `<b>Разчетено е „${escapeHtml(s.docCur)}“, но фактурата е от ${escapeHtml(erpDMY(s.date))} — от 01.01.2026 фактурите са в евро. Приех ЕВРО и НЕ делих сумите, провери.</b>`;
    box.innerHTML = `<div style="margin:6px 0;padding:8px 10px;border:1px solid #f0c36d;background:#fff8e1;border-radius:10px;color:#7a4b00">
      ⚠ ${why} Сумите долу са както са на документа. Ако фактурата наистина е в лева, натисни:
      <button type="button" class="btn btn-small" id="pai-cur-bgn">Фактурата е в лева → превърни ÷ 1,95583</button></div>`;
    box.querySelector("#pai-cur-bgn").addEventListener("click", () => {
      if (!confirm("Всички цени и суми ще се разделят на 1,95583 (лева → евро). Продължавам?")) return;
      erpPuAIBgnToEur(s.rows, s.parsed);
      s.bgnConverted = true; s.curKind = "bgn";
      erpPuAIDraw();
    });
  } else if (s.curKind === "foreign") {
    box.innerHTML = `<div class="erp-error" style="margin:6px 0;padding:10px 12px">
      ⛔ <b>Фактурата е в ${escapeHtml(s.docCur)} — сумите НЕ са превърнати в евро.</b><br>
      Цените долу са в ${escapeHtml(s.docCur)}, както са на документа. Системата води покупките само в евро: поправи „Ед. цена“ на всеки ред в ЕВРО и чак тогава сложи отметката — без нея „✓ Потвърди“ не създава чернова.
      <label class="erp-check" style="display:block;margin-top:8px;font-size:16px"><input type="checkbox" id="pai-fx-ack" ${s.fxAck ? "checked" : ""} /> Цените долу вече са в евро</label></div>`;
    box.querySelector("#pai-fx-ack").addEventListener("change", e => { s.fxAck = e.target.checked; });
  }
}

/* ⚠ Предупреждение за ВЕЧЕ въведена фактура със същия номер — още докато
   гледаш разчетеното, а не чак при потвърждаване. */
function erpPuAIDupCheck() {
  const box = document.getElementById("pai-dup"); if (!box) return;
  const s = PAI; box.innerHTML = "";
  if (!s || !s.invoiceNo || typeof erpPuEq !== "function") return;
  // КИ се дублира само с КИ; фактура — с фактура (отделни номерации).
  const isCr = p => p.docType === "credit";
  const meCr = s.docType === "credit";
  const all = ((typeof erpPurchases !== "undefined" && erpPurchases) || [])
    .filter(p => erpPuEq(p.invoiceNo) === erpPuEq(s.invoiceNo));
  const dups = all.filter(p => isCr(p) === meCr);
  if (!dups.length) {
    // КИ с номера на ОРИГИНАЛНАТА фактура: не е дубликат, а объркани полета.
    const orig = meCr ? all.find(p => !isCr(p) && erpPuEq(p.supplierName) === erpPuEq(s.supName || "")) : null;
    if (orig) box.innerHTML = `<div class="erp-warn" style="margin:6px 0;padding:8px 10px">
      ℹ № ${escapeHtml(s.invoiceNo)} е номерът на ВЕЧЕ въведената фактура (${escapeHtml(erpDMY(orig.date) || "?")}). Кредитното известие има СВОЙ номер — напиши него в „№ Фактура"; номерът на оригинала се пази отделно при потвърждаване.</div>`;
    return;
  }
  const d = dups[0];
  box.innerHTML = `<div class="erp-error" style="margin:6px 0;padding:8px 10px">
    ⚠ <b>${meCr ? "Кредитно известие" : "Фактура"} № ${escapeHtml(s.invoiceNo)} ВЕЧЕ е въведено</b> — ${escapeHtml(d.supplierName || "?")} · ${escapeHtml(erpDMY(d.date) || "?")} · ${d.posted ? "ЗАПРИХОДЕНА" : "чернова"}${dups.length > 1 ? ` (и още ${dups.length - 1})` : ""}.
    <button class="btn btn-small" id="pai-dup-open">Отвори съществуващата</button></div>`;
  const b = box.querySelector("#pai-dup-open");
  if (b) b.addEventListener("click", () => {
    if (!confirm("Отварям вече въведената фактура. Разчетеното сега ще се загуби. Продължавам?")) return;
    if (typeof erpOpenPurchase === "function") erpOpenPurchase(d.id);
  });
}

/* Сверка на сумите: сборът на редовете срещу тоталите, ПРОЧЕТЕНИ от документа.
   Пази от заприходяване на фактура с по-малка/по-голяма стойност. */
function erpPuAITotalsBox() {
  const box = document.getElementById("pai-totals"); if (!box || !PAI) return;
  const s = PAI, p = s.parsed || {};
  const base = Math.round(s.rows.reduce((t, r) => t + (erpToNum(r.qty) || 0) * (erpToNum(r.unitPrice) || 0), 0) * 100) / 100;
  // При КИ документът е с минус, редовете при нас — с плюс → сверка по |abs|.
  const doc = p.net_total != null ? Math.round((s.docType === "credit" ? Math.abs(Number(p.net_total)) : Number(p.net_total)) * 100) / 100 : null;
  const diff = doc != null ? Math.round((base - doc) * 100) / 100 : null;
  const cur = s.currency || "EUR";
  // Чужда валута: тоталите на документа са в НЕГОВАТА валута, редовете — в евро
  // → показват се за сведение, без сверка.
  if (s.curKind === "foreign") {
    const fc = escapeHtml(s.docCur);
    box.innerHTML = `<table class="erp-sale-sum">
    <tr><td>Сбор на редовете (основа)</td><td class="num">${erpNum(base)} ${cur}</td></tr>
    ${doc != null ? `<tr><td>Основа по документа</td><td class="num">${erpNum(doc)} ${fc}</td></tr>` : ""}
    ${p.grand_total != null ? `<tr><td>Общо с ДДС по документа</td><td class="num">${erpNum(p.grand_total)} ${fc}</td></tr>` : ""}
    <tr><td colspan="2"><span class="erp-muted">Документът е в ${fc} — сборът в евро не може да се свери с него; провери сумата на ръка.</span></td></tr></table>`;
    return;
  }
  const ok = diff != null && Math.abs(diff) <= 0.02;
  box.innerHTML = `<table class="erp-sale-sum">
    <tr><td>Сбор на редовете (основа)</td><td class="num">${erpNum(base)} ${cur}</td></tr>
    ${doc != null ? `<tr><td>Основа по документа</td><td class="num">${erpNum(doc)} ${cur}</td></tr>
    <tr class="grand"><td><b>${ok ? "✓ Сумите съвпадат" : "⚠ РАЗЛИКА"}</b></td><td class="num"><b>${ok ? "" : (diff > 0 ? "+" : "") + erpNum(diff) + " " + cur}</b></td></tr>` : `<tr><td colspan="2"><span class="erp-muted">Документът няма прочетени тотали за сверка (стар разчитач) — провери сумата на ръка.</span></td></tr>`}
    ${p.grand_total != null ? `<tr><td>Общо с ДДС по документа</td><td class="num">${erpNum(p.grand_total)} ${cur}</td></tr>` : ""}</table>`;
}
function erpPuAIMatLabel(r) {
  if (r.materialId && ERP.matById[r.materialId]) { const m = ERP.matById[r.materialId]; return `<b>${escapeHtml(m.code || "")}</b> ${escapeHtml(m.name || "")} <span class="erp-muted">склад</span>`; }
  if (r.code) return `<b>${escapeHtml(r.code)}</b> ${escapeHtml(r.article || "")} <span class="erp-muted">разход</span>`;
  return `<span class="ai-c-none">— свържи / въведи —</span>`;
}
function erpPuAIRowHtml(r) {
  const sugg = (!r.materialId && r.suggestions.length)
    ? `<div class="ai-sugg">Предложения: ${r.suggestions.map(x => `<button type="button" class="ai-sugg-btn" data-i="${r.i}" data-mid="${x.materialId}"><b>${escapeHtml(x.code || "")}</b> ${escapeHtml((x.name || "").slice(0, 26))}</button>`).join("")}</div>` : "";
  return `<div class="ai-row" data-i="${r.i}">
    <div class="ai-row-top"><span class="ai-dot ai-c-${r.confidence}">●</span><span class="ai-cn">${escapeHtml(r.desc || "")}</span>${r.supplierCode ? `<span class="ai-cc">${escapeHtml(r.supplierCode)}</span>` : ""}${r.conv ? (r.conv.kgMode
      ? `<span class="ai-cc" title="металът се заприходява в КИЛОГРАМИ; цената на кг е сметната от стойността на реда">⚖ ${escapeHtml(String(r.conv.pcs))} ${escapeHtml(r.conv.pcsUnit || "бр.")} → ${escapeHtml(String(r.conv.kg))} кг = ${erpNum(r.conv.kgTotal)}</span>`
      : `<span class="ai-cc" title="фактурата е в килограми — превърнато в бройки; цената на брой е сметната от стойността на реда">⚖ ${escapeHtml(String(r.conv.kg))} кг × ${r.conv.per} бр/кг = ${erpNum(r.conv.kgTotal)}</span>`) : ""}</div>
    <div class="ai-row-map"><div class="ai-prod" id="pai-map-${r.i}">${erpPuAIMatLabel(r)}</div><button type="button" class="btn btn-small pai-pick" data-i="${r.i}">🔎 Материал</button></div>
    ${sugg}
    <div class="ai-row-fields">
      <label>Артикул <input type="text" class="pai-art" data-i="${r.i}" value="${escapeAttr(r.article)}" style="width:140px" /></label>
      <label>Бр. <input type="number" class="pai-qty" data-i="${r.i}" min="0" step="any" value="${escapeAttr(String(r.qty))}" /></label>
      <label>Ед. цена <input type="number" class="pai-price" data-i="${r.i}" min="0" step="any" value="${escapeAttr(String(r.unitPrice))}" placeholder="0.00" /></label>
      <button type="button" class="btn btn-small btn-danger pai-rm" data-i="${r.i}">×</button>
    </div>
  </div>`;
}
function erpPuAIWireRows() {
  const box = document.getElementById("pai-rows");
  const rowOf = el => PAI.rows.find(r => r.i === Number(el.dataset.i));
  box.querySelectorAll(".pai-art").forEach(el => el.addEventListener("input", () => rowOf(el).article = el.value));
  box.querySelectorAll(".pai-qty").forEach(el => el.addEventListener("input", () => { rowOf(el).qty = erpToNum(el.value); erpPuAITotalsBox(); }));
  box.querySelectorAll(".pai-price").forEach(el => el.addEventListener("input", () => { rowOf(el).unitPrice = erpToNum(el.value); erpPuAITotalsBox(); }));
  box.querySelectorAll(".pai-pick").forEach(el => el.addEventListener("click", () => erpPuAIPick(rowOf(el))));
  box.querySelectorAll(".ai-sugg-btn").forEach(el => el.addEventListener("click", () => { const r = PAI.rows.find(x => x.i === Number(el.dataset.i)); const m = ERP.matById[Number(el.dataset.mid)]; if (m) { r.materialId = m.id; r.code = m.code; r.article = m.name; r.groupName = m.group_name || r.groupName; r.confidence = "high"; erpPuAIRedrawRow(r); } }));
  box.querySelectorAll(".pai-rm").forEach(el => el.addEventListener("click", () => { const i = Number(el.dataset.i); PAI.rows = PAI.rows.filter(r => r.i !== i); const n = box.querySelector(`.ai-row[data-i="${i}"]`); if (n) n.remove(); erpPuAITotalsBox(); }));
}
function erpPuAIRedrawRow(r) {
  const node = document.querySelector(`#pai-rows .ai-row[data-i="${r.i}"]`); if (!node) return;
  const tmp = document.createElement("div"); tmp.innerHTML = erpPuAIRowHtml(r); node.replaceWith(tmp.firstElementChild); erpPuAIWireRows();
}
function erpPuAIPick(r) {
  const { wrap, close } = erpDialog(`
    <h3>Свържи с материал (за склад)</h3>
    <p class="hint" style="margin:0 0 6px">${escapeHtml(r.desc || "")}</p>
    <input type="search" id="paip-q" placeholder="търси код или име…" />
    <div id="paip-grps" style="display:flex;flex-wrap:wrap;gap:4px;margin:6px 0"></div>
    <div id="paip-list" class="erp-lp-list"></div>
    <div class="erp-dialog-actions"><button class="btn" id="paip-clear">Само разход (без материал)</button><button class="btn" id="paip-cancel">Затвори</button></div>`);
  const listEl = wrap.querySelector("#paip-list");
  // 📂 Групите като бутони (по Данко, 05.11): при доставчик на метали видът
  // „Метали" идва сам от паметта → излизат само металните групи.
  const chips = (typeof puMatGroupChips === "function")
    ? puMatGroupChips(wrap.querySelector("#paip-grps"), (PAI && PAI.expenseType) || "", () => render(wrap.querySelector("#paip-q").value))
    : { get: () => "" };
  const render = q => {
    const base = (typeof puMatInGroup === "function") ? puMatInGroup(chips.get()) : (ERP.materials || []);
    const list = puMatFilter(base, q);   // по думи, без изискване за словоред
    listEl.innerHTML = list.slice(0, 80).map(m => `<button type="button" class="erp-lp-item" data-id="${m.id}"><b>${escapeHtml(m.code || "")}</b> ${escapeHtml(m.name || "")} <span class="erp-muted">${escapeHtml(m.unit || "")}</span></button>`).join("") || `<p class="report-empty">Няма съвпадения.</p>`;
    listEl.querySelectorAll(".erp-lp-item").forEach(b => b.addEventListener("click", () => { const m = ERP.matById[Number(b.dataset.id)]; r.materialId = m.id; r.code = m.code; r.article = m.name; r.groupName = m.group_name || r.groupName; r.unit = m.unit || r.unit; r.confidence = "high"; r.userPicked = true; close(); erpPuAIRedrawRow(r); }));
  };
  const q0 = (r.desc || "").split(/\s+/).slice(0, 2).join(" ");
  render(q0); wrap.querySelector("#paip-q").value = q0;
  wrap.querySelector("#paip-q").addEventListener("input", e => render(e.target.value));
  wrap.querySelector("#paip-clear").addEventListener("click", () => { r.materialId = null; r.confidence = "none"; close(); erpPuAIRedrawRow(r); });
  wrap.querySelector("#paip-cancel").addEventListener("click", close);
}

async function erpPuAIConfirm() {
  const s = PAI; const st = document.getElementById("pai-cstatus");
  if (!s.rows.length) { st.textContent = "⚠ Няма редове."; return; }
  const bad = s.rows.filter(r => !(erpToNum(r.qty) > 0));
  if (bad.length) {
    alert(`⚠ Редове с количество ≤ 0:\n${bad.slice(0, 6).map(r => `• ${r.article || r.desc || "ред " + (r.i + 1)} (к-во ${r.qty})`).join("\n")}\n\nКоличествата се пишат ПОЛОЖИТЕЛНИ — и при кредитно известие (знакът идва от отметката „Кредитно известие (−)", системата сама вади сумите). Поправи ги и натисни пак.`);
    return;
  }
  // ЗАДЪЛЖИТЕЛНИ реквизити (правило на Данко, 08.10.2026) — важи и за AI потока:
  // без доставчик и № на фактурата чернова НЕ се създава.
  {
    const miss = [];
    if (!String(s.supName || "").trim()) miss.push("• Доставчик");
    if (!String(s.invoiceNo || "").trim()) miss.push("• № на фактурата");
    if (miss.length) { alert("⛔ НЕ създавам черновата — липсват задължителни реквизити:\n\n" + miss.join("\n") + "\n\nПопълни ги в полетата горе (AI не ги е разчел) и натисни пак."); return; }
  }
  // Чужда валута: без изрична отметка, че цените са в евро, чернова НЕ се създава.
  if (s.curKind === "foreign" && !s.fxAck) {
    alert(`⛔ НЕ създавам черновата — фактурата е в ${s.docCur}, а покупките се водят само в евро.\n\nПоправи „Ед. цена“ на всеки ред в ЕВРО и сложи отметката „Цените долу вече са в евро“ (в червеното каре горе), после натисни пак.`);
    return;
  }
  if (!s.expenseType && !confirm("Не е избран Вид разход. Да създам черновата без него? (може да се добави и после във формата)")) return;
  // Дубликат: същият № на фактура вече въведен (напр. сканирана два пъти).
  try { if (typeof erpLoadPurchases === "function") await erpLoadPurchases(); } catch (e) {}   // свежа база — да хванем и въведеното междувременно
  if (s.invoiceNo && typeof erpPuEq === "function") {
    const isCr = p => p.docType === "credit";
    const meCr = s.docType === "credit";
    const all = ((typeof erpPurchases !== "undefined" && erpPurchases) || []).filter(p => erpPuEq(p.invoiceNo) === erpPuEq(s.invoiceNo));
    const dups = all.filter(p => isCr(p) === meCr);
    const same = dups.find(p => erpPuEq(p.supplierName) === erpPuEq(s.supName || ""));
    if (same) { alert(`⛔ ${meCr ? "Кредитно известие" : "Фактура"} № ${s.invoiceNo} на ${same.supplierName || "?"} ВЕЧЕ е въведено (${same.posted ? "заприходено" : "чернова"}).\nЕднакви документи не се записват — има го в списъка на Покупките.`); return; }
    if (dups[0] && !confirm(`⚠ Същият № ${s.invoiceNo} вече съществува при ДРУГ доставчик: ${dups[0].supplierName || "?"}.\nАко е съвпадение на номерациите — продължи.\nДа създам ли?`)) return;
    // КИ с номера на ОРИГИНАЛНАТА фактура: местим го в „Към фактура №".
    if (meCr && !s.creditToNo) {
      const orig = all.find(p => !isCr(p) && erpPuEq(p.supplierName) === erpPuEq(s.supName || ""));
      if (orig) {
        s.creditToNo = orig.invoiceNo; s.creditToDate = orig.date || "";
        alert(`ℹ № ${s.invoiceNo} е номерът на ОРИГИНАЛНАТА фактура (${erpDMY(orig.date) || "?"}) — запазих го като „към фактура №".\n\nВ „№ Фактура" горе напиши номера на САМОТО кредитно известие (пише го на документа) и натисни „✓ Потвърди" пак.`);
        const el = document.getElementById("pai-no"); if (el) { el.value = ""; el.focus(); }
        s.invoiceNo = "";
        return;
      }
    }
  }
  // Сверка на сумите срещу документа — да не се заприходи с грешна стойност.
  // При КИ документът често е с минус, а редовете при нас са с плюс → по |abs|.
  const p0 = s.parsed || {};
  if (p0.net_total != null && s.curKind !== "foreign") {   // чужда валута: тоталите на документа не са в евро
    const base = Math.round(s.rows.reduce((t, r) => t + (erpToNum(r.qty) || 0) * (erpToNum(r.unitPrice) || 0), 0) * 100) / 100;
    const docNet = s.docType === "credit" ? Math.abs(Number(p0.net_total)) : Number(p0.net_total);
    const dif = Math.round((base - docNet) * 100) / 100;
    if (Math.abs(dif) > 0.02 && !confirm(`⚠ Сборът на редовете (${erpNum(base)}) се РАЗЛИЧАВА от основата по документа (${erpNum(docNet)}) с ${erpNum(dif)}.\nПровери количествата и цените. Да продължа въпреки разликата?`)) return;
  }
  const btn = document.getElementById("pai-confirm"); if (btn) { btn.disabled = true; btn.textContent = "Създавам…"; }
  try {
    const scannedIban = (() => {
      const x = String((s.parsed || {}).supplier_iban || "").replace(/\s+/g, "").toUpperCase();
      return /^[A-Z]{2}[0-9A-Z]{12,32}$/.test(x) ? x : "";
    })();
    // Разчитането мина, но без IBAN поле → старата parse-document още е на линия.
    if (!("supplier_iban" in (s.parsed || {})) && !window.__IBAN_DEPLOY_WARNED) {
      window.__IBAN_DEPLOY_WARNED = 1;
      alert("ℹ Фактурата е разчетена, но БЕЗ IBAN: функцията parse-document в Supabase още е старата версия.\nДанко: Edge Functions → parse-document → постави новия код от GitHub → Deploy. След това IBAN-ите ще се записват сами.");
    }
    const purchase = {
      type: "фактура", docType: s.docType === "credit" ? "credit" : "invoice",
      creditToNo: s.docType === "credit" ? (s.creditToNo || "") : "", creditToDate: s.docType === "credit" ? (s.creditToDate || "") : "",
      supplierName: s.supName || "", supplierId: s.supId || null, expenseType: s.expenseType || "",
      invoiceNo: s.invoiceNo || "", date: s.date || new Date().toISOString().slice(0, 10),
      payStatus: s.payStatus || "deferred", termDays: Number(s.termDays) || 0, dueDate: s.dueDate || "", paid: false, paidDate: "",
      currency: s.currency || "EUR", vatRate: 20, note: s.curKind === "foreign" ? `Документът е в ${s.docCur}${p0.grand_total != null ? ` (общо ${erpNum(p0.grand_total)} ${s.docCur})` : ""} — цените са въведени в евро на ръка` : "", files: [s.fileInfo], aiParsed: s.parsed, posted: false,
      supplierIban: scannedIban,   // → реда в Задължения (и паспорта по-долу)
      lines: s.rows.map(r => {
        const base = { groupName: r.groupName || s.expenseType || "", article: r.article || r.desc || "", code: r.code || "", qty: erpToNum(r.qty) || 1, unit: r.unit || "бр.", unitPrice: erpToNum(r.unitPrice) || "" };
        if (r.materialId && ERP.matById[r.materialId]) { const m = ERP.matById[r.materialId]; base.materialId = m.id; base.name = m.name; base.code = m.code; }
        return base;
      }),
    };
    if (typeof erpPuApplyPay === "function") erpPuApplyPay(purchase);   // канонични полета по статуса
    await erpSavePurchase(purchase);
    // Дошла е от „📬 Поща“ → редът в кутията става „осчетоводена“ с връзка към покупката.
    if (s.inboxId && typeof pinLinkPurchase === "function") { try { await pinLinkPurchase(s.inboxId, purchase.id); } catch (e) { console.warn("поща:", e); } }
    // IBAN от фактурата → паспорта на доставчика (Задълженията го теглят оттам).
    // Празен паспорт → записва се; различен от записания → само предупреждение,
    // ръчно въведеният не се презаписва тихо.
    try {
      const p1 = s.parsed || {};
      const supNm = s.supName || p1.client_name || "";
      if (supNm && typeof suppLoad === "function") {
        await suppLoad();
        const k = suppKey(typeof suppCanon === "function" ? suppCanon(supNm) : supNm);
        const rec = SUPP_PROFILES.byKey[k] || (SUPP_PROFILES.byKey[k] = { name: supNm });
        let changed = false;
        // Реквизитите от фактурата пълнят САМО празните полета — ръчното не се пипа.
        const OUR = /115789385/;
        const fill = (field, val) => {
          const v = String(val || "").trim();
          if (v && !OUR.test(v) && !rec[field]) { rec[field] = v; changed = true; }
        };
        fill("eik", p1.supplier_eik);
        fill("vat", p1.supplier_vat);
        fill("addr", p1.supplier_address);
        fill("person", p1.supplier_mol);
        if (scannedIban) {
          if (!rec.iban) { rec.iban = scannedIban; rec.ibanSrc = "ai"; changed = true; }
          else if (rec.iban !== scannedIban) alert(`⚠ IBAN-ът от тази фактура (${scannedIban}) се РАЗЛИЧАВА от записания в паспорта на доставчика (${rec.iban}).\nПровери кой е верният и го поправи в картона, ако трябва.`);
        }
        if (changed) await suppSave();
      }
    } catch (e) { console.warn("паспорт от фактурата:", e); }
    // Отложено плащане → ред в Задължения. Липсваше и AI-фактурите не влизаха
    // там (изпуснати плащания — ХИ ТРАНСПОРТ, ГИРГИНОВИ), докато някой не ги
    // отвореше и запишеше наново на ръка.
    try { if (typeof erpPaySyncFromPurchase === "function") await erpPaySyncFromPurchase(purchase); } catch (e) { console.warn("задължения:", e); }
    const pairs = s.rows.filter(r => r.desc && (r.materialId || r.code)).map(r => ({ desc: r.desc, materialId: r.materialId, code: r.code, article: r.article, groupName: r.groupName }));
    try { await erpMatLearnAliases(s.supId, s.supName, pairs); } catch (e) { console.warn(e); }
    await erpLoadPurchases();
    PAI = null;
    const fresh = (erpPurchases || []).find(x => String(x.id) === String(purchase.id)) || purchase;
    erpRenderPurchaseForm(JSON.parse(JSON.stringify(fresh)));
  } catch (e) {
    st.textContent = "⚠ Грешка: " + (e.message || e);
    if (btn) { btn.disabled = false; btn.textContent = "✓ Потвърди → чернова покупка"; }
  }
}
